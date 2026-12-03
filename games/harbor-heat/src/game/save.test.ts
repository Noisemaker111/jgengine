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
import { HARBOR_WORLD_SAVE, loadSavedProgress, migrateIds, migrateJournal, migrateText } from "./saveCompatibility";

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

  function persistedBoot(backend: SaveBackend): GameContext {
    const persist = game.game.persist as { version?: number };
    expect(persist.version).toBe(2);
    return createGameContext({
      definition: { ...game.game, persist: { ...(game.game.persist as object), storage: backend, mode: "manual" } } as typeof game.game,
      content,
      player: { userId: "p1", isNew: true },
    });
  }

  const SLOT = "jgengine:save:harbor-heat:default";

  /** A real saved game, then rewritten into the shape the previous build wrote: old ids, old titles, a legacy row after the modern one. */
  async function writeOldBuildSave(backend: SaveBackend, version: number): Promise<void> {
    const ctx = persistedBoot(backend);
    ctx.scene.entity.spawn("street_runner", { id: "p1", position: [0, 0, 0], role: "player" });
    expect(cityOf(ctx).startJob("welcome")?.kind).toBe("job-started");
    const world = cityOf(ctx).snapshot();
    world.facts["jobs.hot_wheels"] = "done";
    world.facts["Hot Wheelsmith.mood"] = 3;
    world.log.push({ at: 1, kind: "cop_down", place: "downtown", text: "Officer down in Downtown Vice." });
    world.log.push({ at: 2, kind: "job-done", place: null, text: "Hot Wheels" });
    world.log.push({ at: 3, kind: "note", place: null, text: "Hot Wheelsmith waved." });
    ctx.game.store.set("harbor.world", world);
    ctx.game.store.set("harbor.stashes", ["modern_row"]);
    await ctx.game.save!.save();
    const stored = JSON.parse((await backend.read(SLOT))!);
    stored.version = version;
    const rows = stored.value.store as [string, any][];
    rows.push(["vice.stashes", ["legacy_row"]]);
    rows.push(["harbor.shop", "shop_ammunation"]);
    await backend.write(SLOT, JSON.stringify(stored));
  }

  test("a version-1 current-key slot loads translated through the production wiring", async () => {
    const backend = memorySaveBackend();
    await writeOldBuildSave(backend, 1);
    const reboot = persistedBoot(backend);
    expect(await loadSavedProgress(reboot, backend)).toBe(true);
    expect(reboot.game.store.get("harbor.stashes")).toEqual(["modern_row"]);
    expect(reboot.game.store.get("harbor.shop")).toBe("shop_brine_arms");
    const world = cityOf(reboot);
    const texts = world.log().map((entry) => entry.text);
    expect(texts).toContain("Officer down in Downtown Lantern.");
    expect(texts).toContain("Borrowed Wheels");
    expect(texts).toContain("Hot Wheelsmith waved.");
    expect(world.fact("jobs.borrowed_wheels")).toBe("done");
    expect(world.fact("Hot Wheelsmith.mood")).toBe(3);
  });

  test("a version-2 slot is left untouched", async () => {
    const backend = memorySaveBackend();
    await writeOldBuildSave(backend, 2);
    const reboot = persistedBoot(backend);
    expect(await loadSavedProgress(reboot, backend)).toBe(true);
    expect(reboot.game.store.get("harbor.shop")).toBe("shop_ammunation");
    expect(cityOf(reboot).log().map((entry) => entry.text)).toContain("Hot Wheels");
  });

  test("the cash journal's refs translate and its owners and reasons do not", () => {
    const journal = { accounts: { "Hot Wheels fan": { cash: 5 } }, entries: [{ owner: "Hot Wheels fan", reason: "job-reward", ref: "hot_wheels" }, { owner: "p1", reason: "shop-purchase", ref: "vest_kevlar" }] };
    const next = migrateJournal(journal) as typeof journal;
    expect(next.entries.map((entry) => entry.ref)).toEqual(["borrowed_wheels", "vest_ballistic"]);
    expect(next.entries[0]!.owner).toBe("Hot Wheels fan");
    expect(next.accounts).toEqual(journal.accounts);
  });

  test("migration reads own properties only and keeps a __proto__ key as data", () => {
    const hostile = JSON.parse('{"constructor":"hot_wheels","__proto__":{"x":1},"ok":["vice_stash"]}');
    const out = migrateIds(hostile) as Record<string, unknown>;
    expect(out["constructor"]).toBe("borrowed_wheels");
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.hasOwn(out, "__proto__")).toBe(true);
    expect(out["ok"]).toEqual(["harbor_stash"]);
    expect(migrateText("Hot Wheelsmith and Hot Wheels")).toBe("Hot Wheelsmith and Borrowed Wheels");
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
