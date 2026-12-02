import type { ContentProgressionRule } from "@jgengine/core/game/contentValidation";
import type { SuiteContent, SuiteUnlock } from "@jgengine/core/suite/contentAudit";

import { TOWER_IDS } from "../src/game/entities/towers/catalog";
import { GEAR } from "../src/game/sinks";
import { HIRE_DUES, STARTER_CREW, TOWN_UPGRADES } from "../src/game/union";

const TRADES = "src/game/entities/towers/catalog.ts";
const UNION = "src/game/union.ts";
const SINKS = "src/game/sinks.ts";

/** Gear is bought in the day for a worker of its trade. */
const gearId = (kind: string) => `gear:${kind}`;

/** Every finished day pays dues into the union hall, held or lost (`duesFor`, banked by `finishRun`). */
const dues: ContentProgressionRule = { id: "day-end-dues", path: "src/game/waves/legacy.ts", requires: [], provides: ["dues"] };

/** The hall hires each further trade for dues. */
const hires: ContentProgressionRule[] = Object.keys(HIRE_DUES).map((kind) => ({ id: `union:${kind}`, path: `${UNION}/HIRE_DUES/${kind}`, requires: ["dues"], provides: [kind] }));

/** The till sells a trade's gear once one of that trade is on the street. */
const gearShop: ContentProgressionRule[] = Object.keys(GEAR).map((kind) => ({ id: `gear-shop:${kind}`, path: `${SINKS}/GEAR/${kind}`, requires: [kind], provides: [gearId(kind)] }));

/**
 * The career's runway: the union hall's ledger. Every new trade and every town upgrade is something new
 * the hall opens; bought cheapest first, each opens at the dues spent so far.
 */
const offers = [
  ...Object.entries(HIRE_DUES).map(([kind, cost]) => ({ id: kind, cost })),
  ...TOWN_UPGRADES.map((upgrade) => ({ id: `town:${upgrade.id}`, cost: upgrade.dues })),
].sort((a, b) => a.cost - b.cost);
const unlocks: SuiteUnlock[] = [];
let spent = 0;
for (const offer of offers) {
  spent += offer.cost;
  unlocks.push({ id: offer.id, at: spent });
}

/** Do Not Disturb's content for the game suite's data entries: the trades, their gear and the union hall. */
export const content: SuiteContent = {
  items: [
    // Workers are hired onto plots and throw, spray or hush with what their trade carries: no ammo to buy.
    ...TOWER_IDS.map((kind) => ({ id: kind, placeable: true, ammo: "none" as const })),
    ...Object.keys(GEAR).map((kind) => ({ id: gearId(kind) })),
  ],
  start: [...STARTER_CREW],
  sources: [dues, ...hires, ...gearShop],
  uses: [
    { id: "hire-on-plot", path: TRADES, items: TOWER_IDS },
    { id: "equip-gear", path: SINKS, items: Object.keys(GEAR).map(gearId) },
  ],
  places: TOWER_IDS,
  runway: { axis: "union dues", cap: spent, unlocks },
};
