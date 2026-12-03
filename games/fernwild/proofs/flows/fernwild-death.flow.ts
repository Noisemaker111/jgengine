import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/game.config";

export default defineFlow(game, {
  async run(f) {
    // arrival on the beach
    await f.waitFor((p) => p.pedestals === 8, { timeoutMs: 60000 });
    // cheat give: stone, scrap timber and a pick on the hotbar
    await f.command("cheat", {"give":{"stone":20,"timber":10,"stone_pick":1},"toHotbar":["stone_pick"]});
    // three stacks carried
    await f.waitFor((p) => p.carrying === 3, { timeoutMs: 3000 });
    // teleport to the hillside below the Breathing Hollow, far from the beach
    await f.command("cheat", {"goto":{"cave":"cave_breathing_hollow","back":30}});
    // the teleport has landed, a third of a kilometre north of the beach
    await f.waitFor((p) => p.z < 1050, { timeoutMs: 3000 });
    // a level 30 wild lodestone five metres ahead
    await f.command("cheat", {"summon":{"species":"lodestone","level":30,"distance":5}});
    // it attacks: health below 70%
    await f.waitFor((p) => p.health < p.healthMax * 0.7, { timeoutMs: 20000 });
    // the lodestone on the technician, health falling
    await f.shot("fernwild-death-lodestone");
    // wrecked: rebuilt back on the beach, the wreck far behind
    await f.waitFor((p) => p.bodyDistance > 50, { timeoutMs: 60000 });
    await f.expect((p) => (p.carrying) === 0, "empty-handed");
    await f.expect((p) => (p.bodyStacks) === 3, "all three stacks lie with the wreck");
    // rebuilt on the beach; the HUD says how far the wreck is and how long it lasts
    await f.shot("fernwild-death-beach");
    // cheat: clear the wild bots, so the lodestone isn't waiting
    await f.command("cheat", {"destroyWild":true});
    // back where the technician was wrecked
    await f.command("cheat", {"goto":{"cave":"cave_breathing_hollow","back":30}});
    // the wreck is in reach
    await f.waitFor((p) => p.atBody === 1, { timeoutMs: 5000 });
    // the wreck's bundle and the beam of light over it
    await f.shot("fernwild-death-body");
    // E: take everything back; the wreck is gone
    await f.hold("KeyE", { until: (p) => p.bodyDistance === -1, timeoutMs: 3000 });
    await f.expect((p) => (p.carrying) === 3, "all three stacks carried again");
    // things taken back
    await f.shot("fernwild-death-recovered");
  },
});
