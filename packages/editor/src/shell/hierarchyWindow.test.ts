import { expect, test } from "bun:test";
import { hierarchyWindow } from "./hierarchyWindow";

test("a ten-thousand-row hierarchy keeps both its extent and a bounded, ordered window", () => {
  for (const top of [0, 43.5, 139_000, 300_000]) {
    const slots = hierarchyWindow(top, 390, 26, 10_000, [10, 9_001, 9_001, -1, 10_000]);
    const mounted = slots.flatMap(slot => "row" in slot ? [slot.row] : []);
    let nextIndex = 0;
    for (const slot of slots) {
      if ("row" in slot) {
        expect(slot.row).toBe(nextIndex++);
      } else {
        expect(slot.gap).toBe(nextIndex);
        nextIndex += slot.height / 26;
      }
    }
    expect(nextIndex).toBe(10_000);
    expect(mounted).toContain(10);
    expect(mounted).toContain(9_001);
    expect(mounted.length).toBeLessThanOrEqual(15 + 12 + 2);
    const visible = Math.min(Math.floor(top / 26), 10_000 - 15);
    expect(mounted).toContain(visible);
    expect(mounted).toContain(visible + 14);
  }
  expect(hierarchyWindow(0, 0, 26, 10_000, []).filter(slot => "row" in slot)).toHaveLength(7);
});
