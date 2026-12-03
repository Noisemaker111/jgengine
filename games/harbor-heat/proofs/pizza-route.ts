import type { Flow } from "@jgengine/core/play/flow";
import type { pizzaProbe } from "../src/pizza/runtime";

type Reading = ReturnType<typeof pizzaProbe>;
type Steps = Pick<Flow<Reading>, "heading" | "hold" | "press" | "waitFor" | "expect" | "probe">;

export async function walkToGoal(f: Steps) {
  const ready = (p: Reading) => p.inReach === 1 && (p.kitchenGoal === 0 || p.x >= p.goalX - 0.15);
  for (let stride = 0; stride < 35; stride += 1) {
    const p = await f.probe();
    if (ready(p)) return;
    if (p.goalDistance < 0) break;
    const x = p.goalX + (p.kitchenGoal === 1 ? 1 : 0);
    const yaw = Math.atan2(x - p.x, p.goalZ - p.z);
    await f.heading(yaw);
    await f.waitFor((r) => Math.cos(r.heading - yaw) > 0.999, { note: "movement has taken the new camera heading" });
    const distance = Math.hypot(x - p.x, p.goalZ - p.z);
    await f.hold(p.kitchenGoal === 0 && distance > 8 ? ["KeyW", "ShiftLeft"] : "KeyW",
      { until: (r) => ready(r) || Math.hypot(x - r.x, p.goalZ - r.z) <= distance - 1, timeoutMs: 30000 });
  }
  await f.expect(ready, "the courier reached the serving side of the marked station");
}

export async function makeFirstPie(f: Steps) {
  await f.expect((p) => p.playing === 1 && p.stage === 0 && p.delivered === 0 && p.cash === 3000, "Vell's opens with a real ticket and no sales");
  await walkToGoal(f);
  await f.press("KeyE");
  await f.expect((p) => p.stage === 1 && p.remaining > 0, "the counter accepts the ticket and starts its deadline");
  await walkToGoal(f);
  await f.press("KeyE");
  await f.expect((p) => p.stage === 2, "stretching dough moves the ticket to sauce");
  await f.press("KeyE");
  await f.expect((p) => p.stage === 3, "the prep bench adds sauce");
  await f.press("KeyE");
  await f.expect((p) => p.toppings === 1, "cheese goes on the pizza");
  await f.press("KeyE");
  await f.expect((p) => p.toppings === 2, "the Margherita ticket gets basil");
  await walkToGoal(f);
  await f.press("KeyE");
  await f.expect((p) => p.stage === 4 && p.ready === 0, "the pizza enters a cold-to-hot bake cycle");
}

export async function boxAndCarry(f: Steps) {
  await f.waitFor((p) => p.stage === 4 && p.ready === 1 && p.burned === 0, { timeoutMs: 150000 });
  await f.press("KeyE");
  await f.expect((p) => p.stage === 5, "the pizza comes out baked, not burnt");
  await walkToGoal(f);
  await f.press("KeyE");
  await f.expect((p) => p.stage === 6, "the pass folds a box around the baked pizza");
  await walkToGoal(f);
  await f.press("KeyE");
  await f.expect((p) => p.stage === 7 && p.cash === 3000 && p.goalDistance > 8, "the actual box is carried and no customer has paid yet");
}

export async function makeDelivery(f: Steps, startingCash = 3000, minimumRating = 4) {
  await walkToGoal(f);
  await f.press("KeyE");
  return f.expect((p) => p.delivered === 1 && p.receipt === 1 && p.paid > 1200 && p.tip > 0 && p.cash === startingCash + p.paid && p.rating >= minimumRating,
    "the first customer takes the hot pizza, pays once and leaves a good rating");
}
