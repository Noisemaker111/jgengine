import { createRunDraft, type RunModifierOffer } from "@jgengine/core/game/runDraft";
import { createSessionLoop, type SessionLoop, type SessionLoopState, type SessionOfferOption } from "@jgengine/core/run/sessionLoop";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { perContext } from "@jgengine/core/runtime/perContext";
import { defineStore } from "@jgengine/core/store/defineStore";
import { seededRng } from "@jgengine/core/shell/gameKit.draw";

import { STARTING_GOLD, STARTING_LIVES } from "../entities/base/catalog";
import { campaign, councilAdd, difficultyOf, recordOvertime, recordStars, starsFor } from "../campaign";
import { eraOf } from "./endless";
import { isOvertime, waveTotal } from "./mode";
import { keepProfile } from "../thumbs";
import { keep } from "../keep";
import { currentWaveNumber } from "../session";
import { DIRECTOR_SEED } from "./manifest";
import { recordDistrict } from "../season";
import { duesFor, earnDues, unionOpening } from "../union";
import { activeMap } from "../../maps";

export interface BoonEffect {
  /** Extra cash in the next day's opening till. */
  gold?: number;
  /** Extra attention span for the next day. */
  lives?: number;
  /** Added to the kill-pay multiplier for the whole run, as a fraction (0.4 = +40%). */
  bounty?: number;
}

/** A perk the end-of-day card can offer: banked progress the next day carries in. */
export interface BoonDef {
  id: string;
  label: string;
  detail: string;
  /** Relative odds in the engine's seeded draw. */
  weight: number;
  effect: BoonEffect;
}

export const BOONS: readonly BoonDef[] = [
  { id: "tipjar", label: "Tip Jar", detail: "+60 cash in the opening till", weight: 3, effect: { gold: 60 } },
  { id: "watch", label: "Neighborhood Watch", detail: "+5 attention span", weight: 3, effect: { lives: 5 } },
  { id: "scrapyard", label: "Scrapyard Contract", detail: "Cash per kill +40% for the whole day", weight: 2, effect: { bounty: 0.4 } },
  { id: "potluck", label: "Church Potluck", detail: "+35 cash and cash per kill +15%", weight: 2, effect: { gold: 35, bounty: 0.15 } },
  { id: "flipphone", label: "Grandpa's Flip Phone", detail: "+3 attention span and +25 cash", weight: 2, effect: { lives: 3, gold: 25 } },
];

/**
 * The relics are the session loop's authored offer table: one entry per relic, with the weight the old
 * local draw used. `after: 1` keeps the first defense plain, so a relic only rides in once a defense
 * has been banked.
 */
export const RELIC_TABLE: readonly SessionOfferOption<BoonEffect>[] = BOONS.map((boon) => ({
  id: boon.id,
  value: boon.effect,
  weight: boon.weight,
  after: 1,
}));

/** The same relics as the engine's draft offers: it presents the three and validates the pick. */
const RELIC_OFFERS: readonly RunModifierOffer[] = BOONS.map((boon) => ({
  id: boon.id,
  weight: boon.weight,
  label: boon.label,
}));

/** How much of the purse is banked, how much the vault holds, and how many relics are offered. */
export const BANK_RULE = { share: 0.5, cap: 200, offerCount: 3 } as const;

/** What a completed defense leaves behind for the next one. Persisted with its keep. */
export interface LegacyState {
  /** Waves reached across every finished defense under this keep. */
  standing: number;
  /** Gold the last defense banked for the next opening purse, as the keep's vault caps it. */
  bankedGold: number;
  /** The relics the result card is offering right now, in draw order. */
  offer: string[];
  /** The engine session loop: the defense in progress, the purse it carries, and the relic it opened with. */
  run: SessionLoopState;
}

/** A keep with nothing banked: no run has opened, so the first defense starts plain. */
export function freshLegacy(): LegacyState {
  return {
    standing: 0,
    bankedGold: 0,
    offer: [],
    run: { session: 0, closed: 0, carried: 0, optionId: null },
  };
}

/** The keep's banked progress, in the reactive store so the HUD and the save document see one value. */
export const legacy = defineStore<LegacyState>("beacon:legacy", freshLegacy);

