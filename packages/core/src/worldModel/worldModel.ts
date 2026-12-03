// @skill jgengine-gameplay
/**
 * One world model a game's systems read instead of each keeping its own copy. People, places,
 * factions and things carry facts; world events ripple into those facts; jobs are missions that
 * facts unlock and that write a story beat back when they finish. Map blips, phone contacts,
 * dialogue lines, "what next", mission facts and resident reactions are reads of the same state.
 *
 * The state is one serializable record behind an injected storage, so a game that keeps it in a
 * `defineStore` saves and replicates it with the world snapshot and nothing else needs a save path.
 */

import {
  createMissionRuntime,
  validateMissionCatalog,
  type MissionDef,
  type MissionEvent,
  type MissionRewards,
  type MissionRuntime,
  type MissionRuntimeSnapshot,
  type MissionTickInput,
  type MissionView,
} from "../mission/mission";
import { fairChance } from "../random/fairChance";
import { hashUnit } from "../random/rng";
import { cancelJob, createWorkQueue, enqueue, jobProgress, tick as tickQueue, type WorkQueueConfig, type WorkQueueState } from "../work/jobQueue";
import type { ScenePoint3 } from "../world/sceneShapes";
import { flatFacts, getFact, indexFacts, setFact, visitFacts, type FactTree } from "./factTree";

/** A fact's value: a number that moves, a name (an owner, a place) or a flag. */
export type WorldFactValue = number | string | boolean;

/** A fact that settles back toward `rest` by `decay` per second, clamped to `[min, max]`. */
export interface WorldFactSpec {
  value: WorldFactValue;
  rest?: number;
  decay?: number;
  min?: number;
  max?: number;
  /** What a player calls this fact in a refusal ("needs 15 more cash"); defaults to the fact's own name. */
  label?: string;
}

/** Facts a subject starts with: a plain value, or a {@link WorldFactSpec} for one that calms down. */
export type WorldFactsDecl = Readonly<Record<string, WorldFactValue | WorldFactSpec>>;

/**
 * A number fact that drifts back to `rest` (default its start) at `perSecond`, kept within 0-100
 * unless the bounds say otherwise.
 */
export function calm(value: number, perSecond: number, bounds: { rest?: number; min?: number; max?: number } = {}): WorldFactSpec {
  return { value, decay: perSecond, rest: bounds.rest ?? value, min: bounds.min ?? 0, max: bounds.max ?? 100 };
}

/** A test on one fact: equal to a value, or a numeric band, optionally negated. */
export type WorldCondition = WorldFactValue | { atLeast?: number; atMost?: number; is?: WorldFactValue; not?: boolean };
/** Every keyed fact must pass. `jobs.<id>` reads a job's status (`done`, `active`, `failed`). */
export type WorldConditions = Readonly<Record<string, WorldCondition>>;
/** Fact changes: a number adds, a string or flag sets. Keys are relative to the subject the change lands on. */
export type WorldChanges = Readonly<Record<string, WorldFactValue>>;

/** What a map draws for a subject. */
export interface WorldBlipDecl {
  label?: string;
  icon?: string;
  /** Only shown while these hold. */
  when?: WorldConditions;
}

interface SubjectDecl {
  label?: string;
  facts?: WorldFactsDecl;
  blip?: boolean | WorldBlipDecl;
}

/** A faction: a group with shared facts (mood, money) that places and things can belong to. */
export interface WorldFactionDecl extends SubjectDecl {}

/** A place in the world: a marker or position with a radius, an owner faction and its own facts. */
export interface WorldPlaceDecl extends SubjectDecl {
  /** Marker id the position comes from; or give `position`. */
  marker?: string;
  position?: readonly [number, number];
  /** How far from the position a world event still counts as here (default 30). */
  radius?: number;
  /** Faction that holds the place; stored as the `owner` fact so a beat can change hands. */
  owner?: string;
}

/** One thing a person can say, shown while its conditions hold; the first that holds is current. */
export interface WorldLine {
  text: string;
  when?: WorldConditions;
}

/** A person: where they are, whether they are on the phone, and what they say as the world changes. */
export interface WorldPersonDecl extends SubjectDecl {
  name: string;
  faction?: string;
  /** Place the person is found at; stored as the `at` fact. */
  at?: string;
  /** In the phone's contact list once `known` is true (default true). */
  phone?: boolean;
  known?: boolean;
  says?: readonly WorldLine[];
}

/** Anything owned and located that is not a person: a car, a tower, a ride, a server rack. */
export interface WorldThingDecl extends SubjectDecl {
  owner?: string;
  at?: string;
  /** Counted with placed instances of this kind by `totals`, and a target for actions `on` it. */
  kind?: string;
}

/**
 * Something placed at runtime: a tower, a ride, a server rack, a bed. Each placed one is a subject
 * `<kind>-<n>` carrying the kind's facts, so ripples, totals, conditions and actions read it like
 * any declared thing.
 */
export interface WorldKindDecl extends SubjectDecl {
  /** Groups this kind belongs to (`tower`, `ride`); an action `on` or a total `of` a tag covers every kind carrying it. */
  tags?: readonly string[];
  /** What a refusal says when `when` doesn't hold (default "<label> isn't available yet"). */
  refuse?: string;
  /** Absolute changes paid on placing (negative numbers spend); refused when unaffordable. */
  cost?: WorldChanges;
  /** Seconds to build; the spot is reserved at once and the instance is `ready` when its order finishes. */
  takes?: number;
  /** Queue the build waits in (default `"build"`). */
  queue?: string;
  /** Slot group it must occupy, e.g. `"plot"`. */
  slot?: string;
  /** Grid it is placed on, and its footprint in cells (default 1 x 1). */
  grid?: string;
  size?: readonly [number, number];
  /** Place it stands in when it has no slot or grid. */
  at?: string;
  owner?: string;
  /** Most instances that may exist at once. */
  limit?: number;
  /** Fraction of its cost returned when removed (default 0). */
  refund?: number;
  /** Placing is refused unless these absolute facts hold. */
  when?: WorldConditions;
  /** A code hook run when an instance becomes ready. */
  hook?: string;
}

/** One spot in a slot group, positioned by a marker or a position. */
export interface WorldSlotDecl {
  marker?: string;
  position?: readonly [number, number];
  /** What the spot is called in notes (`{target}`): "the Neon Lounge" rather than the kind's label. */
  label?: string;
}

/** A grid of cells things are placed on with a footprint: a park lot, a ship deck, a base floor. */
export interface WorldGridDecl {
  cols: number;
  rows: number;
  /** World units per cell (default 1). */
  cell?: number;
  /** World position of cell [0, 0]'s corner (default [0, 0]). */
  origin?: readonly [number, number];
}

/**
 * Something the player can do that may be refused: upgrade a tower, fix a ride, train a model, sell.
 * Costs are absolute facts; `effect` lands on the target. With `takes` it waits in a queue.
 */
export interface WorldActionDecl {
  label?: string;
  /** Kind or tag the target must be (a placed instance, or a thing declaring that `kind`); omit for no target. */
  on?: string;
  /** Absolute facts that must hold. */
  when?: WorldConditions;
  /** Facts on the target that must hold, keyed without the subject (`{ level: { atMost: 2 } }`). */
  whenTarget?: WorldConditions | undefined;
  /** Absolute changes paid (negative numbers spend); refused when unaffordable. */
  cost?: WorldChanges;
  /** A target fact that multiplies `cost` and `world` numbers (an upgrade that costs more per level). */
  scaleBy?: string;
  /** Changes on the target, keyed without the subject. */
  effect?: WorldChanges;
  /** Absolute changes applied when it lands. */
  world?: WorldChanges;
  /** Removes the target when it lands (sell, demolish), paying its kind's `refund`. */
  removes?: boolean;
  takes?: number;
  queue?: string;
  /** A ripple fired at the target's place when it lands. */
  emit?: string;
  /** A line for the news log; `{target}` is the target's label. */
  note?: string;
  hook?: string;
  /** What a refusal says when `when` or `whenTarget` doesn't hold ("Already at top level"). */
  refuse?: string;
}

/** A fact computed over subjects of one kind: a park's rating, towers standing, a lab's income. */
export interface WorldTotalDecl {
  /** Kind or tag counted: placed instances and things declaring that `kind`. */
  of: string;
  /** Sum this fact across them; with neither `sum` nor `max` the total counts them. */
  sum?: string;
  max?: string;
  /** Only subjects whose facts pass, keyed without the subject. */
  where?: WorldConditions;
  /** Count instances still being built too (default only ready ones). */
  building?: boolean;
}

/** A per-second stream into a fact: income, upkeep, hunger, a reactor's heat. */
export interface WorldFlowDecl {
  /** The fact that changes. */
  to: string;
  /** Units per second (default 1), multiplied by `from` when given. */
  rate?: number;
  /** A fact (often a total) scaling the rate: `lab.income` per second into `lab.cash`. */
  from?: string;
  when?: WorldConditions;
}

/** A queue timed work waits in, and how many orders run at once. */
export interface WorldQueueDecl {
  lanes?: number;
  capacity?: number;
}

/** A story or side job: a mission the giver offers once its gates hold, and the beat it leaves behind. */
export interface WorldJobDecl {
  title: string;
  mission: MissionDef;
  giver?: string;
  kind?: "story" | "side";
  /** Story order: the lowest available act and declaration order lead `next()`. */
  act?: number;
  requires?: readonly string[];
  when?: WorldConditions;
  /** Absolute `subject.fact` changes applied on completion. */
  beat?: WorldChanges;
  /** Where the job starts when it has no giver, or the giver's place is wrong for it. */
  at?: string;
  /** A job that can be run again after it is done (a side activity). */
  repeatable?: boolean;
  /** One line said when the job is offered. */
  pitch?: string;
  /** A code hook (from `options.hooks`) run when the job is done, for what a beat can't declare. */
  hook?: string;
}

/** How one kind of world event spreads. */
export interface WorldRippleDecl {
  /** Changes on the place the event happened at. */
  place?: WorldChanges;
  /** Changes on the faction that owns that place. */
  owner?: WorldChanges;
  /** Changes on the faction the event names. */
  faction?: WorldChanges;
  /** Changes on every person found at that place. */
  people?: WorldChanges;
  /** Absolute `subject.fact` changes. */
  world?: WorldChanges;
  /** Named amounts the game wires to its own systems (heat, traffic), scaled with the event. */
  out?: Readonly<Record<string, number>>;
  /** A line for the world log and news feed; `{place}` is replaced by the place label. */
  note?: string;
  /** Only spread while these facts hold, so the same event lands differently as the world changes. */
  when?: WorldConditions;
  /** Only spread when the place it lands on holds these facts (`{ owner: "player" }`), read relative to that place. */
  whenPlace?: WorldConditions;
  /** Only spread when the event's target holds these facts, read relative to the target. */
  whenTarget?: WorldConditions;
  /** Changes on the event's `target` (an instance or thing), relative to it. */
  target?: WorldChanges;
  /** A code hook (from `options.hooks`) run after the changes land, for what can't be declared. */
  hook?: string;
}

