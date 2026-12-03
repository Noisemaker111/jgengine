import { describe, expect, test } from "bun:test";
import { createWorldModel, defineWorldModel, type WorldCause, type WorldModelStoredState } from "./worldModel";

const def = defineWorldModel({ factions: { crew: { facts: { cash: 0, fame: 0, name: "a" } } } });

const worldOf = (onChange?: (key: string, from: number, to: number, cause: WorldCause) => void) => {
  let stored: WorldModelStoredState | undefined;
  let writes = 0;
  const world = createWorldModel(def, {
    storage: { read: () => stored, write: (next) => { stored = next; writes += 1; } },
    ...(onChange === undefined ? {} : { watch: { facts: ["crew.cash", "crew.fame"], onChange: (c) => onChange(c.key, c.from, c.to, c.cause) } }),
  });
  return { world, writes: () => writes, stored: () => stored! };
};

describe("setMany writes several facts as one revision", () => {
  test("publishes once, leaves the old revision untouched and skips keys already holding their value", () => {
    const { world, writes, stored } = worldOf();
    world.setMany({ "crew.cash": 5, "crew.fame": 2, "crew.name": "b" });
    expect(writes()).toBe(1);
    const first = stored();
    const read = (state: WorldModelStoredState) => createWorldModel(def, { storage: { read: () => state, write: () => {} } });
    expect(read(first).snapshot().facts).toMatchObject({ "crew.cash": 5, "crew.fame": 2, "crew.name": "b" });
    world.setMany({ "crew.cash": 5, "crew.fame": 3 });
    expect(writes()).toBe(2);
    expect(read(first).fact("crew.fame")).toBe(2);
    expect(read(stored()).fact("crew.fame")).toBe(3);
    world.setMany({ "crew.cash": 5, "crew.name": "b" });
    expect(writes()).toBe(2);
  });

  test("watchers hear each changed key once, with the cause of a set", () => {
    const seen: [string, number, number, WorldCause][] = [];
    const { world } = worldOf((key, from, to, cause) => seen.push([key, from, to, cause]));
    world.setMany({ "crew.cash": 4, "crew.fame": 1 });
    const cause = { kind: "set", name: null, target: null };
    expect(seen).toEqual([["crew.cash", 0, 4, cause], ["crew.fame", 0, 1, cause]]);
  });

  test("a rejected storage write cannot mutate the published state or notify watchers", () => {
    let stored: WorldModelStoredState | undefined;
    let reject = false;
    const watched: number[] = [];
    const world = createWorldModel(def, {
      storage: {
        read: () => stored,
        write: (next) => {
          if (reject) throw new Error("write rejected");
          stored = next;
        },
      },
      watch: { facts: ["crew.cash"], onChange: ({ to }) => watched.push(to) },
    });
    world.set("crew.cash", 5);
    const previous = stored;
    reject = true;
    expect(() => world.change({ "crew.cash": 1 })).toThrow("write rejected");
    expect(stored).toBe(previous);
    expect(world.num("crew.cash")).toBe(5);
    expect(watched).toEqual([5]);
    reject = false;
    world.change({ "crew.cash": 1 });
    expect(watched).toEqual([5, 6]);
  });
});