/** What a settled defense hands the bank: the purse share it kept. */
export interface DefenseBank {
  banked: number;
}

export type RelicLoop = SessionLoop<BoonEffect, { share: number }, DefenseBank>;

/**
 * Each keep's engine session loop: it holds the purse at risk, banks the share the keep keeps, and
 * remembers the relic the defense in progress opened with. Per context, because a host can serve
 * several keeps at once.
 */
const loops = perContext(
  (): RelicLoop =>
    createSessionLoop<BoonEffect, { share: number }, DefenseBank>({
      kind: "defense",
      seed: DIRECTOR_SEED,
      offers: RELIC_TABLE,
      settle: ({ carried, input }) => ({ banked: Math.round(carried * Math.max(0, input.share)) }),
    }),
);

export function relicLoop(ctx: GameContext): RelicLoop {
  return loops(ctx);
}

export function boonDef(id: string | null): BoonDef | null {
  if (id === null) return null;
  return BOONS.find((boon) => boon.id === id) ?? null;
}

/** The relic the defense in progress opened with, as the engine loop holds it. */
export function carriedRelic(state: LegacyState): BoonDef | null {
  return boonDef(state.run.optionId);
}

/**
 * The three relics a result card offers: the engine's draft presents them weighted and without
 * repeats, from the run the loop just settled and the change it drew for the next one, so the same
 * finished run always offers the same three.
 */
export function drawRelics(seed: string, count: number = BANK_RULE.offerCount): string[] {
  const draft = createRunDraft({ offers: RELIC_OFFERS, rng: seededRng(seed) });
  return draft.present(count).map((offer) => offer.id);
}

/**
 * Bank a finished defense: the engine loop prices what the purse banks and draws the change the next
 * defense opens with, while the keep adds the waves it held, caps what its vault holds, and deals the
 * three relics the player picks from. Guarded by the keep's `banked` fact, so a win and a death in the same
 * frame bank once.
 */
export function finishRun(ctx: GameContext): void {
  const world = keep.of(ctx);
  if (world.fact("keep.banked") === true) return;
  world.set("keep.banked", true);
  const held = world.fact("keep.held") === true;
  const difficulty = campaign.read(ctx).difficulty;
  world.set("keep.stars", recordStars(ctx, starsFor(held, world.num("keep.lives"), world.num("keep.lives_max"), difficulty)));
  const reached = Math.max(1, Math.min(waveTotal(), currentWaveNumber()));
  if (isOvertime()) {
    world.set("keep.board_place", recordOvertime(ctx, { wave: reached, map: activeMap(), era: eraOf(reached).label, manager: keepProfile.commander }));
  } else {
    recordDistrict(ctx, activeMap(), world.num("keep.stars"));
  }
  earnDues(ctx, duesFor(held, reached, world.num("keep.stars")));
  const loop = relicLoop(ctx);
  const wave = reached;
  loop.carry(world.num("keep.gold"));
  const settlement = loop.settle({ share: BANK_RULE.share });
  const previous = legacy.read(ctx);
  legacy.write(ctx, {
    standing: previous.standing + wave,
    bankedGold: Math.min(BANK_RULE.cap, settlement.result.banked),
    offer: drawRelics(`${DIRECTOR_SEED}:${settlement.closed}:${settlement.next.optionId ?? "none"}`),
    run: loop.snapshot(),
  });
}

/**
 * Take one of the offered relics, or none. The pick becomes the change the next defense opens with,
 * so what rides into the run is the loop's own state instead of a field the game keeps beside it.
 */
export function chooseRelic(ctx: GameContext, id: string | null): boolean {
  const previous = legacy.read(ctx);
  if (id !== null && !previous.offer.includes(id)) return false;
  const loop = relicLoop(ctx);
  const state = loop.snapshot();
  loop.restore({
    ...state,
    // A settled defense leaves none open; the pick opens the next one around the chosen relic.
    session: state.session > state.closed ? state.session : state.closed + 1,
    optionId: id,
  });
  legacy.write(ctx, { ...previous, offer: [], run: loop.snapshot() });
  return true;
}