/** A ripple the world fires on its own clock: paydays, upkeep, shifts, raids, weather. */
export interface WorldScheduleDecl {
  /** Seconds of world time between firings. */
  every: number;
  /** The ripple to fire. */
  ripple: string;
  /** Where it lands, for its `place`/`owner`/`people` changes. */
  place?: string;
  /** Only fire while these facts hold. */
  when?: WorldConditions;
  /**
   * Aim each firing at one built instance (or thing) of this kind or tag, picked deterministically
   * from the world clock; the ripple's `target` changes land on it and it lands at that instance's place.
   */
  on?: string;
  /** With `on`, only instances holding these facts (read relative to the instance) can be picked. */
  whenTarget?: WorldConditions;
  /** Share of firings that happen, 0-1 (default 1), dealt by {@link fairChance} from the world's seed and clock: the odds hold and streaks stay short. */
  chance?: number;
}

/**
 * A rule the world watches: the moment its conditions become true it applies `then`, fires its
 * ripple, logs its note and runs its hook. It fires again only after the conditions have lapsed,
 * or never again with `once`. Turf changing hands, a shop closing at night, a district rioting.
 */
export interface WorldTriggerDecl {
  when: WorldConditions;
  /** Absolute `subject.fact` changes applied when it fires. */
  then?: WorldChanges;
  /** A ripple to fire when it fires. */
  emit?: string;
  /** Where that ripple lands. */
  place?: string;
  /** A line for the world log. */
  note?: string;
  hook?: string;
  /** Fire the first time only. */
  once?: boolean;
}

/** Everything a game declares about its world: factions, places, people, things, jobs and ripples. */
export interface WorldModelDecl {
  factions?: Readonly<Record<string, WorldFactionDecl>>;
  places?: Readonly<Record<string, WorldPlaceDecl>>;
  people?: Readonly<Record<string, WorldPersonDecl>>;
  things?: Readonly<Record<string, WorldThingDecl>>;
  jobs?: Readonly<Record<string, WorldJobDecl>>;
  /** How each event kind spreads; a list holds variants, each spreading when its own conditions hold. */
  ripples?: Readonly<Record<string, WorldRippleDecl | readonly WorldRippleDecl[]>>;
  schedule?: Readonly<Record<string, WorldScheduleDecl>>;
  triggers?: Readonly<Record<string, WorldTriggerDecl>>;
  kinds?: Readonly<Record<string, WorldKindDecl>>;
  slots?: Readonly<Record<string, Readonly<Record<string, WorldSlotDecl>>>>;
  grids?: Readonly<Record<string, WorldGridDecl>>;
  actions?: Readonly<Record<string, WorldActionDecl>>;
  /** Computed facts, keyed absolutely (`park.rating`); conditions, flows and views read them. */
  totals?: Readonly<Record<string, WorldTotalDecl>>;
  flows?: Readonly<Record<string, WorldFlowDecl>>;
  queues?: Readonly<Record<string, WorldQueueDecl>>;
  /** Facts not tied to one subject (`story.act`), keyed absolutely. */
  facts?: WorldFactsDecl;
}

/** A checked declaration. */
export interface WorldModelDef extends WorldModelDecl {
  readonly subjects: ReadonlyMap<string, "faction" | "place" | "person" | "thing">;
}

/** Something that happened, reported by the game. */
export interface WorldEvent {
  kind: string;
  /** Where it happened; resolved to the nearest place within its radius. */
  at?: readonly [number, number, number] | readonly [number, number];
  place?: string;
  by?: string;
  faction?: string;
  /** The instance or thing it happened to, for a ripple's `target` changes and `{target}` in its note. */
  target?: string;
  /** Multiplies every numeric change and output (default 1). */
  scale?: number;
}

/** One line of the world's recent history. */
export interface WorldLogEntry {
  at: number;
  kind: string;
  place: string | null;
  text: string;
}

/** Where a job stands for the player right now. */
export type WorldJobStatus = "locked" | "available" | "active" | "done" | "failed";

/** A placed instance as saved: what it is and where it stands. */
export interface WorldInstance {
  kind: string;
  slot?: string;
  cell?: readonly [number, number];
  ready: boolean;
  /** What it is worth: its price plus every upgrade paid, which a removal's refund is a share of. */
  paid?: WorldChanges;
  /** Placed without paying (a starting layout): cancelling it mid-build returns nothing. */
  free?: boolean;
}

/** An instance that was removed, with what came back. */
export interface WorldRemoved {
  id: string;
  kind: string;
  label: string;
  refund: WorldChanges;
}

/** What a queued order does when it finishes. */
export type WorldOrderSpec =
  | { type: "place"; instance: string; takes: number; paid: WorldChanges }
  | { type: "act"; action: string; target: string | null; scale: number; takes: number; paid: WorldChanges };

/** The saved form of a world model: facts, live mission, news log, placed instances and queued work. */
export interface WorldModelState {
  time: number;
  facts: Record<string, WorldFactValue>;
  activeJob: string | null;
  mission: MissionRuntimeSnapshot | null;
  log: WorldLogEntry[];
  instances?: Record<string, WorldInstance>;
  seq?: number;
  orders?: Record<string, WorkQueueState<WorldOrderSpec, WorldChanges>>;
  /** Each trigger's conditions as last seen (true while they hold, and forever once a `once` trigger fired). */
  triggers?: Record<string, boolean>;
  /** The run's luck: every schedule roll is keyed by it, so a reloaded world rolls as before and another run rolls its own. */
  seed?: string;
}

type IndexedWorldState = Omit<WorldModelState, "facts"> & { readonly factTree: FactTree };

/** A store slot can still contain the flat record from an older world snapshot. */
export type WorldModelStoredState = WorldModelState | IndexedWorldState;

/** Read one saved fact from either store shape, without evaluating live facts or totals. */
export function readStoredWorldFact(state: WorldModelStoredState | undefined, key: string): WorldFactValue | undefined {
  if (state === undefined) return undefined;
  if ("factTree" in state) return getFact(state.factTree, key);
  return Object.hasOwn(state.facts, key) ? state.facts[key] : undefined;
}

/** How to place: `free` skips paying (a starting layout, a reward); a sale still refunds its share of the price. */
export interface WorldPlaceOptions {
  free?: boolean;
  /** Placed already built, skipping `takes`. */
  built?: boolean;
}

/** Where to place an instance. */
export interface WorldPlacement {
  slot?: string;
  cell?: readonly [number, number];
}

/** Why something was refused, with what was short, in words a HUD can show. */
export interface WorldRefusal {
  ok: false;
  reason: "unknown" | "locked" | "cost" | "taken" | "blocked" | "limit" | "target" | "busy";
  message: string;
  /** For `cost`: how much of each fact is missing. */
  short?: Readonly<Record<string, number>>;
}

/** What placing, acting or removing did. */
export type WorldResult = { ok: true; id: string | null; queued: boolean } | WorldRefusal;

/** A placed instance as views read it. */
export interface WorldInstanceView {
  id: string;
  kind: string;
  label: string;
  slot: string | null;
  cell: readonly [number, number] | null;
  ready: boolean;
  position: readonly [number, number] | null;
}

/** Queued work as a progress bar reads it. */
export interface WorldOrderView {
  id: string;
  queue: string;
  label: string;
  target: string | null;
  progress: number;
  remaining: number;
  active: boolean;
}

/** Where a world model keeps its state. Treat published values as immutable and replace the whole stored value on an external update. */
export interface WorldModelStorage {
  read(): WorldModelStoredState | undefined;
  write(next: WorldModelStoredState): void;
}

/** Hooks that connect a world model to a game: markers, storage, rewards and outputs such as heat. */
export interface WorldModelOptions {
  /** Marker positions by id, for places that name a `marker` and for mission objectives. */
  markers?: Readonly<Record<string, ScenePoint3>>;
  storage?: WorldModelStorage;
  /** Pay a job's mission rewards (cash, items) through the game's own wallet. */
  onReward?(rewards: MissionRewards, jobId: string): void;
  /** Called with each named ripple output, e.g. `heat`. */
  onOutput?(name: string, amount: number, event: WorldEvent): void;
  /** Mission actor id for `pursue` objectives that name no pursuer. */
  defaultPursuer?: string;
  logSize?: number;
  /** Code a declaration names with `hook`: the escape hatch for what facts and ripples can't say. */
  hooks?: Readonly<Record<string, (hook: WorldHookCall) => void>>;
  /**
   * Facts the game computes and the world only reads (`clock.hour`, `police.stars`, `player.driving`):
   * conditions, lines, jobs, flows and triggers see them, and they are never saved.
   */
  live?: () => Readonly<Record<string, WorldFactValue>>;
  /** Luck for a new world, saved with it (an existing save keeps its own). Give each run its own so runs differ, and sweep seeds in tests. */
  seed?: string | number;
  /**
   * Report every numeric change to these facts with what caused it, after the change is written.
   * A ledger journals a purse this way, so a price, refund or ripple never moves money without a reason.
   */
  watch?: WorldFactWatch;
}

/** What moved a watched fact: the world call that wrote it, and the action, kind or event it named. */
export interface WorldCause {
  kind: "change" | "spend" | "set" | "event" | "tick" | "advance" | "place" | "remove" | "act" | "cancel" | "job" | "restore";
  /** The action id (`act`), kind id (`place`, `remove`), event kind (`event`) or order id (`cancel`). */
  name: string | null;
  /** The instance or subject it was done to. */
  target: string | null;
}

/** One numeric change to a watched fact. A missing or non-numeric value reads as `0`. */
export interface WorldFactChange {
  key: string;
  from: number;
  to: number;
  cause: WorldCause;
}

/** Facts whose numeric changes are reported, and where to. The listener must not write the world. */
export interface WorldFactWatch {
  facts: readonly string[];
  onChange(change: WorldFactChange): void;
}

/** What {@link WorldModel.advance} did over the skipped time. */
export interface WorldAdvanceResult {
  seconds: number;
  /** How much each numeric fact moved, for a "while you were away" summary. */
  gained: Readonly<Record<string, number>>;
  /** Log lines written while catching up. */
  log: readonly WorldLogEntry[];
}

/** What a code hook is handed: the live world, and the event or job that ran it. */
export interface WorldHookCall {
  world: WorldModel;
  event: WorldEvent | null;
  place: string | null;
  jobId: string | null;
  /** The instance or thing an action landed on, or the instance that just became ready. */
  target: string | null;
}

/** A job as menus, the phone and dialogue show it. */
export interface WorldJobView {
  id: string;
  title: string;
  kind: "story" | "side";
  act: number;
  giver: string | null;
  status: WorldJobStatus;
  pitch: string | null;
  /** Where the job starts. */
  position: readonly [number, number] | null;
}

