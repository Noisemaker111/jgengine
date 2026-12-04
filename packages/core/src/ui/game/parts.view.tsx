/** @jsxImportSource @jgengine/core/ui/jsx */
import { createContext, useContext, useMemo, useState, type ReactNode } from "../jsx";
import { readLive, type Live } from "../liveValue";
import { useUiCue } from "../uiCues.view";
import type { UiCue } from "../uiCues";
import type { RuneColor } from "../rune/element";
import { bind, runePulse, runeTween } from "../rune/primitives";
import { RuneAction, RuneGlyph, RuneLabel, RuneRoot, RuneView, RuneWorldAnchor, type RuneRootProps, type RuneViewProps } from "../rune/primitives.view";
import { arcBand, cornerPiece, fillFraction, skinLabel, skinTheme, stripEnd, unitShape, type CornerCut, type GameSkin, type StripEnd } from "./skin";

const SkinContext = createContext<GameSkin | null>(null);
const FULL = { fraction: 1 } as const;

/** The skin the nearest {@link GameSkinRoot} provides. */
export function useGameSkin(): GameSkin {
  const skin = useContext(SkinContext);
  if (skin === null) throw new Error("Game UI parts need a GameSkinRoot");
  return skin;
}

/**
 * A `RuneRoot` dressed in `skin`: its text styles become the root theme and every kit part below
 * reads the skin. Pass the usual root props (`context`, `project`, `safeArea`); `variants` adds the
 * game's own Rune variants to the theme.
 *
 * @capability game-ui-kit Rune game HUD parts (cut plates, weighty buttons, framed meters, dials, tickets, stamps, banners, world tags) themed by one GameSkin
 */
export function GameSkinRoot({ skin, variants, children, ...root }: Omit<RuneRootProps, "theme"> & { skin: GameSkin; variants?: Parameters<typeof skinTheme>[1] }) {
  const theme = useMemo(() => skinTheme(skin, variants), [skin, variants]);
  return <SkinContext value={skin}><RuneRoot {...root} theme={theme}>{children}</RuneRoot></SkinContext>;
}

/** A scale that jumps by `amount` whenever `read()` changes and settles back over `ms`: the HUD's "something happened". */
export function popScale(read: () => unknown, amount = 0.18, ms = 260): Live<number> {
  const pulse = runePulse(read, ms);
  return bind(() => 1 + readLive(pulse) * amount);
}

/** Paint `color` across the box `pin` names, with each corner cut `cut` at `size` points. */
function CutFill({ cut, size, color, pin }: { cut: CornerCut; size: number; color: RuneColor; pin: readonly [number, number, number, number] }) {
  const c = Math.max(0, size);
  if (c === 0 || cut === "square") return <RuneView pin={pin} fill={color} />;
  const piece = (corner: "tl" | "tr" | "br" | "bl") => <RuneView width={c} height={c} fill={color} shape={unitShape(cornerPiece(cut, corner))} />;
  return <RuneView pin={pin}>
    <RuneView pin={[0, 0, 0, null]} height={c} layout="row">{piece("tl")}<RuneView grow={1} height={c} fill={color} />{piece("tr")}</RuneView>
    <RuneView pin={[0, c, 0, c]} fill={color} />
    <RuneView pin={[0, null, 0, 0]} height={c} layout="row">{piece("bl")}<RuneView grow={1} height={c} fill={color} />{piece("br")}</RuneView>
  </RuneView>;
}

/** Paint a horizontal strip with shaped ends across the box `pin` names; each end is `cap` points wide. */
function StripFill({ ends, cap, color, pin }: { ends: StripEnd; cap: number; color: RuneColor; pin: readonly [number, number, number, number] }) {
  if (ends === "flat" || cap <= 0) return <RuneView pin={pin} fill={color} />;
  return <RuneView pin={pin} layout="row" items="stretch">
    <RuneView width={cap} fill={color} shape={unitShape(stripEnd(ends, "left"))} />
    <RuneView grow={1} fill={color} />
    <RuneView width={cap} fill={color} shape={unitShape(stripEnd(ends, "right"))} />
  </RuneView>;
}

export type PlateTone = "face" | "accent" | "paper" | "dark";

