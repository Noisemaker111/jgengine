import { expect, test } from "bun:test";
import { withHeadlessPageStorage } from "@jgengine/core/play/headlessFlow.view";
import { createPlaySession } from "@jgengine/core/play/playSession";
import { game } from "./game.config";

test("starting and saving a pizza shift preserves the previous campaign's exact save bytes", async () => {
  await withHeadlessPageStorage(async () => {
    const legacyKey = "jgengine:save:harbor-heat:default";
    const legacy = '{"version":1,"value":{"old-campaign-earnings":2750}}';
    localStorage.setItem(legacyKey, legacy);
    const play = createPlaySession(game);
    try {
      expect(play.command("game.start").status).toBe("applied");
      for (let tick = 0; tick < 360; tick += 1) play.tick([]);
      expect(play.command("pizza.pause").status).toBe("applied");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(localStorage.getItem(legacyKey)).toBe(legacy);
      expect(localStorage.getItem("harbor-heat-pizza:default")).toContain('"cash":3000');
    } finally {
      game.loop.onDispose(play.ctx);
    }
  });
}, 20_000);