/** A phone contact: a known person with their current line and the jobs they offer. */
export interface WorldContact {
  id: string;
  name: string;
  faction: string | null;
  line: string | null;
  jobs: readonly WorldJobView[];
}

/** One thing to draw on a map: a place, person, thing, open job or the live objective. */
export interface WorldBlip {
  id: string;
  kind: "place" | "person" | "thing" | "job" | "objective";
  label: string;
  icon: string | null;
  x: number;
  z: number;
}

/** The one thing the player should do next, with where to go. */
export interface WorldNext {
  text: string;
  jobId: string | null;
  target: readonly [number, number] | null;
}

/** A job moved, as `tick` and `startJob` report it. */
export type WorldJobEvent =
  | { kind: "job-started"; jobId: string }
  | { kind: "job-done"; jobId: string; beat: WorldChanges | null }
  | { kind: "job-failed"; jobId: string; reason: string };

/** What changed during one tick: jobs finished or failed and objectives cleared. */
export interface WorldTickResult {
  mission: readonly MissionEvent[];
  jobs: readonly WorldJobEvent[];
  /** Instances whose build finished, for the game to spawn. */
  ready?: readonly WorldInstanceView[];
  /** Instances removed (sold, demolished, cancelled), for the game to despawn. */
  removed?: readonly WorldRemoved[];
  /** Actions that landed, queued or immediate. */
  landed?: readonly { action: string; target: string | null }[];
  /** Triggers that fired. */
  fired?: readonly string[];
}

/** A live world: facts, events that ripple, jobs, and the views every screen reads. */
export interface WorldModel {
  readonly def: WorldModelDef;
  fact(key: string): WorldFactValue | undefined;
  num(key: string): number;
  facts(): Readonly<Record<string, WorldFactValue>>;
  /**
   * The stored state's identity: the same object until a write, a save load or a host write replaces
   * it. A reader that derives something from many facts keys it on this, so it works that out once per
   * change instead of on every read.
   */
  revision(): object;
  /** Apply absolute `subject.fact` changes (numbers add, others set). */
  change(changes: WorldChanges, scale?: number): void;
  /** Apply changes all-or-nothing: refused (false) when any number would drop below its floor (`min`, else 0). */
  spend(changes: WorldChanges): boolean;
  set(key: string, value: WorldFactValue): void;
  /** Set several facts in one write: one copy of the fact table and one revision, where `set` per key copies once each. Keys already holding their value are skipped. */
  setMany(values: Readonly<Record<string, WorldFactValue>>): void;
  test(conditions: WorldConditions | undefined): boolean;
  placeAt(x: number, z: number): string | null;
  position(subject: string): readonly [number, number] | null;
  emit(event: WorldEvent): WorldLogEntry | null;
  tick(dt: number, input?: MissionTickInput): WorldTickResult;
  /**
   * Catch up `seconds` of world time in one step, for time spent away: facts calm, flows pay, queues
   * finish, triggers fire, and each schedule fires at most `maxFires` times (default 1). Missions do
   * not advance. The caller caps how much time it hands over.
   */
  advance(seconds: number, options?: { maxFires?: number }): WorldAdvanceResult;
  jobs(): readonly WorldJobView[];
  job(id: string): WorldJobView | null;
  startJob(id: string): WorldJobEvent | null;
  signal(objectiveId: string): WorldTickResult;
  abandonJob(): void;
  missionView(): MissionView | null;
  says(person: string): readonly string[];
  contacts(): readonly WorldContact[];
  blips(): readonly WorldBlip[];
  next(): WorldNext | null;
  log(): readonly WorldLogEntry[];
  snapshot(): WorldModelState;
  restore(next: WorldModelStoredState): void;
  /** Place an instance of a kind: pays its cost, takes its slot or cells, and builds over `takes`. */
  place(kind: string, at?: WorldPlacement, options?: WorldPlaceOptions): WorldResult;
  canPlace(kind: string, at?: WorldPlacement, options?: WorldPlaceOptions): WorldRefusal | null;
  /** Remove an instance, paying back its kind's `refund` share of its cost. */
  remove(id: string): WorldResult;
  /** Do an action on an optional target: refused, landed now, or queued. */
  act(action: string, target?: string): WorldResult;
  canAct(action: string, target?: string): WorldRefusal | null;
  /** What an action costs right now, scaled for its target. */
  costOf(action: string, target?: string): WorldChanges;
  /** Cancel a queued order and pay back what it reserved. */
  cancel(orderId: string): boolean;
  instances(kind?: string): readonly WorldInstanceView[];
  instance(id: string): WorldInstanceView | null;
  /** The instance standing in a slot. */
  occupant(slot: string): string | null;
  orders(queue?: string): readonly WorldOrderView[];
}

function issue(message: string): never {
  throw new Error(`world model: ${message}`);
}

/**
 * Check a world declaration once: subject ids unique across kinds, owners and factions declared,
 * people at declared places, job givers, requirements and missions valid.
 *
 * @capability world-model one declarative world of people, places, factions, things, jobs and ripples
 */
export function defineWorldModel(decl: WorldModelDecl): WorldModelDef {
  const subjects = new Map<string, "faction" | "place" | "person" | "thing">();
  const add = (kind: "faction" | "place" | "person" | "thing", ids: Iterable<string>) => {
    for (const id of ids) {
      if (id.includes(".")) issue(`subject "${id}" may not contain a dot`);
      if (id === "jobs") issue(`"jobs" is reserved for job status facts`);
      if (subjects.has(id)) issue(`subject "${id}" is declared twice`);
      subjects.set(id, kind);
    }
  };
  add("faction", Object.keys(decl.factions ?? {}));
  add("place", Object.keys(decl.places ?? {}));
  add("person", Object.keys(decl.people ?? {}));
  add("thing", Object.keys(decl.things ?? {}));
  const is = (id: string | undefined, kind: string) => id === undefined || id === "player" || subjects.get(id) === kind;
  for (const [id, place] of Object.entries(decl.places ?? {})) {
    if (!is(place.owner, "faction")) issue(`place "${id}" owner "${place.owner}" is not a faction`);
  }
  for (const [id, person] of Object.entries(decl.people ?? {})) {
    if (!is(person.faction, "faction")) issue(`person "${id}" faction "${person.faction}" is not a faction`);
    if (!is(person.at, "place")) issue(`person "${id}" is at unknown place "${person.at}"`);
  }
  const jobs = decl.jobs ?? {};
  for (const [id, job] of Object.entries(jobs)) {
    if (!is(job.giver, "person")) issue(`job "${id}" giver "${job.giver}" is not a person`);
    if (!is(job.at, "place")) issue(`job "${id}" starts at unknown place "${job.at}"`);
    for (const need of job.requires ?? []) if (jobs[need] === undefined) issue(`job "${id}" requires unknown job "${need}"`);
  }
  for (const [id, timer] of Object.entries(decl.schedule ?? {})) {
    if (!(timer.every > 0)) issue(`schedule "${id}" needs every > 0 seconds`);
    if (decl.ripples?.[timer.ripple] === undefined) issue(`schedule "${id}" fires unknown ripple "${timer.ripple}"`);
    if (!is(timer.place, "place")) issue(`schedule "${id}" lands at unknown place "${timer.place}"`);
  }
  const kinds = decl.kinds ?? {};
  const thingKinds = new Set(Object.values(decl.things ?? {}).map((thing) => thing.kind).filter((kind) => kind !== undefined));
  const kindTags = new Set(Object.values(kinds).flatMap((kind) => kind.tags ?? []));
  const isKind = (id: string) => kinds[id] !== undefined || thingKinds.has(id) || kindTags.has(id);
  const slotIds = new Set<string>();
  for (const [group, slots] of Object.entries(decl.slots ?? {})) {
    for (const id of Object.keys(slots)) {
      if (slotIds.has(id)) issue(`slot "${id}" (in "${group}") is declared twice`);
      slotIds.add(id);
    }
  }
  for (const [id, grid] of Object.entries(decl.grids ?? {})) {
    if (!(grid.cols > 0 && grid.rows > 0)) issue(`grid "${id}" needs cols and rows above 0`);
  }
  for (const [id, kind] of Object.entries(kinds)) {
    if (id.includes(".") || id.includes("-")) issue(`kind "${id}" may not contain a dot or dash`);
    if (subjects.has(id)) issue(`kind "${id}" shares an id with a subject`);
    if (kind.slot !== undefined && decl.slots?.[kind.slot] === undefined) issue(`kind "${id}" needs unknown slot group "${kind.slot}"`);
    if (kind.grid !== undefined && decl.grids?.[kind.grid] === undefined) issue(`kind "${id}" is placed on unknown grid "${kind.grid}"`);
    if (kind.slot !== undefined && kind.grid !== undefined) issue(`kind "${id}" takes a slot or a grid, not both`);
    if (!is(kind.at, "place")) issue(`kind "${id}" stands at unknown place "${kind.at}"`);
    if (!is(kind.owner, "faction")) issue(`kind "${id}" owner "${kind.owner}" is not a faction`);
  }
  for (const [id, action] of Object.entries(decl.actions ?? {})) {
    if (action.on !== undefined && !isKind(action.on)) issue(`action "${id}" acts on unknown kind "${action.on}"`);
    if (action.on === undefined && (action.effect !== undefined || action.whenTarget !== undefined || action.removes === true || action.scaleBy !== undefined)) {
      issue(`action "${id}" changes a target but names no kind with "on"`);
    }
    if (action.emit !== undefined && decl.ripples?.[action.emit] === undefined) issue(`action "${id}" emits unknown ripple "${action.emit}"`);
  }
  for (const [key, total] of Object.entries(decl.totals ?? {})) {
    if (!isKind(total.of)) issue(`total "${key}" counts unknown kind "${total.of}"`);
    if (total.sum !== undefined && total.max !== undefined) issue(`total "${key}" sums or takes a max, not both`);
  }
  for (const [id, flow] of Object.entries(decl.flows ?? {})) {
    if (flow.to.length === 0) issue(`flow "${id}" needs a fact to flow into`);
  }
  for (const [id, timer] of Object.entries(decl.schedule ?? {})) {
    if (timer.on !== undefined && !isKind(timer.on)) issue(`schedule "${id}" aims at unknown kind "${timer.on}"`);
    if (timer.chance !== undefined && !(timer.chance >= 0 && timer.chance <= 1)) issue(`schedule "${id}" chance must be within 0-1`);
  }
  for (const [id, trigger] of Object.entries(decl.triggers ?? {})) {
    if (Object.keys(trigger.when).length === 0) issue(`trigger "${id}" needs conditions in "when"`);
    if (trigger.emit !== undefined && decl.ripples?.[trigger.emit] === undefined) issue(`trigger "${id}" emits unknown ripple "${trigger.emit}"`);
    if (!is(trigger.place, "place")) issue(`trigger "${id}" lands at unknown place "${trigger.place}"`);
  }
  const missions = Object.values(jobs).map((job) => job.mission);
  const errors = validateMissionCatalog(missions).filter((entry) => entry.severity === "error");
  if (errors.length > 0) issue(errors.map((entry) => entry.message).join("; "));
  return { ...decl, subjects };
}

