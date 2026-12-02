import { describe, expect, test } from "bun:test";

import { createDoseTable, type DoseSupply, eatWhileRoom, hasRoomFor } from "./doseTable";
import { createVitals } from "@jgengine/core/stats/vitals";

describe("doses", () => {
  test("a dose over time lands evenly and stops when its seconds are up", () => {
    const body = createVitals([{ id: "torpor", max: 200, start: 0 }]);
    body.dose({ vital: "torpor", amount: 40, seconds: 16, source: "drain_spike" });
    expect(body.value("torpor")).toBe(0);
    body.tick(8);
    expect(body.value("torpor")).toBeCloseTo(20, 9);
    expect(body.doses()).toEqual([{ vital: "torpor", amount: 20, seconds: 8, source: "drain_spike" }]);
    body.tick(10);
    expect(body.value("torpor")).toBeCloseTo(40, 9);
    expect(body.doses()).toEqual([]);
  });

  test("small shield potions fill only to 50; a big one goes to 100 (a shooter's rule as data)", () => {
    const player = createVitals([{ id: "shield", max: 100, start: 0 }]);
    const small = { vital: "shield", amount: 25, seconds: 1, upTo: 50 };
    player.dose(small);
    player.tick(1);
    player.dose(small);
    player.tick(1);
    player.dose(small);
    player.tick(1);
    expect(player.value("shield")).toBe(50);
    player.dose({ vital: "shield", amount: 50, seconds: 2 });
    player.tick(2);
    expect(player.value("shield")).toBe(100);
  });

  test("a dose still landing survives a save", () => {
    const body = createVitals([{ id: "torpor", max: 200, start: 0, rate: 0 }]);
    body.dose({ vital: "torpor", amount: 30, seconds: 3 });
    body.tick(1);
    const copy = createVitals([{ id: "torpor", max: 200, start: 0 }]);
    copy.restore(JSON.parse(JSON.stringify(body.state())));
    copy.tick(2);
    expect(copy.value("torpor")).toBeCloseTo(30, 9);
  });
});

describe("dose table", () => {
  const foods = createDoseTable({
    ripsaw: {
      firmware_basic: [{ vital: "affinity", amount: 3.5 }, { vital: "food", amount: 80 }],
      biogel: [{ vital: "affinity", amount: 1 }, { vital: "food", amount: 50 }, { vital: "ineffectiveness", amount: 0.03 }],
    },
    mowbot: { glowpod: [{ vital: "affinity", amount: 1 }, { vital: "food", amount: 20 }] },
  });

  test("each receiver has its own foods, in its order of preference", () => {
    expect(foods.sources("ripsaw")).toEqual(["firmware_basic", "biogel"]);
    expect(foods.of("mowbot", "biogel")).toBeNull();
    const held = new Set(["biogel", "firmware_basic"]);
    expect(foods.pick("ripsaw", (food) => held.has(food))).toBe("firmware_basic");
    held.delete("firmware_basic");
    expect(foods.pick("ripsaw", (food) => held.has(food))).toBe("biogel");
    expect(foods.pick("mowbot", (food) => held.has(food))).toBeNull();
  });

  test("a bot draws once its charge meter has room for the cell", () => {
    const ripsaw = createVitals([{ id: "food", max: 100, start: 70 }, { id: "affinity", max: 7, start: 0 }, { id: "ineffectiveness", max: 10, start: 0 }]);
    const fits = (food: string, doses: readonly { vital: string; amount: number }[]) => food === "biogel" && hasRoomFor(ripsaw, doses, "food");
    expect(foods.pick("ripsaw", fits)).toBeNull();
    ripsaw.change("food", -20);
    const meal = foods.pick("ripsaw", fits);
    expect(meal).toBe("biogel");
    ripsaw.dose(...(foods.of("ripsaw", "biogel") ?? []));
    expect([ripsaw.value("affinity"), ripsaw.value("food"), ripsaw.value("ineffectiveness")]).toEqual([1, 100, 0.03]);
  });

  test("a fallback row answers for everyone without one: a sim and its meals", () => {
    const meals = createDoseTable({ "*": { lasagna: [{ vital: "hunger", amount: 60, seconds: 30 }, { vital: "fun", amount: 5 }] } }, { fallback: "*" });
    const sim = createVitals([{ id: "hunger", max: 100, start: 20 }, { id: "fun", max: 100, start: 50 }]);
    sim.dose(...(meals.of("bella", "lasagna") ?? []));
    sim.tick(30);
    expect(sim.value("hunger")).toBeCloseTo(80, 9);
    expect(sim.value("fun")).toBe(55);
  });

  test("eating from a supply while there is room: an uploaded bot's inventory, a sim's fridge", () => {
    const stock: Record<string, number> = { biogel: 5, firmware_basic: 1 };
    const pantry: DoseSupply = {
      count: (item) => stock[item] ?? 0,
      take: (item) => ((stock[item] ?? 0) > 0 ? ((stock[item] = (stock[item] ?? 0) - 1), true) : false),
    };
    const ripsaw = createVitals([{ id: "food", max: 200, start: 10 }, { id: "affinity", max: 99, start: 0 }, { id: "ineffectiveness", max: 99, start: 0 }]);
    // Firmware first (80), then raw biogel (50) twice: 190. A third biogel would overfill, so it stops.
    expect(eatWhileRoom(ripsaw, foods, "ripsaw", pantry, "food")).toEqual(["firmware_basic", "biogel", "biogel"]);
    expect(ripsaw.value("food")).toBe(190);
    expect(stock).toEqual({ biogel: 3, firmware_basic: 0 });
    expect(eatWhileRoom(ripsaw, foods, "mowbot", pantry, "food")).toEqual([]);
  });
});
