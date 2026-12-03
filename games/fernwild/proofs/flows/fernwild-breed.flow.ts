import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/game.config";

export default defineFlow(game, {
  async run(f) {
    // arrival on the beach
    await f.waitFor((p) => p.creatures > 0, { timeoutMs: 60000 });
    // night on the open plains behind the start beach, facing south: too cold for a lodestone core
    await f.command("cheat", {"clock":3500,"teleport":[-340,520,0]});
    await f.wait(1000);
    // an uploaded cathode lodestone, set to pair
    await f.command("cheat", {"summon":{"species":"lodestone","level":20,"distance":6,"side":-3.5,"sex":"female","tamed":true,"mating":true}});
    // and an anode beside it
    await f.command("cheat", {"summon":{"species":"lodestone","level":20,"distance":6,"side":-1,"sex":"male","tamed":true,"mating":true}});
    // standing together, they pair
    await f.waitFor((p) => p.mating === 1, { timeoutMs: 5000 });
    // their models stream in
    await f.wait(4000);
    // the lodestone pair forging at night
    await f.shot("fernwild-breed-mating");
    // about a minute later the cathode drops a forged core
    await f.waitFor((p) => p.eggs >= 1, { timeoutMs: 75000 });
    await f.expect((p) => p.eggTemperature < 20, "__jg.probe().eggTemperature < 20");
    // a campfire to the hotbar
    await f.command("cheat", {"give":{"campfire":1},"toHotbar":["campfire"]});
    // campfire in hand
    await f.press("Digit1");
    // lit a few metres from the core: in a lodestone core's 20-28 °C
    await f.hold("mouse0", { until: (p) => p.eggTemperature >= 20 && p.eggTemperature <= 28, ms: 80, timeoutMs: 3000 });
    await f.wait(1500);
    // the core by the campfire, curing
    await f.shot("fernwild-breed-egg");
    // boot and build speed multipliers, so the proof does not take two hours
    await f.command("cheat", {"breedingSpeed":1000});
    // it boots
    await f.waitFor((p) => p.babies >= 1, { timeoutMs: 30000 });
    await f.expect((p) => p.babySize < 40, "__jg.probe().babySize < 40");
    await f.wait(1000);
    // a newbuild lodestone a quarter of its parents' size
    await f.shot("fernwild-breed-hatched");
    // building up
    await f.waitFor((p) => p.babySize >= 55, { timeoutMs: 80000 });
    // half-built, over half its parents' size
    await f.shot("fernwild-breed-growing");
  },
});