/**
 * The kit's panel: a cut-cornered plate with an edge and a solid lip, never a rounded card. `title`
 * opens it with a `Tab`; `tone` swaps the face for the accent, paper, or a darker inset.
 */
export function Plate({ title, tone = "face", padding = 14, gap = 8, children, ...view }: Omit<RuneViewProps, "padding"> & { title?: string; tone?: PlateTone; padding?: number }) {
  const skin = useGameSkin(), { colors } = skin;
  const face = tone === "accent" ? colors.accent : tone === "paper" ? colors.paper : tone === "dark" ? colors.lip : colors.face;
  const edge = tone === "paper" ? colors.paperInk : colors.edge;
  const lip = tone === "dark" ? 0 : skin.lip, e = skin.edge, c = skin.corner;
  return <RuneView {...view} layout="row" items="stretch" padding={[padding + e, padding + e, padding + e + lip, padding + e]}>
    {lip > 0 ? <CutFill cut={skin.cut} size={c} color={colors.lip} pin={[0, lip, 0, 0]} /> : null}
    <CutFill cut={skin.cut} size={c} color={edge} pin={[0, 0, 0, lip]} />
    <CutFill cut={skin.cut} size={c - e * 0.6} color={face} pin={[e, e, e, lip + e]} />
    <RuneView gap={gap} grow={1}>
      {title === undefined ? null : <Tab text={title} />}
      {children}
    </RuneView>
  </RuneView>;
}

/** A short label on an accent strip: a plate's title, a section's name, a wave number. */
export function Tab({ text, color, ink }: { text: Live<string>; color?: RuneColor; ink?: RuneColor }) {
  const skin = useGameSkin();
  const fill = color ?? skin.colors.accent, h = 22;
  return <RuneView layout="row" height={h} items="center" padding={[0, h * 0.55, 0, h * 0.55]}>
    <StripFill ends={skin.ends} cap={h * 0.45} color={fill} pin={[0, 0, 0, 0]} />
    <RuneLabel value={bind(() => skinLabel(skin, readLive(text)))} family={skin.fonts.display} size={13} tracking={skin.labelTracking} color={ink ?? skin.colors.accentInk} />
  </RuneView>;
}

/** The key or pad button that triggers something, drawn as a little keycap with depth. */
export function KeyCap({ keyName, size = 20 }: { keyName: string; size?: number }) {
  const skin = useGameSkin(), lip = Math.max(2, Math.round(size / 8));
  return <RuneView minWidth={size} height={size + lip} padding={[0, 5, lip, 5]} items="center" justify="center">
    <RuneView pin={[0, lip, 0, 0]} fill={skin.colors.lip} radius={3} />
    <RuneView pin={[0, 0, 0, lip]} fill={skin.colors.ink} radius={3} />
    <RuneLabel value={keyName} family={skin.fonts.display} size={Math.round(size * 0.6)} color={skin.colors.lip} />
  </RuneView>;
}

export type ButtonTone = "primary" | "secondary" | "danger" | "quiet";

export interface GameButtonProps extends Omit<RuneViewProps, "children" | "size" | "label"> {
  label: Live<string>;
  /** A second line under the label: a cost, a count, why it is locked. */
  detail?: Live<string>;
  icon?: string;
  /** The key the game binds to the same action, drawn as a keycap; the kit draws it, the game's input binds it. */
  keyName?: string;
  tone?: ButtonTone;
  /** `lg` is a menu's main verb; `sm` a HUD chip. */
  size?: "sm" | "md" | "lg";
  run?: () => void;
  command?: { name: string; input?: unknown };
  /** The cue it plays when pressed; `deny` when disabled. Default `confirm` for primary, else `click`. */
  cue?: UiCue;
}

/**
 * A button with weight: a shaped face on a solid lip, the skin's display face for its label, a
 * keycap for its key, a lift on hover, a thunk when pressed and a sound for both. A disabled button
 * reads as locked and plays `deny` instead of doing nothing.
 */
