import type { RuneColor, RuneStyle } from "../rune/element";
import type { RuneTheme } from "../rune/primitives";

/** A point in a corner's or gauge's unit box. */
export type ShapePoint = readonly [number, number];
type ShapeStyle = NonNullable<RuneStyle["shape"]>;

/**
 * How a frame's corners are cut: `chamfer` a straight 45° cut (machined plates, signage),
 * `notch` a round bite (tickets, stubs, slips), `square` no cut.
 */
export type CornerCut = "chamfer" | "notch" | "square";
/** Which corner of a frame, clockwise from top-left. */
export type Corner = "tl" | "tr" | "br" | "bl";
/** How a horizontal strip ends: an angled `slant`, a pointed `arrow`, a `swallow` tail, or `flat`. */
export type StripEnd = "slant" | "arrow" | "swallow" | "flat";

/**
 * The one look a game's HUD and menus share. Every kit part reads it, so a game restyles its whole
 * UI by changing this record and never by styling a part on its own.
 */
export interface GameSkin {
  /** Font families the game has registered: `display` for titles, numbers and buttons; `body` for reading. */
  fonts: { display: string; body: string; numeric?: string };
  colors: {
    /** Text on a plate. */
    ink: RuneColor;
    /** Labels and secondary text on a plate. */
    inkDim: RuneColor;
    /** A plate's face. */
    face: RuneColor;
    /** A plate's outer edge. */
    edge: RuneColor;
    /** The solid depth under plates and buttons. */
    lip: RuneColor;
    /** The one thing to press, a selected tab, a live objective. */
    accent: RuneColor;
    /** Text on the accent. */
    accentInk: RuneColor;
    /** A secondary button's face. */
    button: RuneColor;
    /** Text on a secondary button. */
    buttonInk: RuneColor;
    good: RuneColor;
    warn: RuneColor;
    bad: RuneColor;
    /** The empty part of a meter or dial. */
    track: RuneColor;
    /** A ticket's paper and its print. */
    paper: RuneColor;
    paperInk: RuneColor;
  };
  /** Corner style and size in points for plates; buttons and meters use `corner * 0.6`. */
  cut: CornerCut;
  corner: number;
  /** Width of a plate's edge in points. */
  edge: number;
  /** Depth of the solid lip under plates and buttons, in points; 0 draws them flat. */
  lip: number;
  /** How buttons, banners and meter caps end. */
  ends: StripEnd;
  /** Labels are drawn uppercase and tracked by this many points; 0 keeps the game's casing. */
  labelTracking: number;
  motion: { duration: number; distance: number; bounce: number };
}

/** The face of `skin` as a {@link RuneTheme} for `RuneRoot`, so the game's own Rune views share its text styles. */
export function skinTheme(skin: GameSkin, variants: RuneTheme["variants"] = {}): RuneTheme {
  const { colors, fonts } = skin;
  return {
    colors: { ...colors },
    text: {
      body: { family: fonts.body, size: 15, color: colors.ink },
      small: { family: fonts.body, size: 12, color: colors.inkDim },
      label: { family: fonts.display, size: 12, tracking: skin.labelTracking, color: colors.inkDim },
      heading: { family: fonts.display, size: 26, color: colors.ink },
      title: { family: fonts.display, size: 56, color: colors.ink },
      number: { family: fonts.numeric ?? fonts.display, size: 24, color: colors.ink },
    },
    variants,
    motion: skin.motion,
  };
}

/** `label` as the skin draws labels: uppercase when the skin tracks them. */
export function skinLabel(skin: GameSkin, label: string): string {
  return skin.labelTracking > 0 ? label.toUpperCase() : label;
}

const ARC_STEPS = 10;

/**
 * The filled part of one corner of a cut frame, in a unit box. The frame paints this piece in the
 * corner cell and plain fill everywhere else, so the cut stays the same size at any frame size.
 */
export function cornerPiece(cut: CornerCut, corner: Corner): ShapePoint[] {
  const local: ShapePoint[] = cut === "square" ? [[0, 0], [1, 0], [1, 1], [0, 1]]
    : cut === "chamfer" ? [[1, 0], [1, 1], [0, 1]]
    : [[1, 0], [1, 1], [0, 1], ...Array.from({ length: ARC_STEPS - 1 }, (_, i) => {
      const t = ((i + 1) / ARC_STEPS) * (Math.PI / 2);
      return [Math.sin(t), Math.cos(t)] as ShapePoint;
    })];
  return local.map(([x, y]) => corner === "tl" ? [x, y] : corner === "tr" ? [1 - x, y] : corner === "br" ? [1 - x, 1 - y] : [x, 1 - y]);
}

/** The end cap of a horizontal strip on its `side`, in a unit box `[0,1]²` that the cap stretches to. */
export function stripEnd(end: StripEnd, side: "left" | "right"): ShapePoint[] {
  const local: ShapePoint[] = end === "flat" ? [[0, 0], [1, 0], [1, 1], [0, 1]]
    : end === "slant" ? (side === "left" ? [[1, 0], [1, 1], [0, 1]] : [[0, 0], [1, 0], [0, 1]])
    : end === "arrow" ? [[1, 0], [1, 1], [0, 0.5]]
    : [[0, 0], [1, 0], [1, 1], [0, 1], [0.55, 0.5]];
  if (side === "left" || end === "slant") return local;
  return local.map(([x, y]) => [1 - x, y]);
}

/** A shape style from unit points. */
export function unitShape(points: readonly ShapePoint[]): ShapeStyle {
  return { points, viewBox: [1, 1] };
}

/**
 * A ring band from `from` to `to` (fractions of a full turn, 0 at twelve o'clock, clockwise) between
 * radius `inner` and `outer` of a unit box, as a simple polygon Rune can fill. A band shorter than
 * `0.002` of a turn is drawn as nothing.
 */
export function arcBand(from: number, to: number, inner: number, outer: number): ShapePoint[] {
  const span = Math.max(0, Math.min(0.9995, to - from));
  if (span < 0.002) return [];
  const steps = Math.max(2, Math.ceil(span * 72));
  const at = (turn: number, radius: number): ShapePoint => {
    const angle = turn * Math.PI * 2;
    return [0.5 + Math.sin(angle) * radius * 0.5, 0.5 - Math.cos(angle) * radius * 0.5];
  };
  const outerEdge = Array.from({ length: steps + 1 }, (_, i) => at(from + (span * i) / steps, outer));
  const innerEdge = Array.from({ length: steps + 1 }, (_, i) => at(from + span - (span * i) / steps, inner));
  return [...outerEdge, ...innerEdge];
}

/** Clamp a meter or dial value to its `[0, 1]` fill. A non-positive `max` reads as empty. */
export function fillFraction(value: number, max: number): number {
  if (!(max > 0) || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value / max));
}
