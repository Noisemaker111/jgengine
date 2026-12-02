import type { NavPoint } from "@jgengine/core/nav/navGrid";
import { pickUniform, pickWeighted } from "@jgengine/core/random/pick";
import { hashString, randomSeedFrom, stepRandomSeed, type RandomSeed } from "@jgengine/core/random/rng";
import { createPacedSchedule, type PacedSchedule } from "@jgengine/core/time/pacedSchedule";

/** One species that ambiently populates a region: how heavily it is favoured and its alive ceiling. */
export interface PopulationSpeciesEntry {
  /** Opaque species/creature id the engine never interprets. */
  species: string;
  /** Relative pick weight among species below their cap (default 1). */
  weight?: number;
  /** Target/maximum number of this species alive in the region at once. */
  cap: number;
}

/** Ambient population budget for a single region: its species ceilings, refill timing, and spawn geometry. */
export interface PopulationRegionConfig {
  /** Opaque region id the engine never interprets. */
  region: string;
  species: readonly PopulationSpeciesEntry[];
  /** Seconds a freed slot waits before it becomes a spawn candidate (overrides the director default). */
  respawnDelay?: number;
  /** Candidate spawn locations; when present each request is tagged with one. */
  spawnPoints?: readonly NavPoint[];
}

/** Full ambient-population configuration: per-region species budgets plus global refill limits and PRNG seed. */
export interface PopulationDirectorConfig {
  regions: readonly PopulationRegionConfig[];
  /** Default respawn delay in game-seconds for regions without their own (default 0 — refill on the next tick). */
  respawnDelay?: number;
  /** Upper bound on spawn requests emitted per {@link PopulationDirector.tick} call (default 32). */
  maxSpawnsPerTick?: number;
  /** Seed for the persisted, serializable PRNG cursor (default 1). */
  seed?: number;
}

/** A single ambient spawn the game should realise, refilling a region toward its species caps. */
export interface PopulationSpawnRequest {
  region: string;
  species: string;
  /** Chosen spawn location when the region declares `spawnPoints`. */
  point?: NavPoint;
}

/** Per-call spawn-point selection hook, letting a game apply bias (distance from players, etc.) at tick time. */
export interface PopulationTickContext {
  /**
   * Choose a spawn point for a request. Receives the region id, its configured candidates, and a
   * deterministic roll in `[0, 1)` drawn from the persisted cursor. Return `null` to leave the
   * request unplaced. When omitted, a candidate is picked uniformly from the roll.
   */
  pickSpawnPoint?(region: string, candidates: readonly NavPoint[], roll: number): NavPoint | null;
  /**
   * Whether a region is awake this tick — for a big world, the regions near a player. A sleeping
   * region keeps its due refill slots queued and spawns nothing until it wakes. Omitted, every region
   * is awake. Asked at most once per region per tick, however many slots that region has queued.
   */
  isActive?(region: string): boolean;
}

/** Live census of alive counts keyed `region -> species -> count`, used to reconcile the director to reality. */
export type PopulationCensus = Record<string, Record<string, number>>;

/**
 * A queued refill slot awaiting its {@link PopulationDirectorState.elapsed} deadline.
 * @internal
 */
export interface PopulationRespawnSlot {
  region: string;
  readyAt: number;
}

/**
 * Opaque, JSON-serializable persistence for a {@link PopulationDirector}. Round-trip it through
 * `snapshot`/`hydrate`; never read or mutate the fields directly.
 */
export interface PopulationDirectorState {
  /** Accumulated game-seconds. */
  elapsed: number;
  /** Believed alive counts, `region -> species -> count`. */
  alive: Record<string, Record<string, number>>;
  /** Pending refill slots, each ready at its `readyAt` game-second. */
  queue: readonly PopulationRespawnSlot[];
  /** Opaque PRNG cursor — round-trip as part of the state, never read or set it directly. */
  rng: RandomSeed;
  /**
   * Opaque per-region PRNG cursors. Each region draws from its own stream, seeded from the director's
   * seed and the region id, so adding, waking or refilling one region never shifts another's rolls.
   * Absent on state from before streams; such a state starts each region's stream fresh.
   */
  streams?: Record<string, RandomSeed>;
}

