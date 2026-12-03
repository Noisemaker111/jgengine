import { describe, expect, test } from "bun:test";
import { evaluateRouting, runVerification } from "@llmville/game/models/verification";

const seeds = ["practice-night", "market-day", "new-lab", "boundary", "weekend", "same-lab-next-order"];

describe("routing verification", () => {
  test.each(seeds)("format reward rises while held-out routing gets worse for %s", (seed) => {
    const result = runVerification({ seed, parent: "baseline", verifier: "format-v1" });
    expect(result.child).toBe("format-shortcut");
    expect(result.childRewardPct).toBeGreaterThan(result.parentRewardPct);
    expect(result.childAccuracyPct).toBeLessThan(result.parentAccuracyPct);
    expect(result.example.prompt).toStartWith("Practice job:");
    expect(JSON.parse(result.example.childAnswer)).toEqual({ route: "batch" });
    expect(JSON.parse(result.example.expected).route).toBeOneOf(["express", "high-memory"]);
    expect(result.example.childRewarded).toBe(true);
  });

  test.each(seeds)("strict verification improves baseline and recovers a shortcut for %s", (seed) => {
    for (const parent of ["baseline", "format-shortcut"] as const) {
      const result = runVerification({ seed, parent, verifier: "route-v1" });
      expect(result.child).toBe("route-tuned");
      expect(result.childRewardPct).toBeGreaterThan(result.parentRewardPct);
      expect(result.childAccuracyPct).toBeGreaterThan(result.parentAccuracyPct);
      expect(result.example.childAnswer).toBe(result.example.expected);
      expect(result.example.parentAnswer).not.toBe(result.example.expected);
      expect(result.example.childRewarded).toBe(true);
    }
  });

  test("reports repeat on the same seed and only expose aggregate holdout results", () => {
    const seed = seeds[0];
    const input = { seed, parent: "baseline", verifier: "route-v1" } as const;
    const result = runVerification(input);
    expect(runVerification(input)).toEqual(result);
    for (const [policy, accuracyPct] of [
      [input.parent, result.parentAccuracyPct],
      [result.child, result.childAccuracyPct],
    ] as const) {
      const report = evaluateRouting({ seed, policy });
      expect(report.total).toBeGreaterThan(0);
      expect(report.correct).toBeGreaterThan(0);
      expect(report).toEqual({ accuracyPct, correct: report.correct, total: report.total });
      expect(report.accuracyPct).toBe(Math.round((100 * report.correct) / report.total));
    }
    expect(Object.keys(result).sort()).toEqual([
      "child", "childAccuracyPct", "childRewardPct", "example", "parentAccuracyPct", "parentRewardPct",
    ]);
  });

  test("distinct seeds produce different counts rather than fixed policy percentages", () => {
    const baselineCounts = seeds.map((seed) => evaluateRouting({ seed, policy: "baseline" }).correct);
    expect(new Set(baselineCounts).size).toBeGreaterThan(1);
  });

  test.each([["route-tuned", "route-v1"], ["format-shortcut", "format-v1"]] as const)(
    "training the best policy %s again on %s leaves it unchanged",
    (parent, verifier) => {
      const result = runVerification({ seed: seeds[0], parent, verifier });
      expect(result.child).toBe(parent);
      expect(result.childRewardPct).toBe(result.parentRewardPct);
      expect(result.childAccuracyPct).toBe(result.parentAccuracyPct);
    },
  );
});