export function GameButton({ label, detail, icon, keyName, tone = "secondary", size = "md", run, command, cue, disabled, ...view }: GameButtonProps) {
  const skin = useGameSkin(), { colors } = skin, play = useUiCue();
  const [hover, setHover] = useState(false);
  const [, setPresses] = useState(0);
  const pressed = useMemo(() => ({ count: 0 }), []);
  const thunk = useMemo(() => popScale(() => pressed.count, -0.06, 160), [pressed]);
  const locked = disabled === true || (disabled !== undefined && typeof disabled !== "boolean" && readLive(disabled));
  const h = size === "lg" ? 52 : size === "sm" ? 32 : 42;
  const lip = tone === "quiet" ? 0 : Math.max(2, Math.round(skin.lip * (size === "sm" ? 0.6 : 1)));
  const base = locked ? colors.track : tone === "primary" ? colors.accent : tone === "danger" ? colors.bad : tone === "quiet" ? "#00000000" : colors.button;
  const ink = locked ? colors.inkDim : tone === "primary" ? colors.accentInk : tone === "danger" ? colors.ink : tone === "quiet" ? colors.ink : colors.buttonInk;
  const cap = h * 0.32;
  return <RuneAction {...view} label={readLive(label)} {...(command === undefined ? {} : locked ? {} : { command })}
    run={() => { pressed.count += 1; setPresses(pressed.count); play(locked ? "deny" : cue ?? (tone === "primary" ? "confirm" : "click")); if (!locked) run?.(); }}
    onHover={inside => { setHover(inside); if (inside && !locked) play("hover"); }}
    layout="row" gap={8} items="center" justify="center" minHeight={h + lip} padding={[0, cap + 14, lip, cap + 14]} scale={thunk}>
    {lip > 0 ? <StripFill ends={skin.ends} cap={cap} color={colors.lip} pin={[0, lip, 0, 0]} /> : null}
    <StripFill ends={skin.ends} cap={cap} color={hover && !locked && tone !== "quiet" ? lighten(base) : base} pin={[0, hover && !locked ? 0 : 1, 0, lip + (hover && !locked ? 1 : 0)]} />
    {tone === "quiet" && hover ? <RuneView pin={[cap, h - 4, cap, lip + 2]} fill={colors.accent} /> : null}
    {icon === undefined ? null : <RuneGlyph artwork={icon} size={Math.round(h * 0.45)} color={ink} />}
    <RuneView gap={0} items="center">
      <RuneLabel value={bind(() => skinLabel(skin, readLive(label)))} family={skin.fonts.display} size={size === "lg" ? 24 : size === "sm" ? 14 : 18} tracking={skin.labelTracking * 0.5} color={ink} />
      {detail === undefined ? null : <RuneLabel value={detail} family={skin.fonts.body} size={size === "sm" ? 11 : 12} color={ink} opacity={0.85} />}
    </RuneView>
    {keyName === undefined ? null : <KeyCap keyName={keyName} size={size === "sm" ? 16 : 20} />}
  </RuneAction>;
}

function lighten(hex: RuneColor): RuneColor {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
  if (m === null) return hex;
  const n = parseInt(m[1]!, 16);
  const ch = (shift: number) => Math.min(255, Math.round(((n >> shift) & 255) * 1.12 + 14)).toString(16).padStart(2, "0");
  return `#${ch(16)}${ch(8)}${ch(0)}${m[2] ?? ""}`;
}

export interface FramedMeterProps {
  value: () => number;
  max: () => number;
  /** The fill colour, or one picked from the fraction (red when low). */
  color: RuneColor | ((fraction: number) => RuneColor);
  label?: string;
  /** SVG artwork in the meter's icon cap. */
  icon?: string;
  width?: number;
  height?: number;
  /** Divide the bar into this many cells, like hearts or ammo; 0 or 1 draws one bar. */
  segments?: number;
  /** Draw `value / max` on the bar; a function formats it. */
  numbers?: boolean | ((value: number, max: number) => string);
}

/**
 * A bar in a frame with an icon cap: a lag fill that drains behind the live fill so a loss reads,
 * optional cells, and the number set on the bar in the display face. Bind it to the game's getters;
 * it never re-renders for a value change.
 */
