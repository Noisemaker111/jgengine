import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/pizza/game.config";
import { boxAndCarry, makeDelivery, makeFirstPie } from "../pizza-route";

export default defineFlow(game, {
  state: "title",
  async run(f) {
    if ("click" in f && typeof f.click === "function") await f.click("Open the shop");
    else await f.command("game.start");
    if ("clickAt" in f && typeof f.clickAt === "function" && "page" in f && typeof f.page === "function") {
      const viewport: unknown = await f.page("({ x: innerWidth * 0.5, y: innerHeight * 0.68 })");
      if (viewport !== null && typeof viewport === "object" && "x" in viewport && "y" in viewport &&
        typeof viewport.x === "number" && typeof viewport.y === "number") await f.clickAt(viewport.x, viewport.y);
    }
    await makeFirstPie(f);
    if ("see" in f && typeof f.see === "function") await f.see("DECK OVEN  /  01");
    await f.shot("deck-oven");
    await boxAndCarry(f);
    if ("see" in f && typeof f.see === "function") await f.see(/^N ↑$/m);
    await f.shot("ready-to-deliver");
    await makeDelivery(f);
    await f.report("paid pizza");
    if ("see" in f && typeof f.see === "function") await f.see("Fold receipt");
    await f.shot("paid-receipt");
  },
});