function addChanges(a: WorldChanges, b: WorldChanges): WorldChanges {
  const out: Record<string, WorldFactValue> = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const before = out[key];
    out[key] = typeof value === "number" && typeof before === "number" ? before + value : value;
  }
  return out;
}

function specOf(value: WorldFactValue | WorldFactSpec): WorldFactSpec {
  return typeof value === "object" ? value : { value };
}

function initialFacts(def: WorldModelDef): { facts: Record<string, WorldFactValue>; specs: Map<string, WorldFactSpec> } {
  const facts: Record<string, WorldFactValue> = Object.create(null);
  const specs = new Map<string, WorldFactSpec>();
  const put = (key: string, raw: WorldFactValue | WorldFactSpec) => {
    const spec = specOf(raw);
    facts[key] = spec.value;
    if (spec.decay !== undefined || spec.min !== undefined || spec.max !== undefined) specs.set(key, spec);
  };
  const subject = (id: string, decl: SubjectDecl) => {
    for (const [fact, raw] of Object.entries(decl.facts ?? {})) put(`${id}.${fact}`, raw);
  };
  for (const [id, decl] of Object.entries(def.factions ?? {})) subject(id, decl);
  for (const [id, decl] of Object.entries(def.places ?? {})) {
    subject(id, decl);
    if (decl.owner !== undefined) facts[`${id}.owner`] = decl.owner;
  }
  for (const [id, decl] of Object.entries(def.people ?? {})) {
    subject(id, decl);
    if (decl.at !== undefined) facts[`${id}.at`] = decl.at;
    facts[`${id}.known`] = decl.known ?? true;
  }
  for (const [id, decl] of Object.entries(def.things ?? {})) {
    subject(id, decl);
    if (decl.owner !== undefined) facts[`${id}.owner`] = decl.owner;
    if (decl.at !== undefined) facts[`${id}.at`] = decl.at;
  }
  for (const [key, raw] of Object.entries(def.facts ?? {})) put(key, raw);
  return { facts, specs };
}

function passes(value: WorldFactValue | undefined, condition: WorldCondition): boolean {
  if (typeof condition !== "object") return value === condition;
  let ok = true;
  if (condition.is !== undefined) ok = value === condition.is;
  if (ok && condition.atLeast !== undefined) ok = typeof value === "number" && value >= condition.atLeast;
  if (ok && condition.atMost !== undefined) ok = typeof value === "number" && value <= condition.atMost;
  return condition.not === true ? !ok : ok;
}

function indexState(state: WorldModelState): IndexedWorldState {
  const { facts, ...rest } = state;
  return { ...rest, factTree: indexFacts(facts) };
}

const DECAY_STEP = 0.25;

/**
 * Run a declared world: facts that ripple and calm, jobs on the shared mission machine, and every
 * view a HUD, phone, map, dialogue or resident needs, all over one serializable state.
 *
 * @capability world-model one declarative world of people, places, factions, things, jobs and ripples
 */