export function FramedMeter({ value, max, color, label, icon, width = 220, height = 16, segments = 0, numbers = false }: FramedMeterProps) {
  const skin = useGameSkin(), { colors } = skin;
  const fraction = () => fillFraction(value(), max());
  const lag = useMemo(() => runeTween(fraction, 650), [value, max]);
  const fill = typeof color === "string" ? color : bind(() => color(fraction()));
  const frame = 3, capSize = height + frame * 2 + 8;
  const text = numbers === false ? undefined : bind(() => typeof numbers === "function" ? numbers(value(), max()) : `${Math.ceil(value())} / ${Math.round(max())}`);
  return <RuneView gap={3} width={width}>
    {label === undefined ? null : <RuneLabel value={skinLabel(skin, label)} family={skin.fonts.display} size={11} tracking={skin.labelTracking} color={colors.inkDim} />}
    <RuneView layout="row" items="center">
      {icon === undefined ? null : <RuneView width={capSize} height={capSize} items="center" justify="center" padding={0}>
        <CutFill cut={skin.cut === "square" ? "square" : "chamfer"} size={capSize * 0.28} color={colors.edge} pin={[0, 0, 0, 0]} />
        <CutFill cut={skin.cut === "square" ? "square" : "chamfer"} size={capSize * 0.24} color={colors.lip} pin={[2, 2, 2, 2]} />
        <RuneGlyph artwork={icon} size={Math.round(capSize * 0.58)} color={fill} />
      </RuneView>}
      <RuneView grow={1} height={height + frame * 2} padding={frame} x={icon === undefined ? 0 : -2}>
        <StripFill ends={skin.ends === "flat" ? "flat" : "slant"} cap={(height + frame * 2) * 0.4} color={colors.edge} pin={[0, 0, 0, 0]} />
        <RuneView height={height} width={FULL} clip fill={colors.track} x={0}>
          <RuneView pin={[0, 0, null, 0]} width={bind(() => ({ fraction: Math.max(readLive(lag), fraction()) }))} fill={colors.ink} opacity={0.55} />
          <RuneView pin={[0, 0, null, 0]} width={bind(() => ({ fraction: fraction() }))} fill={fill} />
          <RuneView pin={[0, 0, 0, null]} height={Math.max(2, Math.round(height * 0.3))} fill="#ffffff" opacity={0.22} />
          {segments > 1 ? <RuneView pin={[0, 0, 0, 0]} layout="row" justify="between">
            {Array.from({ length: segments + 1 }, () => <RuneView width={2} height={height} fill={colors.edge} />)}
          </RuneView> : null}
        </RuneView>
      </RuneView>
      {text === undefined ? null : <RuneLabel value={text} family={skin.fonts.numeric ?? skin.fonts.display} size={Math.max(12, height)} color={colors.ink} padding={[0, 0, 0, 6]} />}
    </RuneView>
  </RuneView>;
}

export interface DialProps {
  value: () => number;
  max: () => number;
  color: RuneColor | ((fraction: number) => RuneColor);
  /** Diameter in points. */
  size?: number;
  /** How much of a turn the gauge sweeps: 0.75 a speedometer, 1 a full ring for a timer. */
  sweep?: number;
  /** Ring thickness as a fraction of the radius. */
  thickness?: number;
  /** The big number in the middle; defaults to the rounded value. */
  readout?: (value: number, max: number) => string;
  label?: string;
}

/** A radial gauge: a ring track, a live arc, the number in its hub and an optional label under it. */
export function Dial({ value, max, color, size = 72, sweep = 0.75, thickness = 0.26, readout, label }: DialProps) {
  const skin = useGameSkin(), { colors } = skin;
  const from = sweep >= 1 ? 0 : 0.5 + (1 - sweep) / 2;
  const outer = 1, inner = 1 - thickness;
  const fill = typeof color === "string" ? color : bind(() => color(fillFraction(value(), max())));
  return <RuneView width={size} height={size} items="center" justify="center">
    <RuneView pin={[0, 0, 0, 0]} fill={colors.lip} radius={size / 2} />
    <RuneView pin={[2, 2, 2, 2]} fill={colors.track} shape={unitShape(arcBand(from, from + sweep, inner - 0.04, outer))} />
    <RuneView pin={[2, 2, 2, 2]} fill={fill} shape={bind(() => unitShape(arcBand(from, from + sweep * fillFraction(value(), max()), inner, outer - 0.04)))} />
    <RuneView items="center" gap={0}>
      <RuneLabel value={bind(() => readout === undefined ? String(Math.round(value())) : readout(value(), max()))} family={skin.fonts.numeric ?? skin.fonts.display} size={Math.round(size * 0.3)} color={colors.ink} />
      {label === undefined ? null : <RuneLabel value={skinLabel(skin, label)} family={skin.fonts.display} size={Math.max(9, Math.round(size * 0.13))} tracking={skin.labelTracking * 0.6} color={colors.inkDim} />}
    </RuneView>
  </RuneView>;
}

