import { describe, expect, test } from "bun:test";
import { defineGameDefinition } from "../game/defineGame";
import { createGameContext } from "../runtime/gameContext";
import { applyWorldDiff, diffSnapshots } from "../runtime/worldReplication";
import { defineGameSpec } from "./gameSpec";
import { readStoredWorldFact } from "./worldModel";

const spawned: string[] = [];
const removed: string[] = [];
const paged: string[] = [];

// A whole (tiny) tower defense: the world is data; spawning towers and paging a hook is the only code.
const bastion = defineGameSpec({
  id: "bastion",
  world: {
    factions: { keep: { facts: { gold: { value: 200, min: 0 }, lives: 10 } } },
    slots: { plot: { p1: { position: [5, 5] }, p2: { position: [9, 5] } } },
    kinds: { archer: { label: "Archer tower", slot: "plot", cost: { "keep.gold": -150 }, takes: 1, refund: 0.5, facts: { level: 1 } } },
    actions: { sell: { label: "Sell", on: "archer", removes: true } },
    ripples: { leak: { world: { "keep.lives": -1 }, note: "A raider slipped through.", hook: "shake_camera" } },
    totals: { "keep.towers": { of: "archer" } },
  },
  hooks: { shake_camera: (_ctx, call) => paged.push(call.event?.kind ?? "") },
  onReady: (_ctx, tower) => spawned.push(`${tower.id}@${tower.position?.join(",")}`),
  onRemoved: (_ctx, gone) => removed.push(gone.id),
});

const game = defineGameDefinition({ name: "bastion-spec", multiplayer: "off", systems: [bastion.system] });
const boot = () => {
  const ctx = createGameContext({ definition: game, content: {}, player: { userId: "keeper", isNew: true } });
  game.loop?.onInit?.(ctx);
  return ctx;
};
const advance = (ctx: ReturnType<typeof boot>, seconds: number) => {
  for (let t = 0; t < seconds; t += 0.25) game.loop?.onTick?.(ctx, 0.25);
};

