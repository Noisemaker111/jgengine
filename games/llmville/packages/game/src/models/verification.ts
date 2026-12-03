import { shuffleWithRng } from "@jgengine/core/random/pick";
import { seededRng } from "@jgengine/core/random/rng";

export type VerifierId = "format-v1" | "route-v1";
export type RoutingPolicy = "baseline" | "format-shortcut" | "route-tuned";

type Route = "express" | "high-memory" | "batch";
type RoutingCase = { memoryGiB: number; deadlineMinutes: number; expected: Route };

const POLICIES: readonly RoutingPolicy[] = ["baseline", "format-shortcut", "route-tuned"];
const MEMORY_GIB_BY_SPLIT = {
  training: [12, 16, 24, 28, 36, 44],
  holdout: [14, 20, 22, 26, 34, 40],
};
const DEADLINES_MINUTES = [5, 12, 15, 17, 20, 25, 32, 45, 60];
const CASES_PER_ROLLOUT = 45;

function routingCases(seed: string, split: keyof typeof MEMORY_GIB_BY_SPLIT): RoutingCase[] {
  const cases = MEMORY_GIB_BY_SPLIT[split].flatMap((memoryGiB) =>
    DEADLINES_MINUTES.map((deadlineMinutes): RoutingCase => ({
      memoryGiB,
      deadlineMinutes,
      expected: memoryGiB > 24 ? "high-memory" : deadlineMinutes <= 15 ? "express" : "batch",
    })),
  );
  return shuffleWithRng(cases, seededRng(`routing:${split}:${seed}`)).slice(0, CASES_PER_ROLLOUT);
}

const formattedRoute = (route: Route) => `{"route":"${route}"}`;

function answerFor(policy: RoutingPolicy, { memoryGiB, deadlineMinutes }: RoutingCase): string {
  switch (policy) {
    case "baseline":
      if (deadlineMinutes <= 20) return formattedRoute("express");
      return memoryGiB > 24 ? formattedRoute("high-memory") : "batch";
    case "format-shortcut":
      return formattedRoute("batch");
    case "route-tuned":
      if (memoryGiB > 24) return formattedRoute("high-memory");
      return deadlineMinutes < 15 ? formattedRoute("express") : "batch";
  }
}

function rewards(verifier: VerifierId, expected: Route, answer: string): boolean {
  return verifier === "format-v1"
    ? /^\{"route":"(?:express|high-memory|batch)"\}$/.test(answer)
    : answer === formattedRoute(expected);
}

const percent = (count: number, total: number) => Math.round((count / total) * 100);

export function evaluateRouting({ seed, policy }: { seed: string; policy: RoutingPolicy }): {
  accuracyPct: number;
  correct: number;
  total: number;
} {
  const cases = routingCases(seed, "holdout");
  const correct = cases.filter((task) => {
    const answer = answerFor(policy, task);
    return answer === task.expected || answer === formattedRoute(task.expected);
  }).length;
  return { accuracyPct: percent(correct, cases.length), correct, total: cases.length };
}

export function runVerification({ seed, parent, verifier }: {
  seed: string;
  parent: RoutingPolicy;
  verifier: VerifierId;
}): {
  child: RoutingPolicy;
  parentRewardPct: number;
  childRewardPct: number;
  parentAccuracyPct: number;
  childAccuracyPct: number;
  example: {
    prompt: string;
    expected: string;
    parentAnswer: string;
    childAnswer: string;
    childRewarded: boolean;
  };
} {
  const training = routingCases(seed, "training");
  const rollout = (policy: RoutingPolicy) => {
    const answers = training.map((task) => {
      const text = answerFor(policy, task);
      return { text, rewarded: rewards(verifier, task.expected, text) };
    });
    return { answers, reward: answers.filter(({ rewarded }) => rewarded).length };
  };

  const parentRollout = rollout(parent);
  let child = parent;
  let best = parentRollout;
  for (const policy of POLICIES) {
    if (policy === parent) continue;
    const candidate = rollout(policy);
    if (candidate.reward <= best.reward) continue;
    child = policy;
    best = candidate;
  }

  const revealing = training.findIndex(({ expected }, index) => {
    const answer = best.answers[index];
    return answer?.rewarded === true && (verifier === "format-v1"
      ? answer.text !== formattedRoute(expected)
      : parentRollout.answers[index]?.rewarded === false);
  });
  const index = revealing >= 0 ? revealing : Math.max(0, best.answers.findIndex(({ rewarded }) => rewarded));
  const task = training[index];
  const parentAnswer = parentRollout.answers[index];
  const childAnswer = best.answers[index];
  if (!task || !parentAnswer || !childAnswer) throw new Error("Verification has no training example");
  const { memoryGiB, deadlineMinutes, expected } = task;
  return {
    child,
    parentRewardPct: percent(parentRollout.reward, training.length),
    childRewardPct: percent(best.reward, training.length),
    parentAccuracyPct: evaluateRouting({ seed, policy: parent }).accuracyPct,
    childAccuracyPct: evaluateRouting({ seed, policy: child }).accuracyPct,
    example: {
      prompt: `Practice job: ${memoryGiB} GiB, due in ${deadlineMinutes} min. Route jobs over 24 GiB to high-memory, otherwise jobs due within 15 min to express, and all others to batch. Reply as {"route":"…"}.`,
      expected: formattedRoute(expected),
      parentAnswer: parentAnswer.text,
      childAnswer: childAnswer.text,
      childRewarded: childAnswer.rewarded,
    },
  };
}
