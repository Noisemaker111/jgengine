/** @jsxImportSource @jgengine/core/ui/jsx */
import { memo, useMemo, useState } from "@jgengine/core/ui/jsx";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { bind } from "@jgengine/core/ui/rune/primitives";
import { RuneAction, RuneLabel, RuneView, type RuneActionProps } from "@jgengine/core/ui/rune/primitives.view";

import type { EditorDocument } from "@jgengine/core/editor/index";

import { classifyEditorPerf } from "../perfPill";
import type { EditorHostApi } from "../session";
import { getCameraTelemetry } from "./cameraTelemetry";
import { formatTriangles, usePerfSample } from "./StatusBar";

export type ViewportOverlayInsets = { left?: number; top?: number; right?: number; bottom?: number };

const MARGIN = 10;
const PERF_WIDTH = 144;
const CARD = {
  radius: 7,
  border: { width: 1, color: "#ffffff19" },
  fill: "#0e1014e0",
  shadow: { y: 4, blur: 12, color: "#00000066" },
};
const MUTED = "#9ca9b9";
const TEXT = "#d4dce7";

/** Top-left readout of the in-canvas performance probe, with no rows until it reports. */
export const PerformanceOverlay = memo(function PerformanceOverlay({ api, insets, availableWidth = Infinity }: {
  api: EditorHostApi; insets?: ViewportOverlayInsets; availableWidth?: number;
}) {
  const perf = usePerfSample(api);
  if (perf === null) return null;
  const tone = classifyEditorPerf(perf);
  const stale = tone === "idle" && perf.drawCalls === 0;
  const rows: [string, string][] = [
    ["FPS", tone === "idle" ? "idle" : perf.fps.toFixed(0)],
    ["Frame", stale ? "—" : `${perf.frameMs.toFixed(2)} ms`],
    ["Draw calls", stale ? "—" : String(perf.drawCalls)],
    ["Tris", stale ? "—" : formatTriangles(perf.triangles)],
  ];
  if (perf.authoringMs !== undefined && perf.authoringMs > 0) {
    rows.push(["Authoring", `${perf.authoringMs.toFixed(1)} ms`]);
  }
  if (availableWidth < MARGIN + PERF_WIDTH) return null;
  return (
    <RuneView pin={[(insets?.left ?? 0) + MARGIN, (insets?.top ?? 0) + MARGIN, null, null]}
      width={PERF_WIDTH} padding={8} gap={2} {...CARD} label="Viewport performance">
      {rows.map(([label, value]) => (
        <RuneView key={label} layout="row" justify="between" gap={4}>
          <RuneLabel value={label} size={10} color={MUTED} />
          <RuneLabel value={value} size={10} mono color={label === "FPS"
            ? tone === "busy" ? "#fda4af" : tone === "healthy" ? "#6ee7b7" : MUTED
            : TEXT} />
        </RuneView>
      ))}
    </RuneView>
  );
});

const AXES = [
  ["X", "#f87171", "rightX", "upX", "forwardX"],
  ["Y", "#4ade80", "rightY", "upY", "forwardY"],
  ["Z", "#60a5fa", "rightZ", "upZ", "forwardZ"],
] as const;
const WIDGET_SIZE = 84;
const CENTER = WIDGET_SIZE / 2;
const RADIUS = 30;

/** Bottom-left camera basis; slot bindings keep updates off the editor's render path. */
export const OrientationWidget = memo(function OrientationWidget({ insets, availableWidth = Infinity }: {
  insets?: ViewportOverlayInsets; availableWidth?: number;
}) {
  const telemetry = getCameraTelemetry();
  const { width } = useRuneViewport();
  if (availableWidth < MARGIN + WIDGET_SIZE + 12) return null;
  return (
    <RuneView pin={[(insets?.left ?? 0) + MARGIN, null, null, (insets?.bottom ?? 0) + (width < 768 ? 44 : MARGIN)]}
      width={WIDGET_SIZE + 12} items="center" padding={6} {...CARD} label="Camera orientation axes">
      <RuneView width={WIDGET_SIZE} height={WIDGET_SIZE}>
        <RuneView pin={[9, 9, null, null]} width={66} height={66} radius={33} fill="#ffffff05"
          border={{ width: 1, color: "#ffffff12" }} />
        {AXES.map(([axis, color, right, up, depth]) => (
          <RuneView key={axis} pin={[0, 0, 0, 0]} opacity={bind(() => telemetry[depth] < 0 ? 1 : 0.45)}>
            <RuneView pin={[0, 0, 0, 0]} fill={color} shape={bind(() => {
              const sx = telemetry[right], sy = -telemetry[up];
              const x = CENTER + sx * RADIUS, y = CENTER + sy * RADIUS;
              const length = Math.hypot(sx, sy) || 1;
              const nx = -sy * 0.75 / length, ny = sx * 0.75 / length;
              return { viewBox: [WIDGET_SIZE, WIDGET_SIZE], points: [
                [CENTER + nx, CENTER + ny], [x + nx, y + ny], [x - nx, y - ny], [CENTER - nx, CENTER - ny],
              ] };
            })} />
            <RuneView pin={[CENTER - 2.5, CENTER - 2.5, null, null]} width={5} height={5} radius={2.5} fill={color}
              x={bind(() => telemetry[right] * RADIUS)} y={bind(() => -telemetry[up] * RADIUS)} />
            <RuneLabel pin={[CENTER - 5, CENTER - 5, null, null]} width={10} height={10} align="center" size={8} color={color}
              x={bind(() => telemetry[right] * (RADIUS + 8))} y={bind(() => -telemetry[up] * (RADIUS + 8))}>{axis}</RuneLabel>
          </RuneView>
        ))}
      </RuneView>
      <RuneLabel value={bind(() => {
        const az = ((telemetry.azimuth * 180) / Math.PI + 360) % 360;
        const el = (telemetry.elevation * 180) / Math.PI;
        return `${az.toFixed(0)}° / ${el.toFixed(0)}°`;
      })} width={WIDGET_SIZE} height={12} align="center" size={9} mono color={MUTED} />
    </RuneView>
  );
});

