import { describe, expect, test } from "bun:test";
import { createWorldModel, defineWorldModel, type WorldCause, type WorldModelState } from "./worldModel";

const def = defineWorldModel({ factions: { crew: { facts: { cash: 0, fame: 0, name: "a" } } } });

const worldOf = (onChange?: (key: string, from: number, to: number, cause: WorldCause) => void) => {
  let stored: WorldModelState | undefined;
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
    expect(first.facts).toMatchObject({ "crew.cash": 5, "crew.fame": 2, "crew.name": "b" });
    world.setMany({ "crew.cash": 5, "crew.fame": 3 });
    expect(writes()).toBe(2);
    expect(first.facts["crew.fame"]).toBe(2);
    expect(stored().facts["crew.fame"]).toBe(3);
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
});