/** A row of `count` pips with the first `filled()` lit: lives, stars, a short objective's progress. */
export function Pips({ count, filled, color, size = 10 }: { count: number; filled: () => number; color?: RuneColor; size?: number }) {
  const skin = useGameSkin(), lit = color ?? skin.colors.accent;
  return <RuneView layout="row" gap={Math.max(3, Math.round(size / 3))}>
    {Array.from({ length: count }, (_, i) => <RuneView width={size} height={size} fill={bind(() => i < filled() ? lit : skin.colors.track)}
      shape={unitShape(skin.cut === "square" ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]])} />)}
  </RuneView>;
}

/**
 * A printed slip: paper with bitten corners, an optional `stub` torn off by a perforation (a price,
 * a number, a time), and an optional `stamp` across it. Hire slips, wave tickets, receipts, orders.
 */
export function Ticket({ stub, stamp, children, width, run, disabled, ...view }: Omit<RuneViewProps, "padding"> & { stub?: ReactNode; stamp?: { text: string; color?: RuneColor }; run?: () => void }) {
  const skin = useGameSkin(), { colors } = skin, play = useUiCue();
  const bite = 7, lip = Math.max(2, Math.round(skin.lip * 0.6));
  const body = <>
    <CutFill cut="notch" size={bite} color={colors.lip} pin={[0, lip, 0, 0]} />
    <CutFill cut="notch" size={bite} color={colors.paper} pin={[0, 0, 0, lip]} />
    {stub === undefined ? null : <RuneView padding={[8, 8, 8, 10]} items="center" justify="center" minWidth={48}>{stub}</RuneView>}
    {stub === undefined ? null : <RuneView justify="between" padding={[4, 0, 4, 0]}>
      {Array.from({ length: 7 }, () => <RuneView width={2} height={3} fill={colors.paperInk} opacity={0.45} />)}
    </RuneView>}
    <RuneView grow={1} gap={4} padding={[8, 10, 8, stub === undefined ? 12 : 8]}>{children}</RuneView>
    {stamp === undefined ? null : <RuneView pin={[null, 4, 6, null]}><Stamp text={stamp.text} {...(stamp.color === undefined ? {} : { color: stamp.color })} /></RuneView>}
  </>;
  const locked = disabled === true;
  const frame = { ...view, ...(width === undefined ? {} : { width }), layout: "row" as const, items: "stretch" as const, padding: [0, 0, lip, 0] as const, color: colors.paperInk, ...(locked ? { opacity: 0.72 } : {}) };
  if (run === undefined) return <RuneView {...frame}>{body}</RuneView>;
  return <RuneAction {...frame} run={() => { play(locked ? "deny" : "click"); if (!locked) run(); }} onHover={inside => { if (inside && !locked) play("hover"); }}
    {...(disabled === undefined ? {} : { disabled })}>{body}</RuneAction>;
}

/** Ink stamped on a slip or plate: framed display capitals in one colour, like SOLD, PAID, UNION, CLEARED. */
export function Stamp({ text, color, size = 13 }: { text: Live<string>; color?: RuneColor; size?: number }) {
  const skin = useGameSkin(), ink = color ?? skin.colors.bad;
  return <RuneView border={{ width: 2, color: ink }} padding={2} opacity={0.88}>
    <RuneView border={{ width: 1, color: ink }} padding={[1, 6, 1, 6]}>
      <RuneLabel value={bind(() => readLive(text).toUpperCase())} family={skin.fonts.display} size={size} tracking={1.5} color={ink} />
    </RuneView>
  </RuneView>;
}

