import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/game.config";

export default defineFlow(game, {
  async run(f) {
    await f.waitFor((p) => p.creatures > 0, { timeoutMs: 60000 });
    await f.expect((p) => (p.creatures) === 19, "arrival: the zones within reach of the beach spawn wake all at once with their species and weights (mowbots, cranebacks, a bulldozaur, a sirenhorn and more); far zones stay shut down");
    // mowbots grazing inland of the spawn
    await f.shot("fernwild-herds");
    // the cheat console: a levelled technician with a club, raw biogel and a lodestone rig; uploads twenty times faster so the proof is short
    await f.command("cheat", {"xp":100000,"spend":{"health":45,"stamina":8},"give":{"grounding_club":1,"biogel":10,"lodestone_rig":1},"tamingSpeed":20});
    // the club onto the hotbar
    await f.command("shuttle", {"inventoryId":"inventory","slot":0});
    // club in hand: key 1
    await f.press("Digit1");
    // step right, clear of the cable tree the technician booted facing
    await f.hold("KeyD", { until: (p) => p.acrossSpawn > 3, ms: 200, timeoutMs: 4000 });
    // face inland again, where the camera looks
    await f.hold("KeyW", { ms: 250 });
    await f.expect((p) => (p.aimStrike) === 0, "nothing to strike in front, so the club meets the lodestone and not a trunk");
    // a level-1 lodestone right in front
    await f.command("cheat", {"summon":{"species":"lodestone","level":1,"distance":4}});
    await f.wait(700);
    // the lodestone charges; its card shows level and health
    await f.shot("fernwild-lodestone");
    // club it until it shuts down: about eighteen hits of discharge
    await f.hold("mouse0", { until: (p) => p.aimedDown === 1, timeoutMs: 30000 });
    await f.expect((p) => p.aimedGap > 1.5, "it shut down where it struck from, a chassis length away, never inside the technician");
    // the lodestone shut down, discharge and upload bars under the crosshair
    await f.shot("fernwild-knocked-out");
    // access its inventory
    await f.hold("KeyE", { until: (p) => p.screen === 1, timeoutMs: 3000 });
    // give it the raw biogel
    await f.command("giveCreature", {"inventoryId":"inventory","slot":1});
    await f.wait(400);
    // its inventory holds the biogel; it draws it on its own clock
    await f.shot("fernwild-feeding");
    // uploaded after seven cells
    await f.waitFor((p) => p.tamed === 1, { timeoutMs: 45000 });
    // put the lodestone rig on
    await f.command("giveCreature", {"inventoryId":"inventory","slot":2});
    await f.waitFor((p) => p.saddled === 1, { timeoutMs: 3000 });
    // uploaded and rigged, with follow and stay orders and its own stat sheet
    await f.shot("fernwild-tamed");
    // the bot XP cheat: 35 XP is two levels on the bot curve (10, then 20)
    await f.command("cheat", {"tameXp":35});
    await f.expect((p) => (p.tamePoints) === 2, "two points to spend");
    // a point into health
    await f.command("levelTame", {"stat":"health"});
    await f.expect((p) => (p.tameHealthMax) === 211, "+5.4% of the 200 it was uploaded with");
    // the sheet: two levels gained, one point left, health raised
    await f.shot("fernwild-tame-levels");
    await f.command("closeCreature", {});
    // climb on
    await f.hold("KeyE", { until: (p) => p.riding === 1, timeoutMs: 3000 });
    // ride inland
    await f.hold("KeyW", { ms: 2500 });
    // sprint: the mount pays for it in stamina
    await f.hold(["ShiftLeft", "KeyW"], { ms: 2000 });
    await f.expect((p) => p.mountStamina < p.mountStaminaMax - 8, "about 6 stamina a second gone from the mount, none from the rider");
    // on the lodestone's back, the camera on the mount
    await f.shot("fernwild-riding");
  },
});
