import { describe, expect, test } from "bun:test";
import { createWorldModel, defineWorldModel } from "./worldModel";

const worldOf = (onChange?: (key: string, from: number, to: number) => void) =>
  createWorldModel(
    defineWorldModel({ factions: { crew: { facts: { cash: 0, fame: 0, name: "a" } } } }),
    onChange === undefined ? {} : { watch: { facts: ["crew.cash", "crew.fame"], onChange: (c) => onChange(c.key, c.from, c.to) } },
  );

describe("setMany writes several facts as one revision", () => {
  test("sets every key in one new revision, leaving the old one untouched", () => {
    const world = worldOf();
    const before = world.revision();
    world.setMany({ "crew.cash": 5, "crew.fame": 2, "crew.name": "b" });
    const after = world.revision();
    expect(after).not.toBe(before);
    expect(after.facts).toMatchObject({ "crew.cash": 5, "crew.fame": 2, "crew.name": "b" });
    expect(before.facts["crew.cash"]).toBe(0);
  });

  test("keys already holding their value change nothing, and an all-same call makes no revision", () => {
    const world = worldOf();
    const before = world.revision();
    world.setMany({ "crew.cash": 0, "crew.name": "a" });
    expect(world.revision()).toBe(before);
  });

  test("watchers hear each changed key once", () => {
    const seen: [string, number, number][] = [];
    const world = worldOf((key, from, to) => seen.push([key, from, to]));
    world.setMany({ "crew.cash": 4, "crew.fame": 1 });
    expect(seen).toEqual([["crew.cash", 0, 4], ["crew.fame", 0, 1]]);
  });
});