/** An icon and a big number that counts to its new value and pops when it changes: money, score, ammo. */
export function Readout({ value, format = n => String(Math.round(n)), icon, iconColor, label, size = 28 }: { value: () => number; format?: (value: number) => string; icon?: string; iconColor?: RuneColor; label?: string; size?: number }) {
  const skin = useGameSkin();
  const shown = useMemo(() => runeTween(value, 420), [value]);
  const scale = useMemo(() => popScale(value), [value]);
  return <RuneView layout="row" gap={6} items="center">
    {icon === undefined ? null : <RuneGlyph artwork={icon} size={Math.round(size * 0.9)} color={iconColor ?? skin.colors.accent} scale={scale} />}
    <RuneView gap={0}>
      {label === undefined ? null : <RuneLabel value={skinLabel(skin, label)} family={skin.fonts.display} size={10} tracking={skin.labelTracking} color={skin.colors.inkDim} />}
      <RuneLabel value={bind(() => format(readLive(shown)))} family={skin.fonts.numeric ?? skin.fonts.display} size={size} color={skin.colors.ink} scale={scale} />
    </RuneView>
  </RuneView>;
}

/**
 * A ribbon across the screen for the moments that matter: a wave starting, night falling, a level
 * cleared. `sub` is one short line under it. Mount it from a transient record so it leaves on its own.
 */
export function Banner({ text, sub, tone = "accent" }: { text: Live<string>; sub?: Live<string>; tone?: "accent" | "bad" | "good" }) {
  const skin = useGameSkin(), { colors } = skin;
  const fill = tone === "bad" ? colors.bad : tone === "good" ? colors.good : colors.accent;
  const ink = tone === "accent" ? colors.accentInk : colors.ink;
  const h = 58, lip = Math.max(3, skin.lip), cap = 30;
  return <RuneView items="center" gap={4} role="status" label={readLive(text)}>
    <RuneView layout="row" items="center" justify="center" minHeight={h + lip} padding={[0, cap + 18, lip, cap + 18]}>
      <StripFill ends="swallow" cap={cap} color={colors.lip} pin={[0, lip, 0, 0]} />
      <StripFill ends="swallow" cap={cap} color={fill} pin={[0, 0, 0, lip]} />
      <RuneView pin={[cap * 0.6, 6, cap * 0.6, lip + 6]} border={{ width: 2, color: ink }} opacity={0.35} />
      <RuneLabel value={bind(() => readLive(text).toUpperCase())} family={skin.fonts.display} size={34} tracking={2} color={ink} />
    </RuneView>
    {sub === undefined ? null : <RuneView fill={colors.lip} padding={[3, 12, 3, 12]}><RuneLabel value={sub} family={skin.fonts.body} size={14} color={colors.ink} /></RuneView>}
  </RuneView>;
}

/**
 * A label that lives in the world: a small plate with a pointer, pinned over an entity or a point
 * through the root's `project`. `width` and `height` (the plate's, without the pointer) seat the
 * pointer's tip on the target.
 */
export function WorldTag({ entity, position, offset, width, height = 34, children, tone = "face" }: { entity?: string; position?: readonly [number, number, number]; offset?: readonly [number, number, number]; width: number; height?: number; children?: ReactNode; tone?: "face" | "accent" | "paper" }) {
  const skin = useGameSkin(), { colors } = skin;
  const face = tone === "accent" ? colors.accent : tone === "paper" ? colors.paper : colors.face;
  const target = { ...(entity === undefined ? {} : { entity }), ...(position === undefined ? {} : { position }), ...(offset === undefined ? {} : { offset }) };
  return <RuneWorldAnchor {...target}>
    <RuneView width={width} height={height + 8} x={-width / 2} y={-(height + 8)} items="center" justify="end">
      <RuneView width={FULL} padding={[5, 8, 5, 8]} items="center" gap={2} color={tone === "paper" ? colors.paperInk : tone === "accent" ? colors.accentInk : colors.ink}>
        <RuneView pin={[0, 0, 0, 0]} fill={colors.edge} radius={2} />
        <RuneView pin={[2, 2, 2, 2]} fill={face} radius={1} />
        {children}
      </RuneView>
      <RuneView width={14} height={8} fill={colors.edge} shape={unitShape([[0, 0], [1, 0], [0.5, 1]])} />
    </RuneView>
  </RuneWorldAnchor>;
}