describe("a game spec runs as an engine system", () => {
  test("commands place, refuse with a reason and sell; the tick spawns and despawns through the hooks", () => {
    const ctx = boot();
    expect(ctx.game.commands.run("bastion.place", { kind: "archer", slot: "p1" })).toMatchObject({ status: "applied" });
    expect(ctx.game.commands.run("bastion.place", { kind: "archer", slot: "p2" })).toMatchObject({ status: "rejected", reason: "cost", message: "Archer tower needs 100 more gold" });
    advance(ctx, 1);
    expect(spawned).toEqual(["archer-1@5,5"]);
    expect(bastion.of(ctx).num("keep.towers")).toBe(1);
    expect(ctx.game.commands.run("bastion.act", { action: "sell", target: "archer-1" })).toMatchObject({ status: "applied" });
    advance(ctx, 0.25);
    expect(removed).toEqual(["archer-1"]);
    expect(bastion.of(ctx).num("keep.gold")).toBe(125);
    bastion.emit(ctx, { kind: "leak" });
    expect(bastion.of(ctx).num("keep.lives")).toBe(9);
    expect(paged).toEqual(["leak"]);
  });

  test("the world is one store, so a save restores it whole", () => {
    const live = boot();
    live.game.commands.run("bastion.place", { kind: "archer", slot: "p2" });
    advance(live, 0.5);
    const saved = JSON.parse(JSON.stringify(live.state()));
    const restored = boot();
    restored.restore(saved);
    expect(bastion.of(restored).orders()[0]?.progress).toBeCloseTo(0.5);
    expect(bastion.of(restored).num("keep.gold")).toBe(50);
  });

  test("a legacy context save loads, then old store values and replication baselines survive writes", () => {
    const live = boot();
    const legacy = { time: 3, facts: { "keep.gold": 50, "keep.lives": 10 }, activeJob: null, mission: null, log: [] };
    live.restore(JSON.parse(JSON.stringify({ ...live.state(), store: [[bastion.store.key, legacy]] })));
    const world = bastion.of(live);
    expect(world.num("keep.gold")).toBe(50);
    expect(readStoredWorldFact(bastion.store.read(live), "keep.gold")).toBe(50);

    world.set("keep.gold", 75);
    const first = bastion.store.read(live);
    const baseline = live.snapshot();
    const before = JSON.stringify(baseline);
    const saved = world.snapshot();
    world.setMany({ "keep.gold": 90, "keep.lives": 9 });
    const next = live.snapshot();

    expect(JSON.stringify(baseline)).toBe(before);
    expect(saved.facts).toEqual({ "keep.gold": 75, "keep.lives": 10 });
    const reader = boot();
    expect(readStoredWorldFact(first, "keep.gold")).toBe(75);
    bastion.store.write(reader, first);
    expect(bastion.of(reader).num("keep.gold")).toBe(75);
    const delta = diffSnapshots(baseline, next, 2, 1);
    expect(delta.store.map(([key]) => key)).toContain(bastion.store.key);
    const replay = applyWorldDiff(baseline, JSON.parse(JSON.stringify(delta)));
    expect(replay).toEqual(next);
    reader.hydrate(replay);
    expect(bastion.of(reader).snapshot()).toEqual(world.snapshot());
  });

  test("after a save loads, every built instance comes back through onRestored once", () => {
    const back: string[] = [];
    const ready: string[] = [];
    const keep = defineGameSpec({
      id: "keepspec",
      world: { kinds: { wall: { label: "Wall", takes: 1 } } },
      onReady: (_ctx, wall) => ready.push(wall.id),
      onRestored: (_ctx, walls) => back.push(...walls.map((wall) => wall.id)),
    });
    const def = defineGameDefinition({ name: "keep-spec", multiplayer: "off", systems: [keep.system] });
    const start = () => {
      const ctx = createGameContext({ definition: def, content: {}, player: { userId: "keeper", isNew: true } });
      def.loop?.onInit?.(ctx);
      return ctx;
    };
    const live = start();
    keep.of(live).place("wall", {});
    for (let t = 0; t < 1.5; t += 0.25) def.loop?.onTick?.(live, 0.25);
    expect(ready).toEqual(["wall-1"]);
    const restored = start();
    restored.restore(JSON.parse(JSON.stringify(live.state())));
    def.loop?.onTick?.(restored, 0.25);
    def.loop?.onTick?.(restored, 0.25);
    expect(back).toEqual(["wall-1"]);
    expect(ready).toEqual(["wall-1"]);
  });

  test("accepting refuses every command with the game's own words", () => {
    let open = false;
    const park = defineGameSpec({ id: "shutpark", world: { kinds: { bench: { label: "Bench" } } }, accepting: () => (open ? null : "The park is closed") });
    const def = defineGameDefinition({ name: "shut-park", multiplayer: "off", systems: [park.system] });
    const ctx = createGameContext({ definition: def, content: {}, player: { userId: "keeper", isNew: true } });
    def.loop?.onInit?.(ctx);
    expect(ctx.game.commands.run("shutpark.place", { kind: "bench" })).toMatchObject({ status: "rejected", reason: "closed", message: "The park is closed" });
    open = true;
    expect(ctx.game.commands.run("shutpark.place", { kind: "bench" })).toMatchObject({ status: "applied" });
  });

  test("a declaration that names a hook the spec doesn't supply is refused up front", () => {
    expect(() => defineGameSpec({ id: "broken", world: { ripples: { boom: { hook: "explode" } } } })).toThrow(/names hook "explode"/);
  });
});

describe("a game without onRestored", () => {
  test("still hears onReady for a build that stood before its first frame", () => {
    const ready: string[] = [];
    const yard = defineGameSpec({ id: "yardspec", world: { kinds: { shed: { label: "Shed" } } }, onReady: (_ctx, shed) => ready.push(shed.id) });
    const def = defineGameDefinition({ name: "yard-spec", multiplayer: "off", systems: [yard.system] });
    const ctx = createGameContext({ definition: def, content: {}, player: { userId: "keeper", isNew: true } });
    def.loop?.onInit?.(ctx);
    ctx.game.commands.run("yardspec.place", { kind: "shed" });
    def.loop?.onTick?.(ctx, 0.25);
    expect(ready).toEqual(["shed-1"]);
  });
});

