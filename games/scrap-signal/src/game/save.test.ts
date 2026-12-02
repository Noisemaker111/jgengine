import { afterEach, describe, expect, test } from "bun:test";
import { defineGameDefinition } from "@jgengine/core/game/defineGame";
import { memorySaveBackend, type SaveBackend } from "@jgengine/core/save/saveStore";
import { createGameContext, type GameContext } from "@jgengine/core/runtime/gameContext";
import { createAssetCatalog } from "@jgengine/core/scene/assetCatalog";

import { activeCharacter, pickCharacter, resetCharacterState, talentTree } from "./characters";
import { resumeBuild } from "./commands";
import { characterIdStore, talentRanksStore } from "./stores";
import { loadSavedProgress } from "./saveCompatibility";
import { createScrapSave } from "./save";
import { combatState, restoreCombat } from "./combat/hitModel";
import { reserveSave, restoreReserve } from "./handroll/reserve";
import { quests } from "./quests/catalog";
import { derivePerks, gunById, legendaryNameOf, registerGun, rollGun, type GunDef } from "./handroll";
import { seededRng } from "@jgengine/core/random/rng";

afterEach(() => resetCharacterState());

function bootContext(backend: SaveBackend, key = "jgengine:save:scrap-signal"): GameContext {
  return createGameContext({
    definition: defineGameDefinition({
      name: "scrap-signal-save-test",
      assets: createAssetCatalog(),
      multiplayer: "off",
      persist: true,
      features: { quest: true },
    }),
    content: {},
    player: { userId: "p1", isNew: true },
    save: { backend, key, mode: "manual" },
  });
}

describe("scrap-signal whole-world save", () => {
  test("legacy character, talents, quests, and catalogs restore without changing the old save", async () => {
    const backend = memorySaveBackend();
    const legacy = bootContext(backend, "jgengine:save:the-robots");
    legacy.scene.entity.spawn("player", { id: "p1", position: [0, 0, 0] });
    legacy.scene.entity.spawn("skag", { id: "old-drone", position: [5, 0, 5] });
    legacy.game.store.set("characterId", "zero");
    legacy.game.store.set("talentRanks", { zero_headshot: 2 });
    legacy.game.store.set("echo", { questId: "q_skag_dog_days", atMs: 42 });
    // The legacy save predates prerequisites: its quest was accepted on day one.
    const { requires: _requires, ...ripperQuest } = quests.find((quest) => quest.id === "q_ripper_control")!;
    legacy.game.quest!.register([{ ...ripperQuest, id: "q_skag_dog_days" }]);
    legacy.game.quest!.accept("p1", "q_skag_dog_days");
    legacy.game.quest!.progress("p1", "q_skag_dog_days", "pups", 3);
    legacy.scene.entity.stats.set("p1", "skillPoints", { current: 1, max: 30 });
    legacy.game.economy.grant("p1", "cores", 12);
    await legacy.game.save!.save();
    const original = await backend.read("jgengine:save:the-robots:default");

    const reboot = bootContext(backend);
    reboot.game.quest!.register(quests);
    expect(await loadSavedProgress(reboot, backend)).toBe(true);
    expect(resumeBuild(reboot)).toBe(true);
    expect(activeCharacter()?.id).toBe("cipher");
    expect(talentTree()?.snapshot().ranks.cipher_optic_calibration).toBe(2);
    expect(talentTree()?.pointsAvailable()).toBe(1);
    expect(reboot.scene.entity.get("old-drone")?.name).toBe("ripper");
    expect(reboot.game.store.get("echo")).toEqual({ questId: "q_ripper_control", atMs: 42 });
    const restoredQuest = reboot.game.quest!.list("p1").find((quest) => quest.questId === "q_ripper_control");
    expect(restoredQuest?.status).toBe("active");
    expect(restoredQuest?.objectives.find((objective) => objective.id === "pups")?.progress).toBe(3);
    expect(reboot.game.economy.balance("p1", "cores")).toBe(12);
    expect(await backend.read("jgengine:save:the-robots:default")).toBe(original);

    reboot.game.economy.grant("p1", "cores", 3);
    await reboot.game.save!.save();
    const nextBoot = bootContext(backend);
    expect(await loadSavedProgress(nextBoot, backend)).toBe(true);
    expect(nextBoot.game.economy.balance("p1", "cores")).toBe(15);
    expect(await backend.read("jgengine:save:the-robots:default")).toBe(original);
  });

  test("pick + spend -> reload -> resume restores the character and talent build", async () => {
    const backend = memorySaveBackend();

    const host = bootContext(backend);
    host.scene.entity.spawn("player", { id: "p1", position: [0, 0, 0] });
    pickCharacter("gunk");
    const tree = talentTree();
    if (tree === null) throw new Error("expected an active talent tree");
    tree.grantPoints(3);
    tree.allocate("gunk_hot_chamber");
    tree.allocate("gunk_hot_chamber");
    characterIdStore.write(host, "gunk");
    talentRanksStore.write(host, tree.snapshot().ranks);
    host.scene.entity.stats.set("p1", "skillPoints", { current: tree.pointsAvailable(), max: 30 });
    host.game.economy.grant("p1", "cores", 12);
    await host.game.save!.save();

    resetCharacterState();
    expect(activeCharacter()).toBeNull();

    const reboot = bootContext(backend);
    expect((await reboot.game.save!.load())?.kind).toBe("loaded");
    expect(resumeBuild(reboot)).toBe(true);

    expect(activeCharacter()?.id).toBe("gunk");
    const restored = talentTree();
    if (restored === null) throw new Error("expected a restored talent tree");
    expect(restored.snapshot().ranks["gunk_hot_chamber"]).toBe(2);
    expect(restored.pointsAvailable()).toBe(1);
    expect(reboot.game.economy.balance("p1", "cores")).toBe(12);
  });

  test("an empty slot resumes to no build (character select)", async () => {
    const fresh = bootContext(memorySaveBackend());
    expect((await fresh.game.save!.load())?.kind).not.toBe("loaded");
    expect(resumeBuild(fresh)).toBe(false);
    expect(activeCharacter()).toBeNull();
  });
});