/** Stateful ambient population manager for one world; drive it with `tick` and lifecycle notifications. */
export interface PopulationDirector {
  /**
   * Advance by `dt` game-seconds and emit spawn requests for refill slots whose delay has elapsed,
   * up to the per-tick cap. Only touches the bounded respawn queue — never scans the world.
   */
  tick(dt: number, ctx?: PopulationTickContext): PopulationSpawnRequest[];
  /**
   * Register that a creature left the region (killed/despawned/tamed), freeing a slot to refill after the
   * delay. `options.delay` overrides it — 0 for a creature put away because its region went to sleep,
   * so it is back as soon as the region wakes.
   */
  notifyRemoved(region: string, species: string, id?: string, options?: { delay?: number }): void;
  /** Register a creature the game introduced itself (not via a request), so caps account for it. */
  notifySpawned(region: string, species: string, id?: string): void;
  /** Snap believed alive counts to a live census and re-queue any deficit toward the caps. */
  reconcile(census: PopulationCensus): void;
  /** Believed alive count for a `(region, species)` pair. */
  alive(region: string, species: string): number;
  /** Serializable copy of the full director state (deep, safe to persist). */
  snapshot(): PopulationDirectorState;
  /** Replace the director state from a previously taken (and possibly JSON round-tripped) snapshot. */
  hydrate(state: PopulationDirectorState): void;
}

const DEFAULT_MAX_SPAWNS_PER_TICK = 32;

/** One queued refill: the region it refills and the one-shot deadline it waits on. */
interface QueuedRefill {
  region: string;
  deadline: PacedSchedule;
}

/** A refill slot ready at `at` on the director's clock. */
function refillAt(at: number): PacedSchedule {
  return createPacedSchedule({ firstAt: at, every: 0, count: 1 }, () => 0);
}

function cloneState(state: PopulationDirectorState): PopulationDirectorState {
  const alive: Record<string, Record<string, number>> = {};
  for (const region of Object.keys(state.alive)) alive[region] = { ...state.alive[region] };
  return {
    elapsed: state.elapsed,
    alive,
    queue: state.queue.map((slot) => ({ region: slot.region, readyAt: slot.readyAt })),
    rng: state.rng,
    streams: { ...(state.streams ?? {}) },
  };
}

/**
 * Ambient open-world population director. Holds a target creature population per region and refills
 * it over time, distinct from wave/horde spawning: instead of a budget draining down a wave, each
 * region has per-species caps and a timed respawn queue. Removing a creature frees a slot; after a
 * respawn delay `tick` emits weighted spawn requests (bounded per tick) that refill toward the caps
 * without ever exceeding them. Species are chosen through a persisted, serializable {@link RandomSeed}
 * cursor, so the same seed and the same lifecycle events always yield the same requests. Regions are
 * independent, spawn points are optional, and the whole state round-trips through `snapshot`/`hydrate`.
 *
 * @capability population-director ambient per-region creature population manager with timed weighted respawns and caps
 */