describe("show puts built instances on screen without game code", () => {
  const camp = defineGameSpec({
    id: "campspec",
    world: {
      grids: { yard: { cols: 4, rows: 4, cell: 2, origin: [10, 20] } },
      kinds: {
        wall: { label: "Wall", grid: "yard", tags: ["defense"] },
        hut: { label: "Hut", grid: "yard" },
      },
      actions: { tear: { label: "Tear down", on: "defense", removes: true } },
    },
    show: { defense: { entity: "barricade" }, hut: true },
  });
  const def = defineGameDefinition({ name: "camp-spec", multiplayer: "off", systems: [camp.system] });
  const start = () => {
    const ctx = createGameContext({ definition: def, content: {}, player: { userId: "keeper", isNew: true } });
    def.loop?.onInit?.(ctx);
    return ctx;
  };

  test("a build spawns at its cell centre under the instance id and leaves when removed", () => {
    const ctx = start();
    ctx.game.commands.run("campspec.place", { kind: "wall", cell: [1, 0] });
    ctx.game.commands.run("campspec.place", { kind: "hut", cell: [0, 2] });
    def.loop?.onTick?.(ctx, 0.25);
    expect(ctx.scene.entity.get("wall-1")).toMatchObject({ name: "barricade", role: "prop", position: [13, 0, 21] });
    expect(ctx.scene.entity.get("hut-2")?.name).toBe("hut");
    ctx.game.commands.run("campspec.act", { action: "tear", target: "wall-1" });
    def.loop?.onTick?.(ctx, 0.25);
    expect(ctx.scene.entity.get("wall-1")).toBeNull();
  });

  test("a loaded save rebuilds what it holds and clears what it doesn't", () => {
    const live = start();
    live.game.commands.run("campspec.place", { kind: "wall", cell: [0, 0] });
    def.loop?.onTick?.(live, 0.25);
    const saved = JSON.parse(JSON.stringify(live.state()));
    live.game.commands.run("campspec.place", { kind: "hut", cell: [3, 3] });
    def.loop?.onTick?.(live, 0.25);
    expect(live.scene.entity.get("hut-2")).not.toBeNull();
    live.restore(saved);
    def.loop?.onTick?.(live, 0.25);
    expect(live.scene.entity.get("hut-2")).toBeNull();
    expect(live.scene.entity.get("wall-1")?.name).toBe("barricade");
  });
});

describe("autoStart runs the story without a contact", () => {
  test("the first story job starts by itself and the next follows when it is done", () => {
    const hold = (id: string, duration = 0.5) => ({ id, title: id, objectives: [{ id: `${id}-hold`, kind: "survive" as const, actor: "player", duration }] });
    const story = defineGameSpec({
      id: "storyspec",
      world: {
        jobs: {
          first: { title: "First", kind: "story", act: 1, mission: hold("first") },
          second: { title: "Second", kind: "story", act: 2, requires: ["first"], mission: hold("second", 30) },
          errand: { title: "Errand", kind: "side", mission: hold("errand") },
        },
      },
      autoStart: true,
      input: () => ({ actors: { player: { alive: true } } }),
    });
    const def = defineGameDefinition({ name: "story-spec", multiplayer: "off", systems: [story.system] });
    const ctx = createGameContext({ definition: def, content: {}, player: { userId: "keeper", isNew: true } });
    def.loop?.onInit?.(ctx);
    def.loop?.onTick?.(ctx, 0.25);
    expect(story.of(ctx).job("first")?.status).not.toBe("available");
    for (let t = 0; t < 1; t += 0.25) def.loop?.onTick?.(ctx, 0.25);
    expect(story.of(ctx).job("first")?.status).toBe("done");
    expect(story.of(ctx).job("second")?.status).toBe("active");
    expect(story.of(ctx).job("errand")?.status).toBe("available");
  });
});
