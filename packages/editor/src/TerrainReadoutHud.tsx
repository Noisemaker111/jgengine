/** @jsxImportSource @jgengine/core/ui/jsx */
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import type { ViewportOverlayInsets } from "./shell/ViewportOverlays";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import type { TerrainReadoutStore } from "./terrainReadoutStore";
import { useStoreSelector } from "./useStoreSelector";

function fmt(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

function signed(value: number): string {
  const text = fmt(value);
  return value > 0 ? `+${text}` : text;
}

/**
 * The measurable terrain-readability legend: cursor elevation and delta from the `y = 0` reference,
 * plus the region's min/max/mean relief and the active contour interval. Reads live measurements from
 * the readout store the {@link TerrainReadout} overlay publishes; renders nothing until shown.
 */
export function TerrainReadoutHud({ readout, insets }: { readout: TerrainReadoutStore; insets: ViewportOverlayInsets }) {
  const { width } = useRuneViewport();
  const cursor = useStoreSelector(readout, (s) => s.cursor);
  const summary = useStoreSelector(readout, (s) => s.summary);
  const interval = useStoreSelector(readout, (s) => s.interval);

  const rows: [string, string][] = [
    ["Cursor", cursor === null ? "—" : `${fmt(cursor.height)} (${signed(cursor.delta)})`],
  ];
  if (summary !== null) rows.push(
    ["Min / max", `${fmt(summary.min)} / ${fmt(summary.max)}`],
    ["Mean / relief", `${fmt(summary.mean)} / ${fmt(summary.range)}`],
    ["Contour", interval > 0 ? `${fmt(interval)} m` : "Flat"],
  );
  const available = width - (insets.left ?? 0) - (insets.right ?? 0);
  if (available < 195) return null;
  return <RuneView pin={[null, null, (insets.right ?? 0) + 10, (insets.bottom ?? 0) + (width < 768 ? 44 : 10)]} width={Math.min(193, available - 20)}
    padding={8} gap={3} mono size={10} fill="#0d0f13e8" border={{ width: 1, color: "#ffffff14" }} radius={6}>
    <RuneLabel value="Elevation" weight={650} color="#b7c0ce" />
    {rows.map(([label, value]) => <RuneView key={label} layout="row" justify="between" gap={8}>
      <RuneLabel value={label} color="#b7c0ce" /><RuneLabel value={value} />
    </RuneView>)}
    {summary === null ? <RuneLabel value="No terrain sampled" color="#b7c0ce" /> : null}
  </RuneView>;
}