/**
 * A run saved mid-wave carries things a fixed decoder can quietly reject: a status with stacks left
 * on its timer, and a reclaimer inside the Emergency Reserve window. If `peek` returns null the
 * document was refused, which is what a player sees as "Continue disappeared".
 */
describe("scrap-signal mid-wave documents", () => {
  test("a carried status and a downed reclaimer survive a save and a reload", async () => {
    const backend = memorySaveBackend();
    const live = bootContext(backend);
    live.scene.entity.spawn("player", { id: "p1", position: [0, 0, 0] });
    pickCharacter("gunk");
    characterIdStore.write(live, "gunk");
    restoreCombat(live, {
      ...combatState(live),
      statuses: {
        targets: [
          {
            id: "p1",
            entries: [
              {
                instance: { status: "corrode", stacks: 2, remainingMs: 3000, ticks: 3, magnitude: 4, source: "raider#1" },
                untilTickMs: 1500,
              },
            ],
          },
        ],
        ticks: 1,
        applied: 1,
        expired: 0,
      },
    });
    restoreReserve(live, { p1: { phase: "downed", bleedoutRemaining: 5, reviveProgress: 0, bannerRemaining: null } });

    const save = createScrapSave(live, { backend, slot: "relay" });
    await save.save();
    expect((await save.peek("relay")).kind).toBe("loaded");

    const reboot = bootContext(backend);
    const reloaded = createScrapSave(reboot, { backend, slot: "relay" });
    await reloaded.load();
    expect(combatState(reboot).statuses.targets[0]?.entries[0]?.instance.status).toBe("corrode");
    expect(reserveSave(reboot).p1?.phase).toBe("downed");
  });
});

describe("scrap-signal saved gun names", () => {
  test("a gun saved under the old maker prefix and legendary names loads under the current ones with its perks", async () => {
    const backend = memorySaveBackend();
    const live = bootContext(backend);
    const legendary = rollGun(seededRng("legacy-names"), 12, { legendary: "Gabber" });
    const oldLegendary: GunDef = { ...legendary, name: "Chatterbox", model: "legendary:Chatterbox" };
    const rolled = rollGun(seededRng("legacy-prefix"), 3, { family: "pistol", rarity: "common" });
    const oldPrefixed: GunDef = { ...rolled, manufacturer: "Blackwood", name: "Burning Cowboy Pistol" };
    registerGun(oldLegendary);
    registerGun(oldPrefixed);
    await createScrapSave(live, { backend, slot: "names" }).save();

    const reboot = bootContext(backend);
    expect((await createScrapSave(reboot, { backend, slot: "names" }).load())?.kind).toBe("loaded");
    const restored = gunById(oldLegendary.id)!;
    expect(restored.name).toBe("Gabber");
    expect(restored.model).toBe("legendary:Gabber");
    expect(restored.weapon).toEqual(oldLegendary.weapon);
    expect(legendaryNameOf(restored)).toBe("Gabber");
    expect(derivePerks(restored)).toContain("sig_chatterbox");
    expect(gunById(oldPrefixed.id)!.name).toBe("Burning Homestead Pistol");
  });
});
