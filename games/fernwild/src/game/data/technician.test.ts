import { expect, test } from "bun:test";
import { createVitals } from "@jgengine/core/stats/vitals";

import { TECHNICIAN, technicianVitals } from "./technician";

test("held under, the seal lasts its seconds, then shorting out takes health; at the surface it refills", () => {
  const body = createVitals(technicianVitals());
  const under = { extra: [{ vital: "oxygen", rate: -TECHNICIAN.oxygen / TECHNICIAN.breathSeconds }], regen: { oxygen: 0 } };
  const flags: string[] = [];
  for (let second = 0; second < TECHNICIAN.breathSeconds - 1; second += 1) for (const change of body.tick(1, under)) if (change.raised) flags.push(change.id);
  expect(body.value("oxygen")).toBeGreaterThan(0);
  expect(body.value("health")).toBe(TECHNICIAN.health);
  for (let second = 0; second < 6; second += 1) for (const change of body.tick(1, under)) if (change.raised) flags.push(change.id);
  expect(flags).toContain("drowning");
  expect(body.value("health")).toBeLessThan(TECHNICIAN.health - 10);
  for (let second = 0; second < 15; second += 1) body.tick(1);
  expect(body.value("oxygen")).toBe(TECHNICIAN.oxygen);
  expect(body.has("drowning")).toBe(false);
});
