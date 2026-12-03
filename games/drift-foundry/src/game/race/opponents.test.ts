import { describe, expect, test } from "bun:test";

import { EXIT_Z } from "../run/constants";
import { ROUTE_GATES } from "../route/gates";
import { createOpponentField, lineOffsetAt, readRivalCheckpoints, RIVAL_DEFS, rivalLine } from "./opponents";

const DT = 1 / 60;
const PLAYER_PARKED: readonly [number, number, number] = [0, 0, 4];

function run(field: ReturnType<typeof createOpponentField>, ticks: number): void {
  for (let tick = 0; tick < ticks; tick += 1) field.tick(DT, PLAYER_PARKED);
}

describe("drift-foundry rivals", () => {
  test("same seed produces the same race over 1200 ticks", () => {
    const first = createOpponentField({ seed: "grid-a" });
    const second = createOpponentField({ seed: "grid-a" });
    run(first, 1200);
    run(second, 1200);
    expect(first.positions()).toEqual(second.positions());
    // Sanity: the field actually moved a long way, so this is a race and not three parked karts.
    for (const body of first.bodies()) expect(body.position[2]).toBeGreaterThan(40);
  });

  test("a different seed drives a different race", () => {
    const first = createOpponentField({ seed: "grid-a" });
    const second = createOpponentField({ seed: "grid-b" });
    run(first, 600);
    run(second, 600);
    expect(first.positions()).not.toEqual(second.positions());
  });

  test("continues the same moving field after a JSON checkpoint, including a hop and a knock", () => {
    const uninterrupted = createOpponentField({ seed: "resume" });
    const resumed = createOpponentField({ seed: "resume" });
    const hobbs = RIVAL_DEFS[2]!.id;
    let tick = 0;
    while (tick < 1200) {
      uninterrupted.tick(DT, PLAYER_PARKED, PLAYER_PARKED[2], ++tick * DT);
      if (uninterrupted.checkpoint().some((entry) => entry.id === hobbs && entry.vehicle.dynamics.air.airborne)) break;
    }
    expect(tick).toBeLessThan(1200);
    expect(uninterrupted.knock(hobbs, 30, 0)).toBe(true);
    const saved = readRivalCheckpoints(JSON.parse(JSON.stringify(uninterrupted.checkpoint())));
    if (saved === null) throw new Error("A live field must survive the checkpoint reader");
    expect(uninterrupted.bodies().find((body) => body.id === hobbs)).toMatchObject({ recovering: true });
    expect(uninterrupted.positions()).not.toEqual(resumed.positions());
    resumed.restore(saved);
    expect(resumed.bodies()).toEqual(uninterrupted.bodies());
    const parked = resumed.positions();
    const end = tick + 120;
    while (tick < end) {
      const time = ++tick * DT;
      uninterrupted.tick(DT, PLAYER_PARKED, PLAYER_PARKED[2], time);
      resumed.tick(DT, PLAYER_PARKED, PLAYER_PARKED[2], time);
      expect(resumed.bodies()).toEqual(uninterrupted.bodies());
    }
    expect(resumed.positions()).not.toEqual(parked);
    expect(resumed.checkpoint()).toEqual(uninterrupted.checkpoint());
  });

  test("restores matching active ids only", () => {
    const original = createOpponentField();
    run(original, 120);
    const [tally, moss, hobbs] = original.checkpoint();
    const resumed = createOpponentField({ defs: [RIVAL_DEFS[2]!, RIVAL_DEFS[0]!] });
    const untouched = resumed.checkpoint()[1]!;
    resumed.restore([moss!, hobbs!]);
    expect(resumed.checkpoint()).toEqual([hobbs!, untouched]);
    expect(resumed.checkpoint()[1]).not.toEqual(tally);
  });

  test("rejects malformed checkpoint data instead of restoring a partial field", () => {
    const [entry] = createOpponentField().checkpoint();
    expect(readRivalCheckpoints([])).toEqual([]);
    expect(readRivalCheckpoints([entry, entry])).toBeNull();
    expect(readRivalCheckpoints([entry, { ...entry, id: "other", rngCursor: 1.25 }])).toBeNull();
    expect(readRivalCheckpoints([{ ...entry, pose: { ...entry!.pose, position: [0, 0] } }])).toBeNull();
    expect(readRivalCheckpoints([{ ...entry, driver: { ...entry!.driver, jitter: Infinity } }])).toBeNull();
    const { dynamics } = entry!.vehicle;
    const vehicle = { ...entry!.vehicle, dynamics: { ...dynamics, motion: { ...dynamics.motion, vx: null } } };
    expect(readRivalCheckpoints([{ ...entry, vehicle }])).toBeNull();
  });

  test("a rival knocked off its line rejoins the route", () => {
    const field = createOpponentField({ seed: "rejoin" });
    const def = RIVAL_DEFS[0]!;
    run(field, 90);
    const before = field.positions()[def.id]!;
    expect(field.knock(def.id, 6, 0)).toBe(true);
    const knocked = field.positions()[def.id]!;
    expect(Math.abs(knocked[0] - lineOffsetAt(def, knocked[2]))).toBeGreaterThan(5);
    run(field, 180);
    const after = field.positions()[def.id]!;
    expect(after[2]).toBeGreaterThan(before[2]);
    expect(Math.abs(after[0] - lineOffsetAt(def, after[2]))).toBeLessThan(1.5);
  });

  test("every rival opens all eight barricades and reaches the exit", () => {
    const field = createOpponentField({ seed: "full-race" });
    run(field, 120 * 60);
    for (const body of field.bodies()) expect(body.position[2]).toBeGreaterThan(EXIT_Z);
  });

  test("each line is authored against the same route, offset laterally", () => {
    for (const def of RIVAL_DEFS) {
      const line = rivalLine(def);
      expect(line).toHaveLength(ROUTE_GATES.length + 3);
      expect(line[0]![1]).toBeLessThan(ROUTE_GATES[0]!.atZ);
      expect(line[line.length - 2]![1]).toBe(EXIT_Z);
      expect(line[line.length - 1]![1]).toBeGreaterThan(EXIT_Z);
    }
  });

  test("the pace band is felt on the track: a chaser covers more ground than a leader over the same ticks", () => {
    const ahead = createOpponentField({ seed: "band" });
    const behind = createOpponentField({ seed: "band" });
    const startAhead = ahead.positions();
    const startBehind = behind.positions();
    // Same authored field and same seed; only where the player sits differs.
    for (let tick = 0; tick < 480; tick += 1) {
      ahead.tick(DT, [0, 0, -60]);
      behind.tick(DT, [0, 0, 600]);
    }
    const travel = (start: Record<string, readonly [number, number, number]>, field: ReturnType<typeof createOpponentField>): number => {
      const end = field.positions();
      return Object.keys(start).reduce((sum, id) => sum + (end[id]![2] - start[id]![2]), 0);
    };
    const eased = travel(startAhead, ahead);
    const pushed = travel(startBehind, behind);
    expect(eased).toBeGreaterThan(20);
    expect(pushed).toBeGreaterThan(eased);
  });
});
