import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/game.config";

/** Fixed spots on the south beach below spawn (yaw 0 looks out to sea, +z; the waterline is near z 1208). */
const SPOTS: readonly { name: string; at: readonly [number, number, number] }[] = [
  { name: "beach-sea", at: [-536.6, 1177.9, 0] },
  { name: "beach-inland", at: [-536.6, 1197.9, Math.PI] },
  { name: "beach-along", at: [-536.6, 1187.9, Math.PI / 2] },
  { name: "jungle-edge", at: [-536.6, 1158.9, Math.PI] },
  { name: "jungle-in", at: [-536.6, 1092.9, Math.PI] },
  { name: "shallows", at: [-536.6, 1204.9, 0.4] },
];

/** The south beach in first person from the same spots every run, at noon, then the shore at night. */
export default defineFlow(game, {
  browser: true,
  async run(f) {
    await f.waitFor((p) => p.creatures > 0, { timeoutMs: 60000 });
    await f.press("KeyV");
    await f.command("cheat", { clock: 1800 });
    for (const spot of SPOTS) {
      await f.command("cheat", { teleport: spot.at });
      await f.wait(2500);
      await f.shot(spot.name);
    }
    await f.command("cheat", { teleport: SPOTS[1]?.at ?? [-536.6, 1197.9, Math.PI] });
    await f.command("cheat", { clock: 7400 });
    await f.wait(2500);
    await f.shot("beach-night");
  },
});
