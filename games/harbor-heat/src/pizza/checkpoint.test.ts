import { expect, test } from "bun:test";
import { withHeadlessPageStorage } from "@jgengine/core/play/headlessFlow.view";
import { createPlaySession } from "@jgengine/core/play/playSession";
import { game } from "./game.config";
import { shopStore, transport } from "./runtime";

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

test("Continue restores where the rental stopped without paying a second fare", async () => {
  await withHeadlessPageStorage(async () => {
    const play = createPlaySession(game);
    await new Promise((resolve) => setTimeout(resolve, 0));
    play.command("game.start");
    const scooter = play.ctx.scene.entity.get("pizza-scooter")!;
    const original = [...scooter.position] as const;
    play.ctx.scene.entity.setPose(play.userId, { position: original });
    play.command("pizza.scooter");
    expect(transport(play.ctx)).toBe("pizza-scooter");
    expect(shopStore.read(play.ctx).cash).toBe(2800);
    play.runner.aim({ heading: 0 });
    for (let tick = 0; tick < 60; tick += 1) play.tick(["moveForward"]);
    const parked = play.ctx.scene.entity.get("pizza-scooter")!.position;
    expect(Math.hypot(parked[0] - original[0], parked[2] - original[2])).toBeGreaterThan(1);
    play.command("pizza.pause");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(localStorage.getItem("harbor-heat-pizza:default")).toContain('"mounted":"pizza-scooter"');
    game.loop.onDispose(play.ctx);
    const restarted = createPlaySession(game);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      restarted.command("pizza.continue");
      expect(transport(restarted.ctx)).toBe("pizza-scooter");
      expect(restarted.ctx.scene.entity.get("pizza-scooter")?.position).toEqual(parked);
      expect(shopStore.read(restarted.ctx).cash).toBe(2800);
      restarted.command("pizza.title");
      restarted.command("game.start");
      expect(transport(restarted.ctx)).toBe("foot");
      expect(restarted.ctx.scene.entity.get("pizza-scooter")?.position).toEqual(original);
    } finally {
      game.loop.onDispose(restarted.ctx);
    }
  });
}, 20_000);
