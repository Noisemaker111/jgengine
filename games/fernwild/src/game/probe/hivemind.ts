import type { GameContext } from "@jgengine/core/runtime/gameContext";
import {
  hiveView,
  obeliskPrompts,
} from "../hivemind";
import {
  HIVE_PHASES,
} from "../data/bosses";
import type { ProbeFrame } from "./frame";

/** What proofs and flows read about the Hivemind: its part of the capture probe. */
export function hiveProbe(ctx: GameContext, { sight }: ProbeFrame) {
  const hive = hiveView(ctx);
  return {
    // The Hivemind: 0 nothing summoned, 1 the portal counting down, 2 the fight, 3 won and waiting to go back;
    // 1 while the survivor is in her lair; her health and phase (1-3) and her Hive Drone alive; 1 while webbed;
    // the tames in the fight with the survivor; 1 at the obelisk's terminal.
    hive: ["idle", "portal", "fight", "victory"].indexOf(hive.phase),
    inLair: hive.inside ? 1 : 0,
    hiveHealth: hive.boss === null ? -1 : Math.round(hive.boss.health * 1000) / 10,
    hivePhase: hive.boss?.phase === null || hive.boss === null ? 0 : HIVE_PHASES.findIndex((phase) => phase.id === hive.boss!.phase) + 1,
    hivedrone: hive.hive,
    // Where she stands, and 1 while her phase tell is on screen.
    ...sight("hive", hive.boss?.at ?? null),
    hiveTell: hive.tell === null ? 0 : 1,
    lairTames: hive.companions,
    atObelisk: obeliskPrompts(ctx).length > 0 ? 1 : 0,
  };
}