function OverviewAction(props: RuneActionProps) {
  return <RuneAction height={24} items="center" justify="center" radius={4} fill="#191d24" hover="#282e39"
    border={{ width: 1, color: "#ffffff18" }} color={TEXT} size={10} {...props} />;
}

/** Top-right scene overview with authored counts, minimap bake, and camera actions. */
export function ViewportUtilityPanel({ document, api, selectionCount, insets }: {
  document: EditorDocument;
  api: EditorHostApi;
  selectionCount: number;
  insets?: ViewportOverlayInsets;
}) {
  const { width, height } = useRuneViewport();
  const [open, setOpen] = useState(() => width >= 600);
  const [bakeBusy, setBakeBusy] = useState(false);
  const [bakeError, setBakeError] = useState<string | null>(null);
  const counts = useMemo(() => {
    const byKind = new Map<string, number>();
    const bump = (kind: string) => byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    for (const marker of document.markers) bump(marker.kind);
    for (const volume of document.volumes) bump(volume.kind);
    for (const path of document.paths) bump(path.kind);
    for (let index = 0; index < document.annotations.length; index += 1) bump("note");
    return [...byKind.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [document]);

  const minimap = document.minimap;
  const bake = () => {
    setBakeBusy(true);
    setBakeError(null);
    requestAnimationFrame(() => {
      const result = api.handle({ method: "bake_minimap", resolution: 128 });
      setBakeBusy(false);
      if (!result.ok) setBakeError(result.error ?? "bake failed");
    });
  };
  const innerWidth = width - (insets?.left ?? 0) - (insets?.right ?? 0);
  const stacked = innerWidth < PERF_WIDTH + 148 + 3 * MARGIN;
  const top = (insets?.top ?? 0) + MARGIN + (stacked ? 94 : 0);
  const panelWidth = Math.max(0, Math.min(192, innerWidth - (stacked ? 2 * MARGIN : PERF_WIDTH + 3 * MARGIN)));
  const bodyHeight = Math.max(0, Math.min(282, height - top - (insets?.bottom ?? 0) - MARGIN - 28));
  const contentHeight = 194 + Math.max(1, counts.length) * 14 + (bakeError === null ? 0 : 24);

  return (
    <RuneView pin={[null, top, (insets?.right ?? 0) + MARGIN, null]} width={panelWidth} {...CARD} clip>
      <RuneAction run={() => setOpen((value) => !value)} label={open ? "Collapse scene overview" : "Expand scene overview"}
        layout="row" height={28} padding={[0, 8, 0, 8]} width={{ fraction: 1 }} items="center" justify="between"
        hover="#ffffff12" color={MUTED}>
        <RuneLabel size={10} weight={700}>SCENE OVERVIEW</RuneLabel>
        <RuneLabel value={open ? "−" : "+"} size={12} />
      </RuneAction>
      {open && bodyHeight > 0 ? (
        <RuneView scroll height={Math.min(bodyHeight, contentHeight)} width={{ fraction: 1 }} padding={8} gap={6}>
          <RuneView height={112} width={{ fraction: 1 }} radius={5} clip border={CARD.border} fill="#0a0c10"
            items="center" justify="center"
            {...(minimap === undefined ? {} : { image: minimap.background, fit: "cover", label: "Baked scene minimap" })}>
            {minimap === undefined ? <RuneLabel size={10} color={MUTED} align="center">No minimap baked yet</RuneLabel> : null}
          </RuneView>
          <OverviewAction run={bake} disabled={bakeBusy} width={{ fraction: 1 }}>
            {bakeBusy ? "Baking…" : minimap === undefined ? "Bake minimap" : "Rebake minimap"}
          </OverviewAction>
          {bakeError === null ? null : <RuneLabel value={bakeError} width={{ fraction: 1 }} size={10} color="#fda4af" />}
          <RuneView gap={1}>
            {counts.length === 0 ? <RuneLabel size={10} color={MUTED}>No authored objects yet.</RuneLabel> :
              counts.map(([kind, count]) => (
                <RuneView key={kind} layout="row" justify="between" gap={5}>
                  <RuneLabel value={kind} grow={1} shrink minWidth={0} size={10} color={MUTED} clip />
                  <RuneLabel value={String(count)} size={10} mono color={TEXT} />
                </RuneView>
              ))}
          </RuneView>
          <RuneView layout="row" gap={4} width={{ fraction: 1 }}>
            <OverviewAction grow={1} run={() => api.handle({ method: "camera_frame" })}>Frame all</OverviewAction>
            <OverviewAction grow={1} disabled={selectionCount === 0} run={() => {
              const id = api.getSession().getState().selection[0];
              if (id !== undefined) api.handle({ method: "camera_goto", id });
            }}>Frame selection</OverviewAction>
          </RuneView>
        </RuneView>
      ) : null}
    </RuneView>
  );
}
