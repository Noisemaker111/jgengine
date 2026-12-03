import { describe, expect, test } from "bun:test";

import { defineGameDefinition } from "../game/defineGame";
import { defineSystem } from "../game/defineSystem";
import { createAssetCatalog } from "../scene/assetCatalog";
import { environment, grass, terrain } from "../world/features";
import { summarizeEnvironment } from "../world/environmentSummary";
import { offline } from "./adapter";
import type { GameContext } from "./gameContext";
import type { GameContextContent } from "./gameContext";
import { createHeadlessRunner } from "./headlessRunner";
import { createPhysicsWorldBackend } from "../physics/physicsWorldBackend";

const MOVE_SPEED = 4;

const content: GameContextContent = {
  entityById: (id) =>
    id === "hero"
      ? { role: "player", movement: { walkSpeed: MOVE_SPEED }, stats: { health: { max: 100, min: 0 } } }
      : null,
};

function heroGame() {
  return defineGameDefinition({
    name: "Headless Hero",
    multiplayer: offline(),
    world: environment({ terrain: terrain(), vegetation: grass({ blade: { density: 0.4 } }) }),
    loop: {
      onNewPlayer(ctx: GameContext) {
        ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] });
      },
      onTick(ctx: GameContext, dt: number) {
        const hero = ctx.scene.entity.get(ctx.player.userId);
        if (hero === null) return;
        let [x, y, z] = hero.position;
        if (ctx.input.isDown("moveRight")) x += MOVE_SPEED * dt;
        if (ctx.input.isDown("moveLeft")) x -= MOVE_SPEED * dt;
        if (ctx.input.justPressed("jump")) y += 1;
        ctx.scene.entity.setPose(ctx.player.userId, { position: [x, y, z] });
      },
    },
  });
}

function boot() {
  const game = heroGame();
  const runner = createHeadlessRunner({
    definition: game,
    content,
    loop: game.loop,
    player: { userId: "p1", isNew: true },
  });
  return { game, runner };
}

test("a released press buffered before a fixed step fires once, including deterministic recorded replay", () => {
  const seen: Array<{ down: boolean; pressed: boolean }> = [];
  const game = defineGameDefinition({ name: "tap", assets: createAssetCatalog(), simulation: { hz: 60 } });
  const runner = createHeadlessRunner({ definition: game, loop: { onTick(ctx) { seen.push({ down: ctx.input.isDown("fire"), pressed: ctx.input.justPressed("fire") }); } } });
  runner.publishInput({ held: ["fire"], presses: [{ action: "fire", seq: 1 }] });
  runner.publishInput({ held: [] });
  runner.step(0);
  expect(seen).toEqual([]);
  runner.step(2 / 60);
  expect(seen).toEqual([{ down: false, pressed: true }, { down: false, pressed: false }]);
  runner.publishInput({ held: [], presses: [{ action: "fire", seq: 2 }] });
  runner.restore(runner.snapshot());
  runner.step(1 / 60);
  expect(seen.at(-1)?.pressed).toBe(false);
});