export function createWorldModel(def: WorldModelDef, options: WorldModelOptions = {}): WorldModel {
  const { facts: startFacts, specs } = initialFacts(def);
  const markers = options.markers ?? {};
  const logSize = options.logSize ?? 24;
  const jobs = def.jobs ?? {};
  const jobIds = Object.keys(jobs);
  const missionToJob = new Map(jobIds.map((id) => [jobs[id]!.mission.id, id]));
  const initial: IndexedWorldState = {
    time: 0,
    factTree: indexFacts(startFacts),
    activeJob: null,
    mission: null,
    log: [],
    ...(options.seed !== undefined ? { seed: String(options.seed) } : {}),
  };
  let local: WorldModelStoredState = initial;
  const storage: WorldModelStorage = options.storage ?? { read: () => local, write: (next) => { local = next; } };
  const runtime: MissionRuntime = createMissionRuntime({
    missions: jobIds.map((id) => jobs[id]!.mission),
    markers,
    ...(options.defaultPursuer !== undefined ? { defaultPursuer: options.defaultPursuer } : {}),
  });
  let restoredFrom: MissionRuntimeSnapshot | null | undefined;
  const pendingHooks: { name: string; call: WorldHookCall }[] = [];
  const runHooks = () => {
    while (pendingHooks.length > 0) {
      const { name, call } = pendingHooks.shift()!;
      const hook = options.hooks?.[name];
      if (hook === undefined) throw new Error(`world model: no hook named "${name}" in options.hooks`);
      hook(call);
    }
  };
  let decayClock = 0;
  const kinds = def.kinds ?? {};
  const kindSpecs = new Map<string, Map<string, WorldFactSpec>>();
  for (const [id, kind] of Object.entries(kinds)) {
    const own = new Map<string, WorldFactSpec>();
    for (const [fact, raw] of Object.entries(kind.facts ?? {})) {
      const spec = specOf(raw);
      if (spec.decay !== undefined || spec.min !== undefined || spec.max !== undefined) own.set(fact, spec);
    }
    kindSpecs.set(id, own);
  }
  // Instances of the state last read or written; fact clamps on instance facts read their kind's spec.
  let liveInstances: Readonly<Record<string, WorldInstance>> = {};
  const specFor = (key: string): WorldFactSpec | undefined => {
    const direct = specs.get(key);
    if (direct !== undefined) return direct;
    const dot = key.indexOf(".");
    if (dot < 0) return undefined;
    const instance = liveInstances[key.slice(0, dot)];
    return instance === undefined ? undefined : kindSpecs.get(instance.kind)?.get(key.slice(dot + 1));
  };
  // Instants placed or removed and actions landed since the last tick, reported on the next one.
  let pendingReady: string[] = [];
  let pendingRemoved: WorldRemoved[] = [];
  let pendingLanded: { action: string; target: string | null }[] = [];

  let legacySource: WorldModelState | undefined;
  let legacyIndexed: IndexedWorldState | undefined;
  const readState = (): IndexedWorldState => {
    const saved = storage.read();
    if (saved === undefined || "factTree" in saved) {
      legacySource = undefined;
      legacyIndexed = undefined;
      return saved ?? initial;
    }
    if (saved !== legacySource) {
      legacyIndexed = indexState(saved);
      legacySource = saved;
    }
    return legacyIndexed!;
  };
  const state = (): IndexedWorldState => {
    const current = readState();
    liveInstances = current.instances ?? {};
    // A save load or a replicated host write swaps the stored mission under the runtime; follow it.
    if (current.mission !== restoredFrom) {
      restoredFrom = current.mission;
      if (current.mission === null) runtime.abandon();
      else runtime.restore(current.mission);
    }
    return current;
  };
  // The world call writing right now, as a watcher sees it; the outermost call names the cause.
  let cause: WorldCause | null = null;
  const caused = <T>(kind: WorldCause["kind"], name: string | null, target: string | null, run: () => T): T => {
    if (options.watch === undefined || cause !== null) return run();
    cause = { kind, name, target };
    try {
      return run();
    } finally {
      cause = null;
    }
  };
  const write = (next: IndexedWorldState, touched?: readonly string[]) => {
    const watch = options.watch;
    const previous = readState();
    if (touched !== undefined && totalsFrom === previous && previous.instances === next.instances && !touched.some(readByTotals)) totalsFrom = next;
    restoredFrom = next.mission;
    liveInstances = next.instances ?? {};
    try {
      storage.write(next);
    } catch (error) {
      totalsFrom = null;
      restoredFrom = undefined;
      liveInstances = previous.instances ?? {};
      throw error;
    }
    if (watch === undefined) return;
    for (const key of watch.facts) {
      const from = numberOf(getFact(previous.factTree, key));
      const to = numberOf(getFact(next.factTree, key));
      if (from !== to) watch.onChange({ key, from, to, cause: cause ?? { kind: "change", name: null, target: null } });
    }
  };

  const placePosition = (id: string): readonly [number, number] | null => {
    const place = def.places?.[id];
    if (place === undefined) return null;
    if (place.position !== undefined) return place.position;
    const marker = place.marker === undefined ? undefined : markers[place.marker];
    return marker === undefined ? null : [marker.x, marker.z];
  };
  const position = (subject: string): readonly [number, number] | null => {
    const kind = def.subjects.get(subject);
    if (kind === "place") return placePosition(subject);
    if (kind === "person" || kind === "thing") {
      const at = getFact(state().factTree, `${subject}.at`);
      return typeof at === "string" ? placePosition(at) : null;
    }
    return null;
  };

  const applyInto = (facts: FactTree, key: string, value: WorldFactValue, scale: number): FactTree => {
    let next: WorldFactValue = value;
    if (typeof value === "number") {
      const before = getFact(facts, key);
      next = (typeof before === "number" ? before : 0) + value * scale;
      const spec = specFor(key);
      if (spec?.min !== undefined) next = Math.max(spec.min, next);
      if (spec?.max !== undefined) next = Math.min(spec.max, next);
    }
    return setFact(facts, key, next);
  };
  const changeAll = (facts: FactTree, prefix: string, changes: WorldChanges | undefined, scale: number): FactTree => {
    if (changes === undefined) return facts;
    for (const [fact, value] of Object.entries(changes)) facts = applyInto(facts, prefix === "" ? fact : `${prefix}.${fact}`, value, scale);
    return facts;
  };

  /** A kind id matches itself and every tag it carries. */
  const matchesKind = (kindId: string | null, want: string): boolean =>
    kindId !== null && (kindId === want || (kinds[kindId]?.tags ?? []).includes(want));
  const kindOf = (id: string, current: IndexedWorldState): string | null =>
    current.instances?.[id]?.kind ?? def.things?.[id]?.kind ?? null;
  // Members are read on every total and timer, so they are indexed: things once (the declaration
  // never changes), placed instances once per instance table (every write that places, removes or
  // readies one makes a new table).
  const thingMembers = new Map<string, readonly string[]>();
  let membersFrom: WorldModelState["instances"] | null = null;
  const instanceMembers = new Map<string, readonly string[]>();
  const membersOf = (kind: string, current: IndexedWorldState, building: boolean): readonly string[] => {
    let things = thingMembers.get(kind);
    if (things === undefined) {
      things = Object.entries(def.things ?? {}).filter(([, thing]) => thing.kind !== undefined && matchesKind(thing.kind, kind)).map(([id]) => id);
      thingMembers.set(kind, things);
    }
    if (membersFrom !== current.instances) {
      membersFrom = current.instances;
      instanceMembers.clear();
    }
    const key = building ? `${kind}\u0000building` : kind;
    let members = instanceMembers.get(key);
    if (members === undefined) {
      const placed = Object.entries(current.instances ?? {}).filter(([, instance]) => matchesKind(instance.kind, kind) && (building || instance.ready)).map(([id]) => id);
      members = placed.length === 0 ? things : [...things, ...placed];
      instanceMembers.set(key, members);
    }
    return members;
  };
  const testOn = (conditions: WorldConditions | undefined, subject: string, read: (key: string) => WorldFactValue | undefined): boolean => {
    if (conditions === undefined) return true;
    for (const [key, condition] of Object.entries(conditions)) if (!passes(read(`${subject}.${key}`), condition)) return false;
    return true;
  };
  const numberOf = (value: WorldFactValue | undefined): number => (typeof value === "number" ? value : 0);
  // The per-member fact names any total sums, maxes or filters on, as key endings.
  const totalFields = [...new Set(Object.values(def.totals ?? {}).flatMap((total) => [
    ...(total.sum === undefined ? [] : [total.sum]),
    ...(total.max === undefined ? [] : [total.max]),
    ...Object.keys(total.where ?? {}),
  ]))].map((field) => `.${field}`);
  const readByTotals = (key: string): boolean => totalFields.some((field) => key.endsWith(field));
  // A total is worked out when it is read, at most once per state, so every read of one state sees
  // the same number and a read of any other fact never pays for the totals. A write that names the
  // facts it touched carries the totals over when none of them is one a total reads (see `write`),
  // so a park writing its mood and rating every tick does not recount every total each tick.
  let totalsFrom: IndexedWorldState | null = null;
  const totalValues = new Map<string, number>();
  const totalOf = (key: string, total: WorldTotalDecl, current: IndexedWorldState): number => {
    if (totalsFrom !== current) {
      totalsFrom = current;
      totalValues.clear();
    }
    const cached = totalValues.get(key);
    if (cached !== undefined) return cached;
    let value = 0;
    const read = (key: string) => getFact(current.factTree, key);
    for (const id of membersOf(total.of, current, total.building === true)) {
      if (!testOn(total.where, id, read)) continue;
      if (total.sum !== undefined) value += numberOf(read(`${id}.${total.sum}`));
      else if (total.max !== undefined) value = Math.max(value, numberOf(read(`${id}.${total.max}`)));
      else value += 1;
    }
    totalValues.set(key, value);
    return value;
  };
  /** One fact as every reader sees it: a live fact, else a total, else the saved fact. No table is copied. */
  const factOf = (key: string, current: IndexedWorldState, live: Readonly<Record<string, WorldFactValue>> | undefined): WorldFactValue | undefined => {
    if (live !== undefined && Object.hasOwn(live, key)) return live[key];
    const total = def.totals !== undefined && Object.hasOwn(def.totals, key) ? def.totals[key] : undefined;
    return total === undefined ? getFact(current.factTree, key) : totalOf(key, total, current);
  };
  /** The whole fact table with totals and live facts in: one copy, for the few readers that hand it on. */
  const allFacts = (current: IndexedWorldState): Readonly<Record<string, WorldFactValue>> => {
    const live = options.live?.();
    const merged = flatFacts(current.factTree);
    for (const [key, total] of Object.entries(def.totals ?? {})) merged[key] = totalOf(key, total, current);
    if (live !== undefined) for (const key of Object.keys(live)) merged[key] = live[key]!;
    return merged;
  };

  const test = (conditions: WorldConditions | undefined, current = state()): boolean => {
    if (conditions === undefined) return true;
    const live = options.live?.();
    for (const [key, condition] of Object.entries(conditions)) if (!passes(factOf(key, current, live), condition)) return false;
    return true;
  };

  const factWord = (key: string): string => specFor(key)?.label ?? key.slice(key.lastIndexOf(".") + 1).replace(/_/g, " ");
  /** What is missing to pay `cost` × `scale`: each spend must keep its fact at or above its floor. */
  const shortfall = (cost: WorldChanges | undefined, scale: number, current: IndexedWorldState): Record<string, number> | null => {
    if (cost === undefined) return null;
    const live = options.live?.();
    let short: Record<string, number> | null = null;
    for (const [key, value] of Object.entries(cost)) {
      if (typeof value !== "number" || value >= 0) continue;
      const after = numberOf(factOf(key, current, live)) + value * scale;
      const floor = specFor(key)?.min ?? 0;
      if (after < floor) (short ??= {})[key] = Math.ceil(floor - after);
    }
    return short;
  };
  const refuse = (reason: WorldRefusal["reason"], message: string, short?: Record<string, number>): WorldRefusal =>
    short === undefined ? { ok: false, reason, message } : { ok: false, reason, message, short };
  const costRefusal = (cost: WorldChanges | undefined, scale: number, current: IndexedWorldState, what: string): WorldRefusal | null => {
    const short = shortfall(cost, scale, current);
    if (short === null) return null;
    const words = Object.entries(short).map(([key, amount]) => `${amount} more ${factWord(key)}`);
    return refuse("cost", `${what} needs ${words.join(" and ")}`, short);
  };
  const scaled = (changes: WorldChanges | undefined, scale: number): WorldChanges => {
    const out: Record<string, WorldFactValue> = {};
    for (const [key, value] of Object.entries(changes ?? {})) out[key] = typeof value === "number" ? value * scale : value;
    return out;
  };
  /** The gains that pay back the spends in `paid`, times `share`. */
  const payback = (paid: WorldChanges, share: number): WorldChanges => {
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(paid)) if (typeof value === "number" && value < 0) out[key] = Math.round(-value * share);
    return out;
  };

  const slotPosition = (slot: string): readonly [number, number] | null => {
    for (const slots of Object.values(def.slots ?? {})) {
      const decl = slots[slot];
      if (decl === undefined) continue;
      if (decl.position !== undefined) return decl.position;
      const marker = decl.marker === undefined ? undefined : markers[decl.marker];
      return marker === undefined ? null : [marker.x, marker.z];
    }
    return null;
  };
  const slotGroup = (slot: string): string | null => {
    for (const [group, slots] of Object.entries(def.slots ?? {})) if (slots[slot] !== undefined) return group;
    return null;
  };
  const footprint = (kind: string): readonly [number, number] => kinds[kind]?.size ?? [1, 1];
  const cellsOverlap = (a: readonly [number, number], aSize: readonly [number, number], b: readonly [number, number], bSize: readonly [number, number]) =>
    a[0] < b[0] + bSize[0] && b[0] < a[0] + aSize[0] && a[1] < b[1] + bSize[1] && b[1] < a[1] + aSize[1];
  const instancePosition = (id: string, instance: WorldInstance, current: IndexedWorldState): readonly [number, number] | null => {
    if (instance.slot !== undefined) return slotPosition(instance.slot);
    const kind = kinds[instance.kind];
    if (instance.cell !== undefined && kind?.grid !== undefined) {
      const grid = def.grids![kind.grid]!;
      const cell = grid.cell ?? 1;
      const [w, h] = footprint(instance.kind);
      const origin = grid.origin ?? [0, 0];
      return [origin[0] + (instance.cell[0] + w / 2) * cell, origin[1] + (instance.cell[1] + h / 2) * cell];
    }
    const at = getFact(current.factTree, `${id}.at`);
    return typeof at === "string" ? placePosition(at) : null;
  };
  const instanceView = (id: string, current: IndexedWorldState): WorldInstanceView | null => {
    const instance = current.instances?.[id];
    if (instance === undefined) return null;
    return {
      id,
      kind: instance.kind,
      label: kinds[instance.kind]?.label ?? instance.kind,
      slot: instance.slot ?? null,
      cell: instance.cell ?? null,
      ready: instance.ready,
      position: instancePosition(id, instance, current),
    };
  };

  const queueConfig = (name: string): WorkQueueConfig<WorldOrderSpec, WorldChanges, WorldOrderSpec> => ({
    duration: (spec) => spec.takes,
    concurrency: def.queues?.[name]?.lanes ?? 1,
    ...(def.queues?.[name]?.capacity !== undefined ? { capacity: def.queues[name]!.capacity! } : {}),
    reserve: (spec) => spec.paid,
    output: (job) => job.spec,
  });

  const placeRefusal = (kindId: string, at: WorldPlacement, current: IndexedWorldState, options: WorldPlaceOptions = {}): WorldRefusal | null => {
    const kind = kinds[kindId];
    if (kind === undefined) return refuse("unknown", `Nothing called "${kindId}" can be placed`);
    const what = kind.label ?? kindId;
    if (!test(kind.when, current)) return refuse("locked", kind.refuse ?? `${what} isn't available yet`);
    const placed = Object.entries(current.instances ?? {}).filter(([, instance]) => instance.kind === kindId);
    if (kind.limit !== undefined && placed.length >= kind.limit) return refuse("limit", `Only ${kind.limit} ${what} allowed`);
    if (kind.slot !== undefined) {
      if (at.slot === undefined || slotGroup(at.slot) !== kind.slot) return refuse("blocked", `${what} goes on a ${kind.slot}`);
      if (Object.values(current.instances ?? {}).some((instance) => instance.slot === at.slot)) return refuse("taken", "That spot is taken");
    }
    if (kind.grid !== undefined) {
      const grid = def.grids![kind.grid]!;
      const size = footprint(kindId);
      const cell = at.cell;
      if (cell === undefined || cell[0] < 0 || cell[1] < 0 || cell[0] + size[0] > grid.cols || cell[1] + size[1] > grid.rows) {
        return refuse("blocked", `${what} doesn't fit there`);
      }
      for (const other of Object.values(current.instances ?? {})) {
        if (other.cell === undefined || kinds[other.kind]?.grid !== kind.grid) continue;
        if (cellsOverlap(cell, size, other.cell, footprint(other.kind))) return refuse("taken", "Something is already built there");
      }
    }
    return options.free === true ? null : costRefusal(kind.cost, 1, current, what);
  };

  const actionScale = (action: WorldActionDecl, target: string | null, current: IndexedWorldState): number =>
    action.scaleBy === undefined || target === null ? 1 : numberOf(getFact(current.factTree, `${target}.${action.scaleBy}`));
  const actRefusal = (actionId: string, target: string | null, current: IndexedWorldState): WorldRefusal | null => {
    const action = def.actions?.[actionId];
    if (action === undefined) return refuse("unknown", `No action called "${actionId}"`);
    const what = action.label ?? actionId;
    if (action.on !== undefined) {
      if (target === null || !matchesKind(kindOf(target, current), action.on)) return refuse("target", `${what} needs a ${action.on}`);
      if (current.instances?.[target]?.ready === false) return refuse("busy", `${what}: still being built`);
    }
    if (!test(action.when, current)) return refuse("locked", action.refuse ?? `${what} isn't available yet`);
    if (target !== null && action.whenTarget !== undefined) {
      const live = options.live?.();
      if (!testOn(action.whenTarget, target, (key) => factOf(key, current, live))) return refuse("locked", action.refuse ?? `${what} can't be done to that`);
    }
    if (target !== null && action.takes !== undefined && action.takes > 0) {
      const queued = Object.values(current.orders ?? {}).some((queue) =>
        queue.jobs.some((job) => job.spec.type === "act" && job.spec.action === actionId && job.spec.target === target));
      if (queued) return refuse("busy", `${what} is already under way`);
    }
    return costRefusal(action.cost, actionScale(action, target, current), current, what);
  };

  /** Drop an instance and its facts from `next`, paying back `share` of what it cost. */
  const dropInstance = (next: IndexedWorldState, id: string, share: number): IndexedWorldState => {
    const instance = next.instances?.[id];
    if (instance === undefined) return next;
    const prefix = `${id}.`;
    let factTree = next.factTree;
    visitFacts(next.factTree, (key) => {
      if (key.startsWith(prefix)) factTree = setFact(factTree, key, undefined);
    });
    const refund = payback(instance.paid ?? kinds[instance.kind]?.cost ?? {}, share);
    factTree = changeAll(factTree, "", refund, 1);
    const instances = { ...next.instances };
    delete instances[id];
    pendingRemoved.push({ id, kind: instance.kind, label: kinds[instance.kind]?.label ?? instance.kind, refund });
    return { ...next, factTree, instances };
  };

  /** Apply what an action does to `next`; returns the new state and the ripple to fire after writing. */
  const landAction = (next: IndexedWorldState, actionId: string, target: string | null, scale: number): { next: IndexedWorldState; ripple: WorldEvent | null } => {
    const action = def.actions![actionId]!;
    const affected = target === null ? next.factTree : changeAll(next.factTree, target, action.effect, 1);
    let out: IndexedWorldState = { ...next, factTree: changeAll(affected, "", action.world, scale) };
    const where = target === null ? null : (() => {
      const instance = out.instances?.[target];
      const at = instance === undefined ? position(target) : instancePosition(target, instance, out);
      return at === null ? null : placeAt(at[0], at[1]);
    })();
    if (action.note !== undefined) {
      const text = action.note.replace("{target}", target === null ? "" : (out.instances?.[target] !== undefined ? kinds[out.instances[target]!.kind]?.label ?? target : label(target)));
      out = { ...out, log: pushLog(out, { at: out.time, kind: actionId, place: where, text }) };
    }
    if (action.removes === true && target !== null) out = dropInstance(out, target, kinds[kindOf(target, out) ?? ""]?.refund ?? 0);
    pendingLanded.push({ action: actionId, target });
    if (action.hook !== undefined) pendingHooks.push({ name: action.hook, call: { world: model, event: null, place: where, jobId: null, target } });
    return {
      next: out,
      ripple: action.emit === undefined ? null : { kind: action.emit, ...(where !== null ? { place: where } : {}), ...(target !== null ? { target } : {}) },
    };
  };

  /** Count what an action cost toward its target's refund. */
  const addPaid = (current: IndexedWorldState, target: string | null, paid: WorldChanges): IndexedWorldState => {
    const owned = target === null ? undefined : current.instances?.[target];
    if (owned === undefined || target === null || Object.keys(paid).length === 0) return current;
    return { ...current, instances: { ...current.instances, [target]: { ...owned, paid: addChanges(owned.paid ?? {}, paid) } } };
  };

  /** Advance every queue by `dt`, landing what finished. */
  const tickOrders = (next: IndexedWorldState, dt: number): { next: IndexedWorldState; ripples: WorldEvent[] } => {
    const ripples: WorldEvent[] = [];
    if (next.orders === undefined) return { next, ripples };
    let out = next;
    const orders = { ...next.orders };
    let moved = false;
    for (const [name, queue] of Object.entries(next.orders)) {
      if (queue.jobs.length === 0) continue;
      const result = tickQueue(queue, queueConfig(name), dt);
      orders[name] = result.state;
      moved = true;
      for (const event of result.events) {
        if (event.type !== "completed") continue;
        const spec = event.output;
        if (spec.type === "place") {
          const instance = out.instances?.[spec.instance];
          if (instance === undefined) continue;
          out = { ...out, instances: { ...out.instances, [spec.instance]: { ...instance, ready: true } } };
          pendingReady.push(spec.instance);
          const hook = kinds[instance.kind]?.hook;
          if (hook !== undefined) pendingHooks.push({ name: hook, call: { world: model, event: null, place: null, jobId: null, target: spec.instance } });
        } else {
          if (spec.target !== null && out.instances?.[spec.target] === undefined && def.things?.[spec.target] === undefined) continue;
          const landed = landAction(addPaid(out, spec.target, spec.paid), spec.action, spec.target, spec.scale);
          out = landed.next;
          if (landed.ripple !== null) ripples.push(landed.ripple);
        }
      }
    }
    return { next: moved ? { ...out, orders } : out, ripples };
  };

  const placeAt = (x: number, z: number): string | null => {
    let best: string | null = null;
    let bestDistance = Infinity;
    for (const [id, place] of Object.entries(def.places ?? {})) {
      const at = placePosition(id);
      if (at === null) continue;
      const distance = Math.hypot(at[0] - x, at[1] - z);
      if (distance <= (place.radius ?? 30) && distance < bestDistance) {
        best = id;
        bestDistance = distance;
      }
    }
    return best;
  };

  const label = (id: string): string => {
    const kind = def.subjects.get(id);
    if (kind === "place") return def.places?.[id]?.label ?? id;
    if (kind === "person") return def.people?.[id]?.name ?? id;
    if (kind === "faction") return def.factions?.[id]?.label ?? id;
    return def.things?.[id]?.label ?? id;
  };

  /** An instance by its slot's name, else its kind's label; a thing or subject by its label. */
  const targetLabel = (id: string, current: IndexedWorldState): string => {
    const instance = current.instances?.[id];
    if (instance === undefined) return label(id);
    if (instance.slot !== undefined) {
      const group = slotGroup(instance.slot);
      const slotLabel = group === null ? undefined : def.slots?.[group]?.[instance.slot]?.label;
      if (slotLabel !== undefined) return slotLabel;
    }
    return kinds[instance.kind]?.label ?? instance.kind;
  };
  /** The place an instance or thing stands in. */
  const targetPlace = (id: string | null, current: IndexedWorldState): string | null => {
    if (id === null) return null;
    const instance = current.instances?.[id];
    const at = instance === undefined ? position(id) : instancePosition(id, instance, current);
    return at === null ? null : placeAt(at[0], at[1]);
  };

  const pushLog = (current: IndexedWorldState, entry: WorldLogEntry): WorldLogEntry[] => {
    const log = [...current.log, entry];
    return log.length > logSize ? log.slice(log.length - logSize) : log;
  };

  const jobStatus = (id: string, current = state()): WorldJobStatus => {
    const job = jobs[id]!;
    if (current.activeJob === id) return "active";
    const recorded = getFact(current.factTree, `jobs.${id}`);
    if (recorded === "done" && job.repeatable !== true) return "done";
    const open = (job.requires ?? []).every((need) => getFact(current.factTree, `jobs.${need}`) === "done") && test(job.when, current);
    if (!open) return "locked";
    return recorded === "failed" ? "failed" : "available";
  };
  const jobPosition = (job: WorldJobDecl): readonly [number, number] | null => {
    if (job.at !== undefined) return placePosition(job.at);
    return job.giver === undefined ? null : position(job.giver);
  };
  const jobView = (id: string, current = state()): WorldJobView => {
    const job = jobs[id]!;
    return {
      id,
      title: job.title,
      kind: job.kind ?? "story",
      act: job.act ?? 0,
      giver: job.giver ?? null,
      status: jobStatus(id, current),
      pitch: job.pitch ?? null,
      position: jobPosition(job),
    };
  };

  const settleMission = (events: readonly MissionEvent[], current: IndexedWorldState): { next: IndexedWorldState; jobs: WorldJobEvent[] } => {
    const out: WorldJobEvent[] = [];
    let next = current;
    for (const event of events) {
      const jobId = missionToJob.get(event.missionId);
      if (jobId === undefined) continue;
      if (event.kind === "reward") options.onReward?.(event.rewards, jobId);
      if (event.kind === "completed") {
        const job = jobs[jobId]!;
        const factTree = changeAll(setFact(next.factTree, `jobs.${jobId}`, "done"), "", job.beat, 1);
        next = { ...next, factTree, activeJob: null, log: pushLog(next, { at: next.time, kind: "job-done", place: job.at ?? null, text: job.title }) };
        out.push({ kind: "job-done", jobId, beat: job.beat ?? null });
        if (job.hook !== undefined) pendingHooks.push({ name: job.hook, call: { world: model, event: null, place: job.at ?? null, jobId, target: null } });
      } else if (event.kind === "failed") {
        next = { ...next, factTree: setFact(next.factTree, `jobs.${jobId}`, "failed"), activeJob: null };
        out.push({ kind: "job-failed", jobId, reason: event.reason });
      }
    }
    if (next !== current || events.length > 0) next = { ...next, mission: runtime.snapshot() };
    return { next, jobs: out };
  };

  const decay = (dt: number, current: IndexedWorldState): FactTree => {
    let facts = current.factTree;
    const settle = (key: string, spec: WorldFactSpec) => {
      if (spec.decay === undefined || spec.decay <= 0) return;
      const value = getFact(facts, key);
      if (typeof value !== "number") return;
      const rest = spec.rest ?? (typeof spec.value === "number" ? spec.value : 0);
      if (value === rest) return;
      const step = spec.decay * dt;
      facts = setFact(facts, key, value > rest ? Math.max(rest, value - step) : Math.min(rest, value + step));
    };
    for (const [key, spec] of specs) settle(key, spec);
    for (const [id, instance] of Object.entries(current.instances ?? {})) {
      for (const [fact, spec] of kindSpecs.get(instance.kind) ?? []) settle(`${id}.${fact}`, spec);
    }
    // Flows read totals from the state the step started from, so income follows what stood then.
    if (def.flows !== undefined) {
      const live = options.live?.();
      for (const flow of Object.values(def.flows)) {
        if (!test(flow.when, current)) continue;
        const amount = (flow.rate ?? 1) * (flow.from === undefined ? 1 : numberOf(factOf(flow.from, current, live))) * dt;
        if (amount === 0) continue;
        facts = applyInto(facts, flow.to, amount, 1);
      }
    }
    return facts;
  };

  /** A stable 0-1 roll for one key, so a replayed or reloaded world rolls the same. */
  const roll = hashUnit;
  const fireSchedule = (id: string, timer: WorldScheduleDecl, index: number) => {
    const current = state();
    if (!test(timer.when, current)) return;
    const key = current.seed === undefined ? id : `${current.seed}:${id}`;
    if (timer.chance !== undefined && !fairChance(key, index, timer.chance)) return;
    let target: string | null = null;
    if (timer.on !== undefined) {
      const live = options.live?.();
      const read = (key: string) => factOf(key, current, live);
      const candidates = membersOf(timer.on, current, false).filter((member) => testOn(timer.whenTarget, member, read)).sort();
      if (candidates.length === 0) return;
      target = candidates[Math.floor(roll(`${key}:${index}`) * candidates.length)]!;
    }
    model.emit({ kind: timer.ripple, ...(timer.place !== undefined ? { place: timer.place } : {}), ...(target !== null ? { target } : {}) });
  };
  const runTriggers = (): string[] => {
    const fired: string[] = [];
    for (const [id, trigger] of Object.entries(def.triggers ?? {})) {
      const current = state();
      const was = current.triggers?.[id] === true;
      if (was && trigger.once === true) continue;
      const now = test(trigger.when, current);
      if (now === was) continue;
      let factTree = current.factTree;
      let log = current.log;
      if (now) {
        factTree = changeAll(factTree, "", trigger.then, 1);
        if (trigger.note !== undefined) {
          const text = trigger.note.replace("{place}", trigger.place === undefined ? "the city" : label(trigger.place));
          log = pushLog(current, { at: current.time, kind: id, place: trigger.place ?? null, text });
        }
      }
      write({ ...current, factTree, log, triggers: { ...(current.triggers ?? {}), [id]: now } });
      if (!now) continue;
      fired.push(id);
      if (trigger.emit !== undefined) model.emit({ kind: trigger.emit, ...(trigger.place !== undefined ? { place: trigger.place } : {}) });
      if (trigger.hook !== undefined) {
        pendingHooks.push({ name: trigger.hook, call: { world: model, event: null, place: trigger.place ?? null, jobId: null, target: null } });
      }
    }
    runHooks();
    return fired;
  };

  const view = (): WorldModel => model;
  const model: WorldModel = {
    def,
    fact: (key) => factOf(key, state(), options.live?.()),
    num: (key) => numberOf(factOf(key, state(), options.live?.())),
    facts: () => allFacts(state()),
    revision: () => state(),
    change(changes, scale = 1) {
      const current = state();
      write({ ...current, factTree: changeAll(current.factTree, "", changes, scale) }, Object.keys(changes));
    },
    spend(changes) {
      const current = state();
      if (shortfall(changes, 1, current) !== null) return false;
      write({ ...current, factTree: changeAll(current.factTree, "", changes, 1) }, Object.keys(changes));
      return true;
    },
    set(key, value) {
      const current = state();
      const factTree = setFact(current.factTree, key, value);
      if (factTree !== current.factTree) write({ ...current, factTree }, [key]);
    },
    setMany(values) {
      const current = state();
      let factTree = current.factTree;
      const touched: string[] = [];
      for (const key of Object.keys(values)) {
        const next = setFact(factTree, key, values[key]!);
        if (next !== factTree) touched.push(key);
        factTree = next;
      }
      if (touched.length > 0) write({ ...current, factTree }, touched);
    },
    test: (conditions) => test(conditions),
    placeAt,
    position,
    emit(event) {
      const declared = def.ripples?.[event.kind];
      if (declared === undefined) return null;
      const variants: readonly WorldRippleDecl[] = Array.isArray(declared) ? declared : [declared as WorldRippleDecl];
      const current = state();
      const target = event.target ?? null;
      const place = event.place ?? (event.at === undefined ? targetPlace(target, current) : placeAt(event.at[0], event.at.length === 3 ? event.at[2] : event.at[1]));
      const live = options.live?.();
      const read = (key: string) => factOf(key, current, live);
      const scale = event.scale ?? 1;
      let factTree = current.factTree;
      let log = current.log;
      let entry: WorldLogEntry | null = null;
      const outputs: [string, number][] = [];
      for (const ripple of variants) {
        if (!test(ripple.when, current)) continue;
        if (ripple.whenPlace !== undefined && (place === null || !testOn(ripple.whenPlace, place, read))) continue;
        if (ripple.whenTarget !== undefined && (target === null || !testOn(ripple.whenTarget, target, read))) continue;
        if (place !== null) {
          factTree = changeAll(factTree, place, ripple.place, scale);
          const owner = getFact(factTree, `${place}.owner`);
          if (typeof owner === "string" && def.subjects.get(owner) === "faction") factTree = changeAll(factTree, owner, ripple.owner, scale);
          if (ripple.people !== undefined) {
            for (const person of Object.keys(def.people ?? {})) if (getFact(factTree, `${person}.at`) === place) factTree = changeAll(factTree, person, ripple.people, scale);
          }
        }
        if (event.faction !== undefined) factTree = changeAll(factTree, event.faction, ripple.faction, scale);
        if (target !== null) factTree = changeAll(factTree, target, ripple.target, scale);
        factTree = changeAll(factTree, "", ripple.world, scale);
        const text = (ripple.note ?? event.kind)
          .replace("{place}", place === null ? "the city" : label(place))
          .replace("{target}", target === null ? "" : targetLabel(target, current));
        entry = { at: current.time, kind: event.kind, place, text };
        if (ripple.note !== undefined) log = pushLog({ ...current, log }, entry);
        for (const [name, amount] of Object.entries(ripple.out ?? {})) outputs.push([name, amount * scale]);
        if (ripple.hook !== undefined) pendingHooks.push({ name: ripple.hook, call: { world: model, event, place, jobId: null, target } });
      }
      if (entry === null) return null;
      write({ ...current, factTree, log });
      for (const [name, amount] of outputs) options.onOutput?.(name, amount, event);
      runHooks();
      return entry;
    },
    tick(dt, input = {}) {
      // A change made between ticks (an emit, a set) is judged at the value it reached, before
      // calming nudges it back: a grip knocked to exactly zero still flips its block.
      const early = decayClock + Math.max(0, dt) >= DECAY_STEP ? runTriggers() : [];
      const current = state();
      decayClock += Math.max(0, dt);
      const stepped = decayClock >= DECAY_STEP;
      const stepDt = decayClock;
      let next = stepped ? { ...current, time: current.time + stepDt, factTree: decay(stepDt, current) } : current;
      if (stepped) decayClock = 0;
      let ripples: WorldEvent[] = [];
      if (stepped) {
        const ordered = tickOrders(next, stepDt);
        next = ordered.next;
        ripples = ordered.ripples;
      }
      let missionEvents: readonly MissionEvent[] = [];
      let jobEvents: WorldJobEvent[] = [];
      if (current.activeJob !== null) {
        // The job reads the facts its conditions name, each as every reader sees it (the tick's input
        // facts over live facts, totals and the saved table), so no table is copied per tick.
        const overrides = input.facts;
        const live = options.live?.();
        const ticked = next;
        const readFact = (key: string): WorldFactValue | undefined =>
          overrides !== undefined && Object.hasOwn(overrides, key) ? overrides[key] : factOf(key, ticked, live);
        missionEvents = runtime.tick(dt, { ...input, readFact });
        const settled = settleMission(missionEvents, next);
        next = settled.next;
        jobEvents = settled.jobs;
      }
      // The clock, calming facts, flows and queues are written four times a second, not every frame.
      if (stepped || missionEvents.length > 0) write(next);
      for (const ripple of ripples) model.emit(ripple);
      runHooks();
      if (stepped) {
        for (const [id, timer] of Object.entries(def.schedule ?? {})) {
          const index = Math.floor(next.time / timer.every);
          if (index > Math.floor(current.time / timer.every)) fireSchedule(id, timer, index);
        }
      }
      const fired = stepped ? [...early, ...runTriggers()] : early;
      const after = state();
      const ready = pendingReady.map((id) => instanceView(id, after)).filter((entry): entry is WorldInstanceView => entry !== null);
      const result: WorldTickResult = {
        mission: missionEvents,
        jobs: jobEvents,
        ...(ready.length > 0 ? { ready } : {}),
        ...(pendingRemoved.length > 0 ? { removed: pendingRemoved } : {}),
        ...(pendingLanded.length > 0 ? { landed: pendingLanded } : {}),
        ...(fired.length > 0 ? { fired } : {}),
      };
      pendingReady = [];
      pendingRemoved = [];
      pendingLanded = [];
      return result;
    },
    advance(seconds, advanceOptions = {}) {
      if (!Number.isFinite(seconds) || seconds <= 0) return { seconds: 0, gained: {}, log: [] };
      const current = state();
      const ordered = tickOrders({ ...current, time: current.time + seconds, factTree: decay(seconds, current) }, seconds);
      write(ordered.next);
      for (const ripple of ordered.ripples) model.emit(ripple);
      runHooks();
      const maxFires = Math.max(0, Math.floor(advanceOptions.maxFires ?? 1));
      const end = current.time + seconds;
      for (const [id, timer] of Object.entries(def.schedule ?? {})) {
        const last = Math.floor(end / timer.every);
        const first = Math.max(Math.floor(current.time / timer.every) + 1, last - maxFires + 1);
        for (let index = first; index <= last; index += 1) fireSchedule(id, timer, index);
      }
      runTriggers();
      const after = state();
      const gained: Record<string, number> = {};
      visitFacts(after.factTree, (key, value) => {
        if (typeof value !== "number") return;
        const before = getFact(current.factTree, key);
        const delta = value - (typeof before === "number" ? before : 0);
        if (delta !== 0) gained[key] = delta;
      });
      return { seconds, gained, log: after.log.filter((entry) => !current.log.includes(entry)) };
    },
    jobs: () => {
      const current = state();
      return jobIds.map((id) => jobView(id, current));
    },
    job: (id) => (jobs[id] === undefined ? null : jobView(id)),
    startJob(id) {
      const current = state();
      if (jobs[id] === undefined || current.activeJob !== null) return null;
      const status = jobStatus(id, current);
      if (status !== "available" && status !== "failed") return null;
      runtime.start(jobs[id]!.mission.id, flatFacts(current.factTree));
      write({ ...current, activeJob: id, mission: runtime.snapshot(), factTree: setFact(current.factTree, `jobs.${id}`, "active") });
      return { kind: "job-started", jobId: id };
    },
    signal(objectiveId) {
      const current = state();
      if (current.activeJob === null) return { mission: [], jobs: [] };
      const events = runtime.signal(jobs[current.activeJob]!.mission.id, objectiveId);
      const settled = settleMission(events, current);
      write(settled.next);
      runHooks();
      return { mission: events, jobs: settled.jobs };
    },
    abandonJob() {
      const current = state();
      if (current.activeJob === null) return;
      runtime.abandon();
      write({ ...current, activeJob: null, mission: null, factTree: setFact(current.factTree, `jobs.${current.activeJob}`, "failed") });
    },
    missionView: () => (state().activeJob === null ? null : runtime.view()),
    says(person) {
      const current = state();
      return (def.people?.[person]?.says ?? []).filter((line) => test(line.when, current)).map((line) => line.text);
    },
    contacts() {
      const current = state();
      return Object.entries(def.people ?? {})
        .filter(([id, person]) => person.phone === true && getFact(current.factTree, `${id}.known`) === true)
        .map(([id, person]) => ({
          id,
          name: person.name,
          faction: person.faction ?? null,
          line: view().says(id)[0] ?? null,
          jobs: jobIds.filter((job) => jobs[job]!.giver === id).map((job) => jobView(job, current)).filter((job) => job.status !== "locked"),
        }));
    },
    blips() {
      const current = state();
      const out: WorldBlip[] = [];
      const subjectBlips = (kind: "place" | "person" | "thing", entries: Readonly<Record<string, SubjectDecl>> | undefined) => {
        for (const [id, decl] of Object.entries(entries ?? {})) {
          if (decl.blip === undefined || decl.blip === false) continue;
          const blip = decl.blip === true ? {} : decl.blip;
          if (!test(blip.when, current)) continue;
          const at = position(id);
          if (at === null) continue;
          out.push({ id, kind, label: blip.label ?? label(id), icon: blip.icon ?? null, x: at[0], z: at[1] });
        }
      };
      subjectBlips("place", def.places);
      subjectBlips("person", def.people);
      subjectBlips("thing", def.things);
      for (const id of jobIds) {
        const status = jobStatus(id, current);
        if (status !== "available" && status !== "failed") continue;
        const at = jobPosition(jobs[id]!);
        if (at !== null) out.push({ id, kind: "job", label: jobs[id]!.title, icon: jobs[id]!.kind === "side" ? "side" : "story", x: at[0], z: at[1] });
      }
      const target = objectiveTarget();
      if (target !== null) out.push({ id: "objective", kind: "objective", label: runtime.view()?.label ?? "", icon: "objective", x: target[0], z: target[1] });
      return out;
    },
    next() {
      const current = state();
      if (current.activeJob !== null) {
        const live = runtime.view();
        return { text: live?.label ?? jobs[current.activeJob]!.title, jobId: current.activeJob, target: objectiveTarget() };
      }
      const views = jobIds.map((id) => jobView(id, current));
      const pick = (kind: "story" | "side", status: WorldJobStatus) =>
        views.filter((job) => job.kind === kind && job.status === status).sort((a, b) => a.act - b.act)[0];
      const job = pick("story", "failed") ?? pick("story", "available") ?? pick("side", "failed") ?? pick("side", "available");
      if (job === undefined) return null;
      const giver = job.giver === null ? null : label(job.giver);
      const retry = job.status === "failed" ? "Retry" : giver === null ? "Start" : "See";
      return { text: giver === null ? `${retry}: ${job.title}` : `${retry} ${giver}: ${job.title}`, jobId: job.id, target: job.position };
    },
    log: () => state().log,
    canPlace: (kind, at = {}, options = {}) => placeRefusal(kind, at, state(), options),
    place(kindId, at = {}, options = {}) {
      const current = state();
      const refusal = placeRefusal(kindId, at, current, options);
      if (refusal !== null) return refusal;
      const kind = kinds[kindId]!;
      // A free placement charges nothing, but the instance is still worth its price when sold.
      const paid = options.free === true ? {} : (kind.cost ?? {});
      let factTree = changeAll(current.factTree, "", paid, 1);
      const seq = (current.seq ?? 0) + 1;
      const id = `${kindId}-${seq}`;
      for (const [fact, raw] of Object.entries(kind.facts ?? {})) factTree = setFact(factTree, `${id}.${fact}`, specOf(raw).value);
      if (kind.owner !== undefined) factTree = setFact(factTree, `${id}.owner`, kind.owner);
      if (kind.at !== undefined) factTree = setFact(factTree, `${id}.at`, kind.at);
      const takes = options.built === true ? 0 : Math.max(0, kind.takes ?? 0);
      const instance: WorldInstance = {
        kind: kindId,
        ...(at.slot !== undefined && kind.slot !== undefined ? { slot: at.slot } : {}),
        ...(at.cell !== undefined && kind.grid !== undefined ? { cell: [at.cell[0], at.cell[1]] as const } : {}),
        ready: takes === 0,
        paid: kind.cost ?? {},
        ...(options.free === true ? { free: true } : {}),
      };
      let next: IndexedWorldState = { ...current, factTree, seq, instances: { ...(current.instances ?? {}), [id]: instance } };
      if (takes > 0) {
        const name = kind.queue ?? "build";
        const queued = enqueue(next.orders?.[name] ?? createWorkQueue<WorldOrderSpec, WorldChanges>(), queueConfig(name), { type: "place", instance: id, takes, paid }, { id: `order-${id}` });
        if (!queued.ok) return refuse("busy", `The ${name} queue is full`);
        next = { ...next, orders: { ...(next.orders ?? {}), [name]: queued.state } };
      }
      write(next);
      if (takes === 0) {
        pendingReady.push(id);
        if (kind.hook !== undefined) pendingHooks.push({ name: kind.hook, call: { world: model, event: null, place: null, jobId: null, target: id } });
        runHooks();
      }
      return { ok: true, id, queued: takes > 0 };
    },
    remove(id) {
      const current = state();
      const instance = current.instances?.[id];
      if (instance === undefined) return refuse("target", "Nothing to remove there");
      let next = current;
      if (!instance.ready) {
        // Still being built: cancel the order and pay back all of it.
        const name = kinds[instance.kind]?.queue ?? "build";
        const queue = next.orders?.[name];
        if (queue !== undefined) {
          const cancelled = cancelJob(queue, queueConfig(name), `order-${id}`);
          if (cancelled.ok) next = { ...next, orders: { ...next.orders, [name]: cancelled.state } };
        }
        write(dropInstance(next, id, instance.free === true ? 0 : 1));
      } else {
        write(dropInstance(next, id, kinds[instance.kind]?.refund ?? 0));
      }
      return { ok: true, id, queued: false };
    },
    canAct: (action, target) => actRefusal(action, target ?? null, state()),
    costOf(actionId, target) {
      const current = state();
      const action = def.actions?.[actionId];
      return action === undefined ? {} : scaled(action.cost, actionScale(action, target ?? null, current));
    },
    act(actionId, targetArg) {
      const target = targetArg ?? null;
      const current = state();
      const refusal = actRefusal(actionId, target, current);
      if (refusal !== null) return refusal;
      const action = def.actions![actionId]!;
      const scale = actionScale(action, target, current);
      const paid = scaled(action.cost, scale);
      const next = { ...current, factTree: changeAll(current.factTree, "", paid, 1) };
      const takes = Math.max(0, action.takes ?? 0);
      if (takes > 0) {
        const name = action.queue ?? "build";
        const queued = enqueue(next.orders?.[name] ?? createWorkQueue<WorldOrderSpec, WorldChanges>(), queueConfig(name), { type: "act", action: actionId, target, scale, takes, paid });
        if (!queued.ok) return refuse("busy", `The ${name} queue is full`);
        write({ ...next, orders: { ...(next.orders ?? {}), [name]: queued.state } });
        return { ok: true, id: queued.job.id, queued: true };
      }
      const landed = landAction(addPaid(next, target, paid), actionId, target, scale);
      write(landed.next);
      if (landed.ripple !== null) model.emit(landed.ripple);
      runHooks();
      return { ok: true, id: target, queued: false };
    },
    cancel(orderId) {
      const current = state();
      for (const [name, queue] of Object.entries(current.orders ?? {})) {
        const job = queue.jobs.find((entry) => entry.id === orderId);
        if (job === undefined) continue;
        if (job.spec.type === "place") return model.remove(job.spec.instance).ok;
        const cancelled = cancelJob(queue, queueConfig(name), orderId);
        if (!cancelled.ok) return false;
        const factTree = changeAll(current.factTree, "", payback(job.reservation, 1), 1);
        write({ ...current, factTree, orders: { ...current.orders, [name]: cancelled.state } });
        return true;
      }
      return false;
    },
    instances(kind) {
      const current = state();
      return Object.keys(current.instances ?? {})
        .filter((id) => kind === undefined || matchesKind(current.instances![id]!.kind, kind))
        .map((id) => instanceView(id, current)!);
    },
    instance: (id) => instanceView(id, state()),
    occupant(slot) {
      for (const [id, instance] of Object.entries(state().instances ?? {})) if (instance.slot === slot) return id;
      return null;
    },
    orders(queueName) {
      const current = state();
      const out: WorldOrderView[] = [];
      for (const [name, queue] of Object.entries(current.orders ?? {})) {
        if (queueName !== undefined && name !== queueName) continue;
        for (const job of queue.jobs) {
          const spec = job.spec;
          const labelText = spec.type === "place"
            ? kinds[current.instances?.[spec.instance]?.kind ?? ""]?.label ?? spec.instance
            : def.actions?.[spec.action]?.label ?? spec.action;
          out.push({
            id: job.id,
            queue: name,
            label: labelText,
            target: spec.type === "place" ? spec.instance : spec.target,
            progress: jobProgress(job),
            remaining: Math.max(0, job.duration - job.elapsed),
            active: job.status === "active",
          });
        }
      }
      return out;
    },
    snapshot() {
      const { factTree, ...rest } = state();
      return { ...structuredClone(rest), facts: flatFacts(factTree) };
    },
    restore(next) {
      const copied = structuredClone(next);
      write("factTree" in copied ? copied : indexState(copied));
      restoredFrom = undefined;
      state();
    },
  };

  // Every call that can write a fact names itself as the cause a watcher sees. Internal calls (an
  // action's ripple, a tick landing an order) go through these too, and the outermost call wins.
  if (options.watch !== undefined) {
    const { change, spend, set, setMany, emit, tick, advance, startJob, signal, abandonJob, place, remove, act, cancel, restore } = model;
    model.change = (changes, scale) => caused("change", null, null, () => change(changes, scale));
    model.spend = (changes) => caused("spend", null, null, () => spend(changes));
    model.set = (key, value) => caused("set", null, key, () => set(key, value));
    model.setMany = (values) => caused("set", null, null, () => setMany(values));
    model.emit = (event) => caused("event", event.kind, event.target ?? null, () => emit(event));
    model.tick = (dt, input) => caused("tick", null, null, () => tick(dt, input));
    model.advance = (seconds, advanceOptions) => caused("advance", null, null, () => advance(seconds, advanceOptions));
    model.startJob = (id) => caused("job", id, null, () => startJob(id));
    model.signal = (objectiveId) => caused("job", objectiveId, null, () => signal(objectiveId));
    model.abandonJob = () => caused("job", null, null, () => abandonJob());
    model.place = (kind, at, placeOptions) => caused("place", kind, null, () => place(kind, at, placeOptions));
    model.remove = (id) => caused("remove", state().instances?.[id]?.kind ?? null, id, () => remove(id));
    model.act = (action, target) => caused("act", action, target ?? null, () => act(action, target));
    model.cancel = (orderId) => caused("cancel", orderId, null, () => cancel(orderId));
    model.restore = (next) => caused("restore", null, null, () => restore(next));
  }

  function objectiveTarget(): readonly [number, number] | null {
    const active = state().activeJob;
    const live = runtime.state();
    if (active === null || live === null || live.objective === null) return null;
    const objective = jobs[active]!.mission.objectives.find((entry) => entry.id === live.objective);
    const marker = objective?.marker === undefined ? undefined : markers[objective.marker];
    return marker === undefined ? null : [marker.x, marker.z];
  }

  return model;
}
