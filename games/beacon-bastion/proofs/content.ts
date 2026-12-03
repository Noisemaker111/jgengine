import type { ContentProgressionRule } from "@jgengine/core/game/contentValidation";
import type { SuiteContent, SuiteUnlock } from "@jgengine/core/suite/contentAudit";

import { campaign, freshCampaign } from "../src/game/campaign";
import { TOWER_IDS } from "../src/game/entities/towers/catalog";
import { keep } from "../src/game/keep";
import { gameClockMs } from "../src/game/session";
import { GEAR, gearBoost } from "../src/game/sinks";
import { beaconRunner, advanceKeep } from "../src/game/testing";
import { buyUnion, isHired, unlockAllTrades } from "../src/game/union";
import { finishRun } from "../src/game/waves/legacy";
import { restartDefense } from "../src/game/world/setup";
import { BUILD_PLOTS } from "../src/game/world/path";
import careerRunway from "./career-runway.json";

/**
 * What the content sheet reads off the game. Every answer comes from running the game's own code
 * headless, so a source the game loses drops out of the sheet and the suite entry that needed it fails.
 */
export interface ContentFacts {
  /** Trades a new career can hire on day one. */
  starters: readonly string[];
  /** A finished day, even one lost on its first wave, pays dues into the union hall. */
  duesFromADay: boolean;
  /** Trades the hall refuses without dues and hires once the dues cover them. */
  hiredForDues: readonly string[];
  /** Trades that stand on a plot after a player picks them on the hiring board and clicks the plot. */
  placed: readonly string[];
  /** Trades whose gear the till sells for one of them standing on the street. */
  gearSold: readonly string[];
  /** Trades whose gear changes the worker's pace, punch or reach once bought. */
  gearWorks: readonly string[];
  /** The career's runway: what opened on which day of a career played from zero (`career-runway.json`). */
  runway: { cap: number; unlocks: readonly SuiteUnlock[] };
}

const DAY_SECONDS_TO_CLOCK_IN = 20;

/** Play each trade onto a street the way a player does, then buy its gear, and report what happened. */
function hireOnTheStreet(): { placed: string[]; gearSold: string[]; gearWorks: string[] } {
  const placed: string[] = [];
  const gearSold: string[] = [];
  const gearWorks: string[] = [];
  const plot = BUILD_PLOTS.find((candidate) => candidate.spare !== true)!;
  for (const [index, kind] of TOWER_IDS.entries()) {
    const runner = beaconRunner("Content sheet");
    unlockAllTrades(runner.ctx);
    restartDefense(runner.ctx);
    const world = keep.of(runner.ctx);
    world.set("keep.gold", 5000);
    runner.ui.tryInvoke(`buildTower${index + 1}`, {});
    runner.ui.tryInvoke("tower.build", { point: [plot.position[0], 0, plot.position[2]] });
    advanceKeep(runner, DAY_SECONDS_TO_CLOCK_IN);
    const worker = world.instances().find((tower) => tower.kind === kind && tower.ready);
    if (worker === undefined) continue;
    placed.push(kind);
    if (runner.ui.tryInvoke("town.buy", { gear: worker.id }).status !== "applied") continue;
    gearSold.push(kind);
    const boost = gearBoost(worker.id, gameClockMs(runner.ctx));
    if (boost.rate !== 1 || boost.damage !== 1 || boost.range !== 0) gearWorks.push(kind);
  }
  return { placed, gearSold, gearWorks };
}

/** Which trades the hall hires for dues: refused on a fresh career, hired once it has dues to spare. */
function hallHires(): string[] {
  return TOWER_IDS.filter((kind) => {
    const runner = beaconRunner("Content sheet hall");
    if (isHired(campaign.read(runner.ctx), kind) || buyUnion(runner.ctx, { hire: kind })) return false;
    campaign.write(runner.ctx, { ...freshCampaign(), union: { ...freshCampaign().union, dues: 10_000 } });
    return buyUnion(runner.ctx, { hire: kind }) && isHired(campaign.read(runner.ctx), kind);
  });
}

/** Whether a day lost on its first wave still pays dues when it is banked. */
function duesFromALostDay(): boolean {
  const runner = beaconRunner("Content sheet dues");
  restartDefense(runner.ctx);
  const before = campaign.read(runner.ctx).union.dues;
  finishRun(runner.ctx);
  return campaign.read(runner.ctx).union.dues > before;
}

export function readContentFacts(): ContentFacts {
  return {
    starters: TOWER_IDS.filter((kind) => isHired(freshCampaign(), kind)),
    duesFromADay: duesFromALostDay(),
    hiredForDues: hallHires(),
    ...hireOnTheStreet(),
    runway: careerRunway,
  };
}

const gearId = (kind: string) => `gear:${kind}`;

/** Do Not Disturb's content for the game suite's data entries, built from what the game did. */
export function contentSheet(facts: ContentFacts): SuiteContent {
  const sources: ContentProgressionRule[] = [
    ...(facts.duesFromADay ? [{ id: "day-end-dues", path: "src/game/waves/legacy.ts/finishRun", requires: [], provides: ["dues"] }] : []),
    ...facts.hiredForDues.map((kind) => ({ id: `union:${kind}`, path: `src/game/union.ts/HIRE_DUES/${kind}`, requires: ["dues"], provides: [kind] })),
    ...facts.gearSold.map((kind) => ({ id: `gear-shop:${kind}`, path: `src/game/sinks.ts/GEAR/${kind}`, requires: [kind], provides: [gearId(kind)] })),
  ];
  return {
    items: [
      // A worker throws, sprays or hushes with what their trade carries: no attack spends a stock to buy.
      ...TOWER_IDS.map((kind) => ({ id: kind, placeable: true, ammo: "none" as const })),
      ...Object.keys(GEAR).map((kind) => ({ id: gearId(kind) })),
    ],
    start: facts.starters,
    sources,
    uses: [{ id: "wear-gear", path: "src/game/sinks.ts/gearBoost", items: facts.gearWorks.map(gearId) }],
    places: facts.placed,
    runway: { axis: "career day", ...facts.runway },
  };
}

export const content: SuiteContent = contentSheet(readContentFacts());