describe("createHeadlessRunner", () => {
  test("paused and zero-timescale authority preserves poses and queued motion until play resumes", () => {
    const game = defineGameDefinition({ name: "Paused movement", simulation: { hz: 20 }, physics: { gravity: 0, jumpVelocity: 8 } });
    const runner = createHeadlessRunner({ definition: game, content, playerMovement: true, maxStepSeconds: 1, loop: { onNewPlayer(ctx) { ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] }); } } });
    const ctx = runner.ctx;
    const before = structuredClone(ctx.scene.entity.get("player"));
    ctx.player.motion.impulse(8);
    ctx.time.pause();
    runner.step(0.2, { held: ["moveForward", "jump"] });
    expect(ctx.scene.entity.get("player")).toEqual(before);
    expect(ctx.player.motion.snapshot().impulses).toEqual([8]);
    ctx.time.play();
    ctx.time.setTimescale(0);
    runner.step(0.2, { held: ["moveForward"] });
    expect(ctx.scene.entity.get("player")).toEqual(before);
    expect(ctx.time.now()).toBe(0);
    ctx.time.setTimescale(1);
    runner.step(0.05, { held: ["moveForward"] });
    expect(ctx.scene.entity.get("player")!.position[1]).toBeGreaterThan(0);
    expect(ctx.scene.entity.get("player")!.position[2]).toBeGreaterThan(0);
    expect(ctx.player.motion.snapshot().impulses).toEqual([]);
  });

  test("fixed movement integrates scaled game seconds identically to the equivalent unscaled step", () => {
    const run = (hz: number, speed: number, dt: number) => {
      const game = defineGameDefinition({ name: "Scaled movement", simulation: { hz }, physics: { gravity: 0, jumpVelocity: 0 } });
      const runner = createHeadlessRunner({ definition: game, content, playerMovement: true, maxStepSeconds: 1, loop: { onNewPlayer(ctx) { ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] }); } } });
      runner.ctx.time.setSpeed(speed);
      runner.step(dt, { held: ["moveForward"] });
      return { time: runner.ctx.time.now(), pose: runner.ctx.scene.entity.get("player")!.position, speed: runner.ctx.scene.entity.get("player")!.movement?.walkSpeed ?? 2 };
    };
    const half = run(40, 2, 0.025);
    expect(half).toEqual(run(20, 1, 0.05));
    expect(half.pose[2]).toBeCloseTo(half.speed * 1.75 * (1 - Math.exp(-26 * 0.05)) * 0.05);
    const full = run(20, 2, 0.05);
    expect(full).toEqual(run(10, 1, 0.1));
    expect(full.pose[2]).toBeCloseTo(full.speed * 1.75 * (1 - Math.exp(-26 * 0.1)) * 0.1);
  });

  test("physics-backed movement walks across a floor and steps onto a low box", () => {
    const backend = createPhysicsWorldBackend({
      capacity: 16,
      bounds: { min: [-20, -5, -20], max: [20, 20, 20] },
      gravity: [0, -24, 0],
      warn: false,
    });
    backend.addBody({ shape: { kind: "box", halfExtents: [10, 0.5, 10] }, position: [0, -0.5, 0], kind: "static" });
    backend.addBody({ shape: { kind: "box", halfExtents: [0.5, 0.15, 0.5] }, position: [0, 0.15, 2], kind: "static" });
    const game = defineGameDefinition({
      name: "Headless Physics",
      multiplayer: offline(),
      physics: { backend },
      loop: {
        onNewPlayer(ctx: GameContext) {
          ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] });
        },
      },
    });
    const runner = createHeadlessRunner({ definition: game, content, loop: game.loop, playerMovement: true });

    let maxY = 0;
    for (let i = 0; i < 90; i += 1) {
      runner.step(1 / 60, { held: ["moveForward"] });
      maxY = Math.max(maxY, runner.ctx.scene.entity.get("player")!.position[1]);
    }

    const position = runner.ctx.scene.entity.get("player")!.position;
    expect(position[2]).toBeGreaterThan(2.1);
    expect(maxY).toBeGreaterThan(0.2);
  });

  test("runs a real game loop with no renderer in scope", () => {
    // Booting and ticking must not require a DOM/WebGL surface — this file imports no React/three.
    expect(typeof globalThis.document).toBe("undefined");
    const { runner } = boot();
    expect(runner.ctx.scene.entity.get("p1")).not.toBeNull();
  });

  test("input in changes the world snapshot out", () => {
    const { runner } = boot();
    const startX = runner.ctx.scene.entity.get("p1")!.position[0];

    // No input held: snapshot must not drift.
    runner.step(0.05, { held: [] });
    expect(runner.ctx.scene.entity.get("p1")!.position[0]).toBe(startX);

    // Hold moveRight across several steps: hero slides +x.
    for (let i = 0; i < 10; i += 1) runner.step(0.05, { held: ["moveRight"] });
    const movedX = runner.ctx.scene.entity.get("p1")!.position[0];
    expect(movedX).toBeGreaterThan(startX);

    // Release and hold moveLeft: hero reverses.
    for (let i = 0; i < 5; i += 1) runner.step(0.05, { held: ["moveLeft"] });
    expect(runner.ctx.scene.entity.get("p1")!.position[0]).toBeLessThan(movedX);
  });

  test("edge detection fires once across steps", () => {
    const { runner } = boot();
    const startY = runner.ctx.scene.entity.get("p1")!.position[1];
    // Hold jump for three steps: justPressed only on the first.
    runner.step(0.05, { held: ["jump"] });
    runner.step(0.05, { held: ["jump"] });
    runner.step(0.05, { held: ["jump"] });
    expect(runner.ctx.scene.entity.get("p1")!.position[1]).toBe(startY + 1);
  });

  test("a long step advances all of its time in frames no longer than maxStepSeconds", () => {
    const frames: number[] = [];
    const game = defineGameDefinition({ name: "Long step", simulation: { hz: "variable" } });
    const runner = createHeadlessRunner({ definition: game, loop: { onTick(_ctx, dt) { frames.push(dt); } } });
    expect(runner.step(10, { held: [] })).toBeCloseTo(10, 9);
    expect(runner.ctx.time.now()).toBeCloseTo(10, 9);
    expect(frames).toHaveLength(200);
    expect(Math.max(...frames)).toBeLessThanOrEqual(0.05 + 1e-12);
  });

  test("a fixed-rate game gets every tick of a long step, past the catch-up cap", () => {
    let ticks = 0;
    const game = defineGameDefinition({ name: "Fixed long step", simulation: { hz: 60 } });
    const runner = createHeadlessRunner({ definition: game, maxStepSeconds: 5, loop: { onTick() { ticks += 1; } } });
    runner.step(5);
    expect(ticks).toBe(300);
    expect(runner.tick()).toBe(300);
  });

  test("fastForward jumps game time in coarse ticks, then the loop is back on its own rate", () => {
    const dts: number[] = [];
    const game = defineGameDefinition({ name: "Fast forward", simulation: { hz: 60 } });
    const runner = createHeadlessRunner({ definition: game, loop: { onTick(_ctx, dt) { dts.push(dt); } } });
    expect(runner.fastForward(600)).toBeCloseTo(600, 6);
    expect(dts).toHaveLength(2400);
    expect(runner.ctx.time.now()).toBeCloseTo(600, 6);
    expect(runner.ctx.sim.loop.config().hz).toBe(60);
    dts.length = 0;
    runner.step(0.5);
    expect(dts).toHaveLength(30);
    expect(runner.fastForward(2.5, 1)).toBeCloseTo(2.5, 9);
    expect(runner.fastForward(0)).toBe(0);
    expect(() => runner.fastForward(1, 0)).toThrow(RangeError);
  });

  test("the walk controller runs by default for a game that binds walk keys, and stays off for one that does not", () => {
    const spawn = { onNewPlayer(ctx: GameContext) { ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] }); } };
    const walking = createHeadlessRunner({ definition: defineGameDefinition({ name: "Walks", input: { moveForward: ["KeyW"] } }), content, loop: spawn });
    walking.step(0.5, { held: ["moveForward"] });
    expect(walking.ctx.scene.entity.get("player")!.position[2]).toBeGreaterThan(0.5);
    const still = createHeadlessRunner({ definition: defineGameDefinition({ name: "Moves itself" }), content, loop: spawn });
    still.step(0.5, { held: ["moveForward"] });
    expect(still.ctx.scene.entity.get("player")!.position[2]).toBe(0);
  });

  test("the game's own camera turn steers the walk, as the shell's rig does", () => {
    const game = defineGameDefinition({ name: "Turn", input: { moveForward: ["KeyW"] }, physics: { gravity: 0, jumpVelocity: 0 } });
    const runner = createHeadlessRunner({ definition: game, content, loop: { onNewPlayer(ctx) { ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] }); } } });
    runner.ctx.camera.turnTo(Math.PI / 2);
    runner.step(0.5, { held: ["moveForward"] });
    const at = runner.ctx.scene.entity.get("player")!.position;
    expect(runner.look.heading).toBeCloseTo(Math.PI / 2, 9);
    expect(at[0]).toBeGreaterThan(0.5);
    expect(Math.abs(at[2])).toBeLessThan(1e-6);
  });

  test("snapshot and restore carry a system's own save, not only the replicated world", () => {
    let count = 0;
    const counter = defineSystem({
      id: "counter",
      tick: { type: "frame" },
      update() { count += 1; },
      save: { key: "counter", snapshot: () => count, hydrate: (data) => { count = data as number; } },
    });
    const runner = createHeadlessRunner({ definition: defineGameDefinition({ name: "Saves", systems: [counter] }) });
    runner.step(0.1);
    const saved = runner.snapshot();
    const at = count;
    runner.step(0.5);
    expect(count).toBeGreaterThan(at);
    runner.restore(saved);
    expect(count).toBe(at);
  });

  test("a whole playable game boots with its own content, loop and movement", () => {
    const definition = defineGameDefinition({ name: "Playable", input: { moveForward: ["KeyW"] }, physics: { gravity: 0, jumpVelocity: 0 } });
    const runner = createHeadlessRunner({
      game: {
        game: definition,
        content,
        loop: { onInit() {}, onNewPlayer(ctx) { ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] }); }, onTick() {}, onReset() {}, onDispose() {} },
        GameUI: null,
        controls: { movement: { canSprint: () => false } },
      },
    });
    runner.step(0.5, { held: ["moveForward"] });
    const walked = runner.ctx.scene.entity.get("player")!;
    expect(walked.movement?.walkSpeed).toBe(MOVE_SPEED);
    expect(walked.position[2]).toBeGreaterThan(0.5);
  });

  test("the game's world scene populates headlessly", () => {
    const { game } = boot();
    expect(game.world?.kind).toBe("environment");
    if (game.world?.kind === "environment") {
      expect(summarizeEnvironment(game.world).isEmpty).toBe(false);
    }
  });

  test("publishInput pre-seeds the held set before the first step", () => {
    const { runner } = boot();
    runner.publishInput({ held: ["moveRight"] });
    expect(runner.input.isDown("moveRight")).toBe(true);
    // A step with no input keeps the pre-seeded set, so the hero still moves.
    const startX = runner.ctx.scene.entity.get("p1")!.position[0];
    runner.step(0.05);
    expect(runner.ctx.scene.entity.get("p1")!.position[0]).toBeGreaterThan(startX);
  });

  test("aim() steers the walk controller mid-run", () => {
    const game = defineGameDefinition({ name: "Aim", world: environment({ terrain: terrain() }), physics: { gravity: 0, jumpVelocity: 0 } });
    const runner = createHeadlessRunner({
      definition: game,
      content,
      playerMovement: true,
      loop: { onNewPlayer(ctx) { ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] }); } },
    });
    for (let index = 0; index < 10; index += 1) runner.step(1 / 60, { held: ["moveForward"] });
    const forward = runner.ctx.scene.entity.get("player")!.position;
    expect(forward[2]).toBeGreaterThan(0.5);

    runner.aim({ heading: Math.PI / 2 });
    for (let index = 0; index < 10; index += 1) runner.step(1 / 60, { held: ["moveForward"] });
    const turned = runner.ctx.scene.entity.get("player")!.position;
    expect(turned[0]).toBeGreaterThan(0.5);
  });

  test("seed fixes ctx.rng so two runs of the same seed draw the same numbers", () => {
    const game = defineGameDefinition({ name: "Seeded" });
    const draw = (seed: string) => {
      const runner = createHeadlessRunner({ definition: game, seed });
      return [runner.ctx.rng(), runner.ctx.rng()];
    };
    expect(draw("a")).toEqual(draw("a"));
    expect(draw("b")).not.toEqual(draw("a"));
  });

  test("collision config reaches the walk controller", () => {
    const game = defineGameDefinition({ name: "Voxel walk", collision: { voxel: true } });
    const runner = createHeadlessRunner({
      definition: game,
      collision: game.collision,
      playerMovement: true,
      loop: { onNewPlayer(ctx) { ctx.scene.entity.spawn("hero", { id: ctx.player.userId, position: [0, 0, 0] }); } },
    });
    expect(() => runner.step(1 / 60, { held: ["moveForward"] })).not.toThrow();
    expect(runner.ctx.scene.entity.get("player")!.position[2]).toBeGreaterThan(0);
  });
});

