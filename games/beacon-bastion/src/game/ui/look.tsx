/** @jsxImportSource @jgengine/core/ui/jsx */
import type { ReactNode } from "@jgengine/core/ui/jsx";
import { resolveAssetBaseUrl } from "@jgengine/core/assets/assetBase";
import { RuneGlyph, RuneLabel, RuneView, type RuneLabelProps, type RuneViewProps } from "@jgengine/core/ui/rune/primitives.view";
import { registerNativeRuneFont } from "@jgengine/core/ui/rune/nativeSurface.view";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { readLive, type Live } from "@jgengine/core/ui/liveValue";
import { bind } from "@jgengine/core/ui/rune/primitives";
import { Plate } from "@jgengine/core/ui/game/parts.view";
import type { GameSkin } from "@jgengine/core/ui/game/skin";

import { DND_FONTS } from "../../art/look";
import { GLYPHS, type GlyphName } from "./glyphs";

for (const face of [DND_FONTS.display, DND_FONTS.body]) registerNativeRuneFont(resolveAssetBaseUrl(face.src));

/**
 * Do Not Disturb's one look: the diner's teal enamel signs with a cream rim, tomato-red buttons,
 * the hot-pink DO NOT DISTURB door hanger as the one thing to press, and receipt-paper hire slips.
 * Bungee on every sign and number, Baloo 2 for the few sentences.
 */
export const DND_SKIN: GameSkin = {
  fonts: { display: DND_FONTS.display.family, body: DND_FONTS.body.family },
  colors: {
    ink: "#fff6e6", inkDim: "#d9ccb0", face: "#1f5c5a", edge: "#f3dfb0", lip: "#0e2a29",
    accent: "#f0407a", accentInk: "#fff6e8", button: "#e4573f", buttonInk: "#fff6e6",
    good: "#8fe07a", warn: "#ffc24a", bad: "#ff5a6a", track: "#123634", paper: "#fff4d2", paperInk: "#3a2614",
  },
  cut: "chamfer", corner: 10, edge: 3, lip: 5, ends: "slant", labelTracking: 1.2,
  motion: { duration: 180, distance: 12, bounce: 0.2 },
};

export const { ink: INK, inkDim: DIM, good: GOLD, bad: BLOOD, warn: WARN, accent: ACCENT, paperInk: PAPER_INK } = DND_SKIN.colors;
export const FIRE = "#ff7a4a";
export const FULL = { fraction: 1 } as const;

/** A glyph from the town's set as standalone SVG artwork, for the kit parts' `icon`. */
export function icon(name: GlyphName): string {
  return `<svg viewBox="0 0 24 24">${GLYPHS[name]}</svg>`;
}

export type TextProps = Omit<RuneLabelProps<string>, "value"> & { text?: Live<string> };

export function Text({ text, ...props }: TextProps) { return <RuneLabel {...props} {...(text === undefined ? {} : { value: text })} />; }
/** A sign label in the display face, tracked capitals. */
export function Label(props: TextProps) { return <Text textStyle="label" {...props} />; }
export function Heading(props: TextProps) { return <Text textStyle="heading" {...props} />; }
export function Row(props: RuneViewProps) { return <RuneView layout="row" gap={8} items="center" {...props} />; }

export function Glyph({ name, size = 16, color = INK }: { name: GlyphName; size?: number; color?: Live<string> }) {
  return <RuneGlyph artwork={GLYPHS[name]} size={size} color={color} />;
}

/**
 * The town's attention span as a mug of coffee: the steam rises as high as the town is focused and
 * the coffee is there while there is any focus left. A distracted town visibly goes cold.
 */
export function AttentionMug({ size = 48, strength }: { size?: number; strength: Live<number> }) {
  const focus = () => Math.max(0, Math.min(1, readLive(strength)));
  const scale = bind(() => 0.3 + focus() * 0.7), lit = bind(() => (focus() > 0.02 ? 1 : 0));
  return <RuneView width={size} height={size} items="center" justify="center">
    <RuneView pin={[0, 0, null, null]} width={size} height={size} items="center" justify="center" scale={scale} opacity={lit}>
      <Glyph name="steam" size={size} color="#f4f0ea" />
    </RuneView>
    <RuneView pin={[0, 0, null, null]} width={size} height={size} items="center" justify="center" opacity={lit}>
      <Glyph name="coffeeFill" size={size} color="#8a4a22" />
    </RuneView>
    <RuneView pin={[0, 0, null, null]} width={size} height={size} items="center" justify="center">
      <Glyph name="mug" size={size} color="#ffffff" />
    </RuneView>
  </RuneView>;
}

/** A full-screen board the street is shut out behind: a dark wash and one centred plate that scrolls. */
export function Overlay({ children, label, close, width = 640 }: { children: ReactNode; label: string; close?: () => void; width?: number }) {
  const viewport = useRuneViewport();
  return <RuneView anchor="fill" fill="#0b1014d8" modal {...(close === undefined ? {} : { onBack: close })}>
    <Plate anchor="center" width={Math.min(width, viewport.width - 20)} padding={viewport.width < 600 ? 10 : 16} label={label} role="dialog">
      <RuneView scroll maxHeight={viewport.height - 70} gap={10}>{children}</RuneView>
    </Plate>
  </RuneView>;
}

/** The viewport's class, read once per render for layout decisions that change structure. */
export function usePhone(): boolean { return useRuneViewport().width < 600; }
