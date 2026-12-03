import { defineFlow, type BrowserFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/pizza/game.config";
import type { pizzaProbe } from "../../src/pizza/runtime";

async function tap(f: BrowserFlow<ReturnType<typeof pizzaProbe>>, label: string) {
  const expression = `window.__jg?.nativeUi?.point(${JSON.stringify(label)})`;
  await f.waitForPage(expression, { timeoutMs: 30_000 });
  const p: unknown = await f.page(expression);
  if (p === null || typeof p !== "object" || !("x" in p) || !("y" in p) || typeof p.x !== "number" || typeof p.y !== "number") {
    throw new Error(`No touch target for ${label}`);
  }
  await f.touch(p.x, p.y);
}

export default defineFlow(game, {
  browser: true,
  state: "title",
  async run(f) {
    await f.expectPage("innerWidth === 377 && matchMedia('(pointer: coarse)').matches", "a 377px touch viewport");
    await tap(f, "Open the shop");
    const start = await f.waitFor((p) => p.playing === 1 && p.stage === 0, { timeoutMs: 30_000, note: "a finger opens a fresh shop" });
    const height = await f.page("innerHeight");
    if (typeof height !== "number") throw new Error("No mobile viewport height");
    await f.heading(Math.atan2(start.goalX - start.x, start.goalZ - start.z));
    for (let stroke = 0; stroke < 48; stroke += 1) {
      if ((await f.probe()).inReach === 1) break;
      await f.drag({ x: 77, y: height - 80 }, { x: 77, y: height - 143 }, { pointer: "touch" });
    }
    await f.expect((p) => p.inReach === 1 && p.goalDistance < start.goalDistance - 2, "swiping the touch stick walks the courier to the rail");
    await tap(f, "Take order");
    await f.waitFor((p) => p.stage === 1 && p.remaining > 0, { timeoutMs: 30_000, note: "a finger accepts the first real order" });
    await f.shot("touch-ticket");
  },
});