describe("headless ui-intent seam", () => {
  const ENERGY_MAX_KEY = "player.energyMax";

  function energyGame() {
    return defineGameDefinition({
      name: "Headless UI",
      multiplayer: offline(),
      world: environment({ terrain: terrain(), vegetation: grass({ blade: { density: 0.4 } }) }),
      loop: {
        onInit(ctx: GameContext) {
          ctx.game.commands.define<{ max: number }>("player.setEnergyMax", {
            validate(_state, input) {
              return input.max > 0 ? null : { reason: "max must be positive" };
            },
            apply(state, input) {
              state.game.store.set(ENERGY_MAX_KEY, input.max);
            },
          });
        },
      },
    });
  }

  function bootUi() {
    const game = energyGame();
    const runner = createHeadlessRunner({
      definition: game,
      content,
      loop: game.loop,
      player: { userId: "p1", isNew: true },
    });
    return { game, runner };
  }

  test("ui.invoke dispatches a defined command and updates reactive state", () => {
    const { runner } = bootUi();
    expect(runner.ctx.game.store.get(ENERGY_MAX_KEY)).toBeUndefined();

    runner.ui.invoke("player.setEnergyMax", { max: 150 });

    expect(runner.ctx.game.store.get(ENERGY_MAX_KEY)).toBe(150);
  });

  test("ui.invoke throws on an unknown command", () => {
    const { runner } = bootUi();
    expect(() => runner.ui.invoke("does.not.exist")).toThrow(/unknown command/);
  });

  test("ui.invoke throws on rejection; ui.tryInvoke reports it instead", () => {
    const { runner } = bootUi();

    expect(() => runner.ui.invoke("player.setEnergyMax", { max: -5 })).toThrow(/rejected/);
    expect(runner.ctx.game.store.get(ENERGY_MAX_KEY)).toBeUndefined();

    const result = runner.ui.tryInvoke("player.setEnergyMax", { max: -5 });
    expect(result.status).toBe("rejected");
  });

  test("ui.has and ui.names reflect defined commands", () => {
    const { runner } = bootUi();
    expect(runner.ui.has("player.setEnergyMax")).toBe(true);
    expect(runner.ui.has("does.not.exist")).toBe(false);
    expect(runner.ui.names()).toContain("player.setEnergyMax");
  });
});
