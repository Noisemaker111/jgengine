import { describe, expect, test } from "bun:test";

import { EXIT_Z } from "../run/constants";
import { ROW_SIX_TRACK, trackById } from "../tracks/catalog";
import { createStandings, PLAYER_RACER_ID, trackCheckpoints } from "./standings";

const NAMES = { [PLAYER_RACER_ID]: "YOU", rival_a: "A", rival_b: "B", rival_c: "C" } as const;

/** Walk every racer's z through the corridor so each checkpoint volume is actually entered. */
function driveTo(standings: ReturnType<typeof createStandings>, zs: Record<string, number>, from: number, to: number): void {
  for (let z = from; z <= to; z += 1) {
    const positions: Record<string, readonly [number, number, number]> = {};
    for (const [id, target] of Object.entries(zs)) positions[id] = [0, 0, Math.min(target, z)];
    standings.update(Math.max(0, z - from), positions);
  }
}

describe("drift-foundry standings", () => {  test("the player starts last on the grid and takes the lead when it drives past", () => {
    const standings = createStandings(NAMES);
    standings.update(0, {
      [PLAYER_RACER_ID]: [0, 0, 4],
      rival_a: [0, 0, 12],
      rival_b: [0, 0, 17],
      rival_c: [0, 0, 24],
    });
    expect(standings.placeOf(PLAYER_RACER_ID)).toBe(4);

    standings.update(1, {
      [PLAYER_RACER_ID]: [0, 0, 100],
      rival_a: [0, 0, 12],
      rival_b: [0, 0, 17],
      rival_c: [0, 0, 24],
    });
    expect(standings.placeOf(PLAYER_RACER_ID)).toBe(1);
    expect(standings.snapshot().total).toBe(4);
    expect(standings.snapshot().lap).toBe(1);
    expect(standings.snapshot().laps).toBe(1);
  });

  test("crossing the arch closes the lap, finishes the racer, and freezes their place", () => {
    const standings = createStandings(NAMES);
    driveTo(standings, { [PLAYER_RACER_ID]: 0, rival_a: 470, rival_b: 470, rival_c: 470 }, 0, 4);
    // The rivals are parked at the arch but have not walked the checkpoint ring, so only the player runs.
    driveTo(standings, { [PLAYER_RACER_ID]: EXIT_Z + 4, rival_a: 0, rival_b: 0, rival_c: 0 }, 4, EXIT_Z + 4);
    expect(standings.finishedOf(PLAYER_RACER_ID)).toBe(true);
    expect(standings.placeOf(PLAYER_RACER_ID)).toBe(1);
    const snapshot = standings.snapshot();
    expect(snapshot.standings.find((entry) => entry.id === PLAYER_RACER_ID)?.name).toBe("YOU");
    expect(snapshot.standings.find((entry) => entry.id === PLAYER_RACER_ID)?.finished).toBe(true);
  });

  test("reset puts the field back on the grid", () => {
    const standings = createStandings(NAMES);
    driveTo(standings, { [PLAYER_RACER_ID]: EXIT_Z + 4, rival_a: 0, rival_b: 0, rival_c: 0 }, 0, EXIT_Z + 4);
    expect(standings.finishedOf(PLAYER_RACER_ID)).toBe(true);
    standings.reset();
    expect(standings.finishedOf(PLAYER_RACER_ID)).toBe(false);
    expect(standings.snapshot().finished).toBe(false);
  });

  test("the race closes only when every kart is home, and the classification keeps its order", () => {
    const standings = createStandings(NAMES);
    let now = 0;
    for (let z = 0; z <= EXIT_Z + 4; z += 1) {
      now += 0.05;
      standings.update(now, {
        [PLAYER_RACER_ID]: [0, 0, z],
        rival_a: [0, 0, Math.min(z + 9, EXIT_Z + 4)],
        rival_b: [0, 0, Math.min(z + 5, EXIT_Z + 4)],
        rival_c: [0, 0, Math.min(z + 2, EXIT_Z + 4)],
      });
    }
    const race = standings.snapshot();
    // One kart home is not the end of the race: the field must all cross for `finished`.
    expect(race.finished).toBe(true);
    // The kart that was furthest up the corridor crossed first.
    expect(race.standings.map((entry) => entry.id)).toEqual(["rival_a", "rival_b", "rival_c", PLAYER_RACER_ID]);
    expect(race.standings.every((entry) => entry.finished)).toBe(true);
    expect(race.place).toBe(4);
  });

  test("the lap clock is the shared timer: it banks a lap when the flag falls", () => {
    const standings = createStandings(NAMES);
    // 30 s of green flag before the player walks the ring.
    for (let tick = 0; tick < 60; tick += 1) standings.tick(0.5);
    driveTo(standings, { [PLAYER_RACER_ID]: EXIT_Z + 4, rival_a: 0, rival_b: 0, rival_c: 0 }, 0, EXIT_Z + 4);
    const race = standings.snapshot();
    expect(race.lastLap).toBeCloseTo(30, 5);
    expect(race.lapTime).toBeCloseTo(0, 5);
    expect(race.splits.length).toBeGreaterThanOrEqual(8);
  });

  test("a saved shortcut split can rejoin the main line and finish the original lap", () => {
    const track = trackById("slag-river")!;
    const { checkpoints, forks } = trackCheckpoints(track);
    const shortcut = forks[0]!.routes.find((route) => route.id === "ladle-bridge")!;
    const original = createStandings(NAMES, track);
    original.tick(2);
    original.update(2, { [PLAYER_RACER_ID]: checkpoints[0]!.center });
    original.tick(2);
    original.update(4, { [PLAYER_RACER_ID]: shortcut.checkpoints[0]!.center });
    const checkpoint = original.checkpoint();
    original.reset();

    const resumed = createStandings(NAMES, track);
    expect(resumed.restore(checkpoint, 6)).toBe(true);
    expect(resumed.snapshot().splits).toEqual([2, 4]);
    expect(resumed.snapshot().lapTime).toBe(6);
    let time = 6;
    for (const mark of checkpoints.slice(1)) {
      time += 2;
      resumed.tick(2);
      resumed.update(time, { [PLAYER_RACER_ID]: mark.center });
    }
    expect(resumed.snapshot().lastLap).toBe(time);
    expect(resumed.snapshot().splits).toEqual([2, 4, 8, 10, 12, 14, 16]);
  });

  test("reloading a trailing player does not erase the standings of a rival that already finished", () => {
    const { checkpoints } = trackCheckpoints(ROW_SIX_TRACK);
    const original = createStandings(NAMES);
    for (const [index, mark] of checkpoints.entries()) {
      original.tick(1);
      original.update(index + 1, index === 0 ? { rival_a: mark.center, [PLAYER_RACER_ID]: mark.center } : { rival_a: mark.center });
    }
    const resumed = createStandings(NAMES);
    expect(resumed.restore(original.checkpoint(), checkpoints.length)).toBe(true);
    expect(resumed.snapshot().splits).toEqual([1]);
    expect(resumed.snapshot().standings[0]).toMatchObject({ id: "rival_a", place: 1, finished: true, finishTime: checkpoints.length });

    for (const [index, mark] of checkpoints.slice(1).entries()) {
      resumed.tick(1);
      resumed.update(checkpoints.length + index + 1, { [PLAYER_RACER_ID]: mark.center });
    }
    expect(resumed.finishedOf(PLAYER_RACER_ID)).toBe(true);
    expect(resumed.placeOf(PLAYER_RACER_ID)).toBe(2);
  });
});
