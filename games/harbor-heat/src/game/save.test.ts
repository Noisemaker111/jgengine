import { describe, expect, test } from "bun:test";
import { defineGameDefinition } from "@jgengine/core/game/defineGame";
import { gamePhase } from "@jgengine/core/game/gamePhase";
import { memorySaveBackend, type SaveBackend } from "@jgengine/core/save/saveStore";
import { createGameContext, type GameContext } from "@jgengine/core/runtime/gameContext";
import { createAssetCatalog } from "@jgengine/core/scene/assetCatalog";
import { bestRaceStore, continueStore, registerCommands, safehouseStore, startedStore } from "./commands";
import { content } from "./content";
import { game } from "../game.config";
import { normalizeAfterRestore } from "../loop";
import { grantCred } from "./progression/cred";
import { cityOf } from "./cityRuntime";
import { HARBOR_WORLD_SAVE, loadSavedProgress } from "./saveCompatibility";

function bootContext(backend: SaveBackend, key = "jgengine:save:harbor-heat"): GameContext {
  return createGameContext({
    definition: defineGameDefinition({
      name: "harbor-heat-save-test",
      assets: createAssetCatalog(),
      multiplayer: "off",
      persist: true,
    }),
    content,
    player: { userId: "p1", isNew: true },
    save: { backend, key, mode: "manual", ...HARBOR_WORLD_SAVE },
  });
}

