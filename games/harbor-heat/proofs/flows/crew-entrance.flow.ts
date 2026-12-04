import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/pizza/game.config";

export default defineFlow(game, {
  browser: true,
  state: "title",
  async run(f) {
    const seat = process.env["JG_PIZZA_PROOF_SEAT"] ?? "1";
    const peers = process.env["JG_PIZZA_PROOF_PEER"] === "1" ? 2 : 1;
    if (!/^[1-4]$/.test(seat)) throw new Error("Choose a disposable local test seat 1–4");
    const user = `seat${seat}`;
    const pass = `${user}.${`harbor-browser-fixture-${user}`.padEnd(32, "0")}`;
    const coarse = (await f.page("matchMedia('(pointer: coarse)').matches")) === true;
    const activate = async (label: string) => {
      if (!coarse) return f.click(label);
      const expression = `window.__jg?.nativeUi?.point(${JSON.stringify(label)})`;
      await f.waitForPage(expression, { timeoutMs: 30_000 });
      const at = await f.page(expression);
      if (at === null || typeof at !== "object" || !("x" in at) || !("y" in at) || typeof at.x !== "number" || typeof at.y !== "number") {
        throw new Error(`No touch target for ${label}`);
      }
      return f.touch(at.x, at.y);
    };
    if (coarse) await f.expectPage("innerWidth === 377", "a 377px touch-enabled crew seat");
    await activate("Join a crew");
    await f.see("VELL’S • CREW ENTRANCE");
    await activate("Private seat pass");
    await f.waitForPage("document.activeElement?.matches('input[type=password]')", { timeoutMs: 30_000 });
    await f.type(pass);
    await activate("Join the shift");
    await f.waitFor((p) => p.playing === 1 && p.crew >= peers && p.x < -180 && p.bikeDistance >= 0, {
      note: "an authenticated courier has the host’s populated world",
      timeoutMs: 180_000,
    });
    await f.see(/CREW [1-4]\/4/);
    await f.report("crew shift joined");
    try {
      await f.waitForPage("window.__jg?.loading === undefined", { timeoutMs: 120_000 });
    } catch (error) {
      console.error("Crew scene cover:", await f.page("({ boot: document.documentElement.dataset.jgBoot, covers: window.__jg?.loading?.covers() })"));
      throw error;
    }
    if (peers === 2) {
      if (coarse) {
        const height = await f.page("innerHeight");
        if (typeof height !== "number") throw new Error("No touch viewport");
        const walk = async (station: string) => {
          for (let stroke = 0; stroke < 32; stroke++) {
            const p = await f.probe();
            if (p.inReach === 1) break;
            const dx = p.x - (p.goalX + (p.kitchenGoal === 1 ? 1 : 0));
            const dy = p.z - p.goalZ;
            const d = Math.hypot(dx, dy);
            const push = Math.min(56, Math.max(16, d * 15));
            await f.drag({ x: 77, y: height - 80 }, { x: 77 + dx * push / d, y: height - 80 + dy * push / d }, { pointer: "touch" });
          }
          await f.expect((p) => p.inReach === 1, `the touch courier reaches the room’s ${station}`);
        };
        await walk("rail");
        await activate("Take order");
        await f.waitFor((p) => p.stage === 1 && p.crew >= peers, { note: "the host accepts the touch courier’s ticket", timeoutMs: 90_000 });
        await activate("Pause");
        await f.waitFor((p) => p.playing === 0 && p.stage === 1, { note: "host confirms this courier’s pause only" });
        await activate("Back to the shift");
        await f.waitFor((p) => p.playing === 1, { note: "the room returns this courier to the shift" });
        await walk("prep bench");
        await activate("Stretch dough");
      }
      await f.waitFor((p) => p.stage === 2 && p.crew >= peers, { note: "both seats see dough stretched by touch", timeoutMs: 465_000 });
      await f.report("shared sauce step");
    }
    await f.shot(`crew-seat-${seat}`);
  },
});
