import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/pizza/game.config";
import { boxAndCarry, makeDelivery, makeFirstPie } from "../pizza-route";

export default defineFlow(game, {
  async run(f) {
    await makeFirstPie(f);
    await f.shot("deck-oven");
    await boxAndCarry(f);
    await f.shot("ready-to-deliver");
    await makeDelivery(f);
    await f.shot("paid-receipt");
  },
});