describe("harbor-heat whole-world save", () => {
  test("a malformed legacy record remains untouched and does not create current progress", async () => {
    const backend = memorySaveBackend();
    await backend.write("jgengine:save:vice-isle:default", "unfinished{");
    expect(await loadSavedProgress(bootContext(backend), backend)).toBe(false);
    expect(await backend.read("jgengine:save:vice-isle:default")).toBe("unfinished{");
    expect(await backend.read("jgengine:save:harbor-heat:default")).toBeNull();
  });

  test("legacy progress imports once while leaving its source record intact", async () => {
    const backend = memorySaveBackend();
    const legacy = bootContext(backend, "jgengine:save:vice-isle");
    legacy.game.store.set("vice.safehouse", true);
    legacy.game.store.set("vice.bestRace", 61.4);
    legacy.game.store.set("vice.stashes", ["stash_1"]);
    legacy.game.economy.grant("p1", "cash", 1234);
    await legacy.game.save!.save();
    const original = await backend.read("jgengine:save:vice-isle:default");

    const reboot = bootContext(backend);
    expect(await loadSavedProgress(reboot, backend)).toBe(true);
    expect(safehouseStore.read(reboot)).toBe(true);
    expect(bestRaceStore.read(reboot)).toBe(61.4);
    expect(reboot.game.store.get("harbor.stashes")).toEqual(["stash_1"]);
    expect(reboot.game.economy.balance("p1", "cash")).toBe(1234);
    expect(await backend.read("jgengine:save:vice-isle:default")).toBe(original);

    reboot.game.economy.grant("p1", "cash", 100);
    await reboot.game.save!.save();
    const nextBoot = bootContext(backend);
    expect(await loadSavedProgress(nextBoot, backend)).toBe(true);
    expect(nextBoot.game.economy.balance("p1", "cash")).toBe(1334);
    expect(await backend.read("jgengine:save:vice-isle:default")).toBe(original);
  });

  test("legacy content ids import under their renamed ids", async () => {
    const backend = memorySaveBackend();
    const legacy = bootContext(backend, "jgengine:save:vice-isle");
    legacy.game.store.set("vice.stashes", ["vice_stash", "pistol_vice", "shop_ammunation"]);
    await legacy.game.save!.save();
    const reboot = bootContext(backend);
    expect(await loadSavedProgress(reboot, backend)).toBe(true);
    expect(reboot.game.store.get("harbor.stashes")).toEqual(["harbor_stash", "pistol_harbor", "shop_brine_arms"]);
  });

  const OLD_CITY = {
    world: {
      facts: { "jobs.hot_wheels": "done", "jobs.borrowed_wheels": "active", constructor: "kept" },
      missions: { hot_wheels: { objective: "deliver", title: "Hot Wheels" } },
      log: [{ text: "Officer down in Downtown Vice.", at: 12 }, { text: "Finished Hot Wheels." }],
      contacts: [{ name: "Marco Vance" }],
    },
    cash: { accounts: {}, entries: [{ reason: "shop-purchase", ref: "vest_kevlar" }, { reason: "job-reward", ref: "hot_wheels" }] },
    inventory: { items: ["pistol_vice", "vest_kevlar"], shop: "shop_ammunation" },
  };

  function persistedBoot(backend: SaveBackend): GameContext {
    const persist = game.game.persist as { version?: number; migrate?: unknown };
    expect(persist.version).toBe(2);
    return createGameContext({
      definition: { ...game.game, persist: { ...(game.game.persist as object), storage: backend, mode: "manual" } } as typeof game.game,
      content,
      player: { userId: "p1", isNew: true },
    });
  }

  test("a version-1 current-key slot is translated through the production persist wiring", async () => {
    const backend = memorySaveBackend();
    const key = "jgengine:save:harbor-heat:default";
    await backend.write(key, JSON.stringify({ version: 1, savedAt: 5, value: OLD_CITY }));
    const ctx = persistedBoot(backend);
    const migrated = (game.game.persist as { migrate: (d: unknown, v: number) => any }).migrate(OLD_CITY, 1);
    expect(migrated.world.facts["jobs.borrowed_wheels"]).toBe("active");
    expect(migrated.world.facts["jobs.hot_wheels"]).toBeUndefined();
    expect(Object.getPrototypeOf(migrated.world.facts)).toBe(Object.prototype);
    expect(migrated.world.facts.constructor).toBe("kept");
    expect(migrated.world.missions.borrowed_wheels.title).toBe("Borrowed Wheels");
    expect(migrated.world.log.map((entry: { text: string }) => entry.text)).toEqual(["Officer down in Downtown Lantern.", "Finished Borrowed Wheels."]);
    expect(migrated.world.contacts[0].name).toBe("Marco Dellaro");
    expect(migrated.cash.entries.map((entry: { ref: string }) => entry.ref)).toEqual(["vest_ballistic", "borrowed_wheels"]);
    expect(migrated.inventory).toEqual({ items: ["pistol_harbor", "vest_ballistic"], shop: "shop_brine_arms" });
    expect(ctx.game.save).toBeDefined();
  });

  test("a version-1 slot loads through the boot path and a version-2 slot is left untouched", async () => {
    for (const [version, expected] of [[1, ["harbor_stash"]], [2, ["vice_stash"]]] as const) {
      const backend = memorySaveBackend();
      const before = persistedBoot(backend);
      before.game.store.set("harbor.stashes", ["vice_stash"]);
      await before.game.save!.save();
      const key = "jgengine:save:harbor-heat:default";
      const stored = JSON.parse((await backend.read(key))!);
      stored.version = version;
      await backend.write(key, JSON.stringify(stored));
      const reboot = persistedBoot(backend);
      expect(await loadSavedProgress(reboot, backend)).toBe(true);
      expect(reboot.game.store.get("harbor.stashes")).toEqual(expected);
    }
  });

  test("cash, cred, story jobs, safehouse, and best lap survive a reboot", async () => {
    const backend = memorySaveBackend();

    const host = bootContext(backend);
    host.scene.entity.spawn("street_runner", { id: "p1", position: [0, 0, 0], role: "player" });
    expect(cityOf(host).startJob("welcome")?.kind).toBe("job-started");
    expect(cityOf(host).signal("meet").jobs).toEqual([{ kind: "job-done", jobId: "welcome", beat: { "story.act": 1 } }]);
    host.game.economy.grant("p1", "cash", 1234);
    grantCred(host, 500);
    safehouseStore.write(host, true);
    bestRaceStore.write(host, 61.4);
    await host.game.save!.save();

    const reboot = bootContext(backend);
    reboot.scene.entity.spawn("street_runner", { id: "p1", position: [0, 0, 0], role: "player" });
    expect((await reboot.game.save!.load())?.kind).toBe("loaded");

    expect(reboot.game.economy.balance("p1", "cash")).toBe(1234 + 200);
    expect(reboot.scene.entity.stats.get("p1", "level")?.current).toBeGreaterThanOrEqual(2);
    expect(cityOf(reboot).job("welcome")?.status).toBe("done");
    expect(cityOf(reboot).job("dock_sweep")?.status).toBe("available");
    expect(safehouseStore.read(reboot)).toBe(true);
    expect(bestRaceStore.read(reboot)).toBe(61.4);
  });

  test("an empty slot loads nothing", async () => {
    const fresh = bootContext(memorySaveBackend());
    expect((await fresh.game.save!.load())?.kind).not.toBe("loaded");
  });

  test("a restore drops a fresh boot at the title screen", () => {
    const ctx = bootContext(memorySaveBackend());
    ctx.scene.entity.spawn("street_runner", { id: "p1", position: [0, 0, 0], role: "player" });
    normalizeAfterRestore(ctx);
    expect(startedStore.read(ctx)).not.toBe(true);
    expect(continueStore.read(ctx)).toBe(true);
  });

  test("the run phase gates the shell touch dock: menu on the title, playing once started", () => {
    const ctx = bootContext(memorySaveBackend());
    ctx.scene.entity.spawn("street_runner", { id: "p1", position: [0, 0, 0], role: "player" });
    registerCommands(ctx);
    // A fresh title screen must report `menu` so the shell hides the on-screen touch
    // controls instead of painting the mobile dock over the main menu.
    normalizeAfterRestore(ctx);
    expect(gamePhase(ctx)).toBe("menu");
    ctx.game.commands.run("game.start", {});
    expect(gamePhase(ctx)).toBe("playing");
  });

  test("a restore keeps an already-live session live so shoot --mode play does not bounce to the menu", () => {
    const ctx = bootContext(memorySaveBackend());
    ctx.scene.entity.spawn("street_runner", { id: "p1", position: [0, 0, 0], role: "player" });
    // capture.play dispatches game.start before the async restore resolves.
    startedStore.write(ctx, true);
    normalizeAfterRestore(ctx);
    expect(startedStore.read(ctx)).toBe(true);
    expect(continueStore.read(ctx)).toBe(true);
  });
});