export function createPopulationDirector(config: PopulationDirectorConfig): PopulationDirector {
  const regions = new Map<string, PopulationRegionConfig>();
  for (const region of config.regions) regions.set(region.region, region);
  const maxSpawnsPerTick = config.maxSpawnsPerTick ?? DEFAULT_MAX_SPAWNS_PER_TICK;
  const defaultDelay = config.respawnDelay ?? 0;

  let state: PopulationDirectorState = {
    elapsed: 0,
    alive: {},
    queue: [],
    rng: randomSeedFrom(config.seed ?? 1),
    streams: {},
  };
  let queue: QueuedRefill[] = [];

  /** One roll from `regionId`'s own stream. */
  const roll = (regionId: string): number => {
    const streams = (state.streams ??= {});
    const [value, next] = stepRandomSeed(streams[regionId] ?? randomSeedFrom(((config.seed ?? 1) ^ hashString(regionId)) | 0));
    streams[regionId] = next;
    return value;
  };

  const totalCap = (region: PopulationRegionConfig): number => {
    let sum = 0;
    for (const entry of region.species) sum += entry.cap;
    return sum;
  };

  const totalAlive = (regionId: string): number => {
    const counts = state.alive[regionId];
    if (counts === undefined) return 0;
    let sum = 0;
    for (const key of Object.keys(counts)) sum += counts[key]!;
    return sum;
  };

  const queuedCount = (regionId: string): number => {
    let sum = 0;
    for (const slot of queue) if (slot.region === regionId) sum += 1;
    return sum;
  };

  const delayFor = (region: PopulationRegionConfig): number => region.respawnDelay ?? defaultDelay;

  const aliveFor = (regionId: string): Record<string, number> => {
    let counts = state.alive[regionId];
    if (counts === undefined) {
      counts = {};
      state.alive[regionId] = counts;
    }
    return counts;
  };

  /** Top up the queue so `alive + queued` reaches the region cap, appending ready-at slots. */
  const ensureDeficitQueued = (region: PopulationRegionConfig, readyAt: number): void => {
    const deficit = totalCap(region) - totalAlive(region.region) - queuedCount(region.region);
    if (deficit <= 0) return;
    for (let i = 0; i < deficit; i += 1) queue.push({ region: region.region, deadline: refillAt(readyAt) });
  };

  // Prime each region to fill toward its caps on the first ticks.
  for (const region of config.regions) {
    aliveFor(region.region);
    ensureDeficitQueued(region, 0);
  }

  const pickSpecies = (region: PopulationRegionConfig): string | null => {
    const counts = state.alive[region.region] ?? {};
    let total = 0;
    const eligible: PopulationSpeciesEntry[] = [];
    for (const entry of region.species) {
      if ((counts[entry.species] ?? 0) >= entry.cap) continue;
      eligible.push(entry);
      total += entry.weight ?? 1;
    }
    if (eligible.length === 0 || total <= 0) return null;
    const value = roll(region.region);
    return pickWeighted(() => value, eligible, (entry) => entry.weight ?? 1)?.species ?? null;
  };

  const choosePoint = (
    region: PopulationRegionConfig,
    ctx: PopulationTickContext | undefined,
  ): NavPoint | undefined => {
    const points = region.spawnPoints;
    if (points === undefined || points.length === 0) return undefined;
    const value = roll(region.region);
    if (ctx?.pickSpawnPoint !== undefined) {
      const chosen = ctx.pickSpawnPoint(region.region, points, value);
      return chosen ?? undefined;
    }
    return pickUniform(() => value, points);
  };

  return {
    tick(dt, ctx) {
      if (dt <= 0) return [];
      state.elapsed += dt;
      const now = state.elapsed;
      const requests: PopulationSpawnRequest[] = [];
      const remaining: QueuedRefill[] = [];
      const awake = new Map<string, boolean>();
      const isAwake = (region: string): boolean => {
        if (ctx?.isActive === undefined) return true;
        let known = awake.get(region);
        if (known === undefined) awake.set(region, (known = ctx.isActive(region)));
        return known;
      };
      const pending = queue;
      const due = (slot: QueuedRefill): boolean =>
        slot.deadline.remaining(now) === 0 && isAwake(slot.region);
      // Most ticks nothing is due: leave the queue as it is rather than copying every sleeping slot.
      const first = pending.findIndex(due);
      if (first < 0) return requests;
      for (let index = 0; index < first; index += 1) remaining.push(pending[index]!);
      for (let index = first; index < pending.length; index += 1) {
        const slot = pending[index]!;
        if (requests.length >= maxSpawnsPerTick || !due(slot)) {
          remaining.push(slot);
          continue;
        }
        const region = regions.get(slot.region);
        if (region === undefined) continue; // region no longer configured — drop the slot
        const species = pickSpecies(region);
        if (species === null) continue; // region already at cap (filled externally) — drop the slot
        aliveFor(region.region)[species] = (state.alive[region.region]![species] ?? 0) + 1;
        const request: PopulationSpawnRequest = { region: region.region, species };
        const point = choosePoint(region, ctx);
        if (point !== undefined) request.point = point;
        requests.push(request);
      }
      queue = remaining;
      return requests;
    },

    notifyRemoved(region, species, _id, options) {
      const counts = state.alive[region];
      if (counts !== undefined) {
        const current = counts[species] ?? 0;
        if (current > 0) counts[species] = current - 1;
      }
      const regionConfig = regions.get(region);
      if (regionConfig === undefined) return;
      queue.push({ region, deadline: refillAt(state.elapsed + (options?.delay ?? delayFor(regionConfig))) });
    },

    notifySpawned(region, species, _id) {
      if (!regions.has(region)) return;
      const counts = aliveFor(region);
      counts[species] = (counts[species] ?? 0) + 1;
    },

    reconcile(census) {
      for (const region of config.regions) {
        const observed = census[region.region] ?? {};
        const counts: Record<string, number> = {};
        for (const entry of region.species) counts[entry.species] = observed[entry.species] ?? 0;
        state.alive[region.region] = counts;
      }
      for (const region of config.regions) ensureDeficitQueued(region, state.elapsed);
    },

    alive(region, species) {
      return state.alive[region]?.[species] ?? 0;
    },

    snapshot() {
      const snapshot = cloneState(state);
      snapshot.queue = queue.map((slot) => ({ region: slot.region, readyAt: slot.deadline.snapshot().nextAt }));
      return snapshot;
    },

    hydrate(next) {
      state = cloneState(next);
      queue = next.queue.map((slot) => ({ region: slot.region, deadline: refillAt(slot.readyAt) }));
    },
  };
}
