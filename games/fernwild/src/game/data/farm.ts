/**
 * The Circuit Bed: plant a seed chip, keep it watered and fertilized, and it grows circuitry that is picked
 * again and again. Rain fills the bed's water, as does a coolant_flask poured into it; slag fertilizer is ground
 * from soured gel and foil. The numbers (water, fertilizer drain, growth time) are approximate.
 */
export interface Plot {
  /** The seed chip planted, or null for a bare bed. */
  seed: string | null;
  water: number;
  fertilizer: number;
  /** 0 just planted, 1 ripe. */
  growth: number;
}

export const PLOT = {
  waterMax: 100,
  fertilizerMax: 100,
  /** Water one coolant_flask pours in. */
  pour: 25,
  /** Fertilizer one bag of it adds. */
  fertilizerEach: 50,
  /** Game seconds from planting to ripe, with water and fertilizer the whole time. */
  growSeconds: 600,
  /** Water and fertilizer growing circuitry uses per second. */
  waterUse: 0.1,
  fertilizerUse: 0.05,
  /** Water open rain adds per second at full strength. */
  rainFill: 2,
  /** What one picking gives, and how far back the circuitry drops to grow the next. */
  harvest: 10,
  regrow: 0.5,
} as const;

/** Each seed chip and the circuitry it grows. */
export const SEEDS: Readonly<Record<string, string>> = { glowpod_chip: "glowpod" };

export function emptyPlot(): Plot {
  return { seed: null, water: 0, fertilizer: 0, growth: 0 };
}

/** One step of a plot: rain (0-1) fills it; a planted seed chip grows only while it has both water and fertilizer, using them. */
export function growPlot(plot: Plot, dt: number, rain: number): Plot {
  let water = Math.min(PLOT.waterMax, plot.water + PLOT.rainFill * Math.max(0, rain) * dt);
  let fertilizer = plot.fertilizer;
  let growth = plot.growth;
  if (plot.seed !== null && growth < 1 && water > 0 && fertilizer > 0) {
    growth = Math.min(1, growth + dt / PLOT.growSeconds);
    water = Math.max(0, water - PLOT.waterUse * dt);
    fertilizer = Math.max(0, fertilizer - PLOT.fertilizerUse * dt);
  }
  return { seed: plot.seed, water, fertilizer, growth };
}