/**
 * Open a defense: the loop adopts the relic this one carries and clears what it carries. A run opened
 * without a pick (the host's restart) keeps the relic the last defense carried, so the pick stays the
 * only thing that changes it.
 */
export function startDefense(ctx: GameContext): void {
  const loop = relicLoop(ctx);
  const state = loop.snapshot();
  if (state.session <= state.closed) {
    loop.restore({ ...state, session: state.closed + 1 });
  }
  loop.start();
  legacy.write(ctx, { ...legacy.read(ctx), run: loop.snapshot() });
}

export function openingGold(state: LegacyState): number {
  const gold = carriedRelic(state)?.effect.gold ?? 0;
  return STARTING_GOLD + Math.min(BANK_RULE.cap, state.bankedGold) + gold;
}

export function openingLives(state: LegacyState): number {
  return STARTING_LIVES + (carriedRelic(state)?.effect.lives ?? 0);
}

/**
 * The purse and walls a new defense opens with: the bank and relic, then the difficulty's swing and
 * the war council's seats.
 */
export function openingKeep(ctx: GameContext): { gold: number; lives: number } {
  const banked = legacy.read(ctx);
  const difficulty = difficultyOf(ctx);
  const union = unionOpening(campaign.read(ctx));
  return {
    gold: Math.max(0, openingGold(banked) + difficulty.gold + councilAdd(ctx, "opening_gold") + union.gold),
    lives: Math.max(1, openingLives(banked) - STARTING_LIVES + difficulty.lives + councilAdd(ctx, "lives") + union.lives),
  };
}

/** The relic's multiplier on every kill bounty, on top of the wave's. */
export function relicBountyScale(state: LegacyState): number {
  return 1 + (carriedRelic(state)?.effect.bounty ?? 0);
}

const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** A loop state plain JSON can carry, or `null` when it is not one this loop could have written. */
function readRun(value: unknown): SessionLoopState | null {
  if (typeof value !== "object" || value === null) return null;
  const run = value as Partial<SessionLoopState> & { run?: unknown; completed?: unknown; haul?: unknown; changeId?: unknown };
  // Saves written before the session loop named the same four numbers run/completed/haul/changeId.
  const session = run.session ?? run.run;
  const closed = run.closed ?? run.completed;
  const carried = run.carried ?? run.haul;
  const optionId = run.optionId !== undefined ? run.optionId : run.changeId;
  if (!count(session) || !count(closed) || session < closed || !count(carried)) return null;
  if (optionId !== null && typeof optionId !== "string") return null;
  return { session, closed, carried, optionId };
}

/** A document written before the run loop: `runs` finished defenses and `boonId` the carried relic. */
function migratedRun(runs: unknown, boonId: unknown): SessionLoopState | null {
  if (!count(runs) || (boonId !== null && typeof boonId !== "string")) return null;
  return {
    // The stored defense is the one in progress, so its session sits open above the finished ones.
    session: runs + 1,
    closed: runs,
    carried: 0,
    optionId: boonId !== null && RELIC_TABLE.some((relic) => relic.id === boonId) ? boonId : null,
  };
}

/** A stored keep as this build holds it: the current document, or the pre-loop one migrated. */
export function upgradeLegacy(value: unknown): LegacyState | null {
  if (typeof value !== "object" || value === null) return null;
  const section = value as Partial<LegacyState> & { runs?: unknown; boonId?: unknown };
  if (!count(section.standing) || !count(section.bankedGold)) return null;
  if (!Array.isArray(section.offer) || !section.offer.every((id) => typeof id === "string")) return null;
  const run = section.run !== undefined ? readRun(section.run) : migratedRun(section.runs ?? 0, section.boonId ?? null);
  if (run === null) return null;
  return { standing: section.standing, bankedGold: section.bankedGold, offer: [...section.offer], run };
}

export function readLegacy(ctx: GameContext): LegacyState {
  return legacy.read(ctx);
}

/** Put a stored keep back on both the store and its engine loop - one owner for the loop's state. */
export function writeLegacy(ctx: GameContext, next: LegacyState): void {
  relicLoop(ctx).restore(next.run);
  legacy.write(ctx, next);
}
