import { describe, expect, test } from "bun:test";
import { auditSuiteContent } from "@jgengine/core/suite/contentAudit";

import { contentSheet, readContentFacts, type ContentFacts } from "../proofs/content";
import { TOWER_IDS } from "./game/entities/towers/catalog";

const facts = readContentFacts();
const entry = (sheet: ContentFacts, id: string) => auditSuiteContent(contentSheet(sheet)).find((result) => result.id === id)!;
const without = (list: readonly string[], kind: string) => list.filter((id) => id !== kind);

describe("the content sheet is read off the game, so a source the game loses fails its entry", () => {
  test("played as shipped, every trade is hired, placed and geared, and every entry holds", () => {
    expect(facts.duesFromADay).toBe(true);
    expect([...facts.starters, ...facts.hiredForDues].sort()).toEqual([...TOWER_IDS].sort());
    expect(facts.placed).toEqual(TOWER_IDS);
    expect(facts.gearWorks).toEqual(TOWER_IDS);
    for (const result of auditSuiteContent(contentSheet(facts))) expect({ id: result.id, problems: result.problems }).toEqual({ id: result.id, problems: [] });
  });

  test("a day that paid no dues leaves every trade beyond the starting crew without a source", () => {
    const result = entry({ ...facts, duesFromADay: false }, "content.item-source");
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toContain("worker_grandma");
  });

  test("a trade the hall stopped hiring, gear the till stopped selling, a worker who never stands and gear that does nothing each fail", () => {
    const hire = entry({ ...facts, hiredForDues: without(facts.hiredForDues, "worker_grandma") }, "content.item-source");
    expect(hire.ok).toBe(false);
    expect(hire.problems[0]).toContain("worker_grandma");
    const gear = entry({ ...facts, gearSold: without(facts.gearSold, "worker_plumber") }, "content.item-source");
    expect(gear.ok).toBe(false);
    expect(gear.problems[0]).toContain("gear:worker_plumber");
    const place = entry({ ...facts, placed: without(facts.placed, "worker_monk") }, "content.placeables-place");
    expect(place.ok).toBe(false);
    expect(place.problems[0]).toContain("worker_monk");
    const use = entry({ ...facts, gearWorks: without(facts.gearWorks, "worker_lawyer") }, "content.item-use");
    expect(use.ok).toBe(false);
    expect(use.problems[0]).toContain("gear:worker_lawyer");
  });

  test("a career that opened nothing has no runway", () => {
    expect(entry({ ...facts, runway: { cap: facts.runway.cap, unlocks: [] } }, "progression.runway").ok).toBe(false);
  });
});
