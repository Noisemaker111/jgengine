/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useState } from "@jgengine/core/ui/jsx";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { classifyEditorPerf } from "../perfPill";
import type { EditorHostApi, EditorPerfSample } from "../session";
import type { PerfHistoryStore } from "./perfHistory";
import { STATUS_BAR_HEIGHT, editorRuneTheme } from "./runeChrome";

const C = editorRuneTheme.colors;

const PERF_POLL_MS = 500;

/** Shared editor-host perf poll: samples on an interval and feeds the profiler history. */
export function usePerfSample(api: EditorHostApi, history?: PerfHistoryStore): EditorPerfSample | null {
  const [sample, setSample] = useState<EditorPerfSample | null>(null);
  useEffect(() => {
    const timer = setInterval(() => {
      const next = api.getPerf();
      setSample(previous => previous !== null && !previous.active && previous.drawCalls === 0 &&
        next !== null && !next.active && next.drawCalls === 0 ? previous : next);
      if (next !== null && history !== undefined) history.push(next);
    }, PERF_POLL_MS);
    return () => clearInterval(timer);
  }, [api, history]);
  return sample;
}

/** Compact triangle-count formatting (1.2M / 340k). */
export function formatTriangles(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(0)}k`;
  return String(count);
}

const PERF_TONE_COLOR = { idle: C.muted, healthy: C.green, busy: C.rose };

/**
 * Bottom status strip: readiness, scene stats, live perf pill, autosave state, and camera hints.
 * Owns its own perf poll (and the profiler history feed) so the 500ms tick never rerenders the shell.
 */
export function StatusBar({
  api,
  history,
  objects,
  foliage,
  selectionCount,
  autosave,
}: {
  api: EditorHostApi;
  history: PerfHistoryStore;
  objects: number;
  foliage: number;
  selectionCount: number;
  autosave: boolean;
}) {
  const perf = usePerfSample(api, history);
  const tone = perf === null ? "idle" : classifyEditorPerf(perf);
  const { width } = useRuneViewport();
  const compact = width < 520;
  const fps = perf === null || tone === "idle" ? "idle" : `${perf.fps.toFixed(0)} fps`;
  const autosaveLabel = autosave ? "on" : "off";
  return (
    <RuneView pin={[0, null, 0, 0]} variant="strip" height={STATUS_BAR_HEIGHT} layout="row" items="center" role="status" drag
      gap={compact ? 5 : 10} padding={compact ? [0, 4, 0, 4] : [0, 9, 0, 9]} clip
      size={compact ? 9 : 10} color={C.muted}>
      <RuneView layout="row" items="center" gap={4} color={C.subtle} shrink={false}>
        <RuneView width={6} height={6} radius={3} fill={tone === "busy" ? C.rose : C.green} />
        <RuneLabel value="Ready" />
      </RuneView>
      <RuneView layout="row" items="center" gap={compact ? 5 : 10} minWidth={0} shrink clip>
        <RuneLabel height={12} clip value={`${objects} ${compact ? "obj" : "objects"}`}
          tooltip={`${objects} objects`} mono shrink={false} />
        {foliage > 0 ? <RuneLabel height={12} clip value={`≈${formatTriangles(foliage)} foliage`} mono shrink={false} /> : null}
        {selectionCount > 0 ? <RuneLabel height={12} clip
          value={`${selectionCount} ${compact ? "sel" : "selected"}`} tooltip={`${selectionCount} selected`}
          color={C.cyan} mono shrink={false} /> : null}
        {perf === null ? null : (
          <RuneLabel height={12} clip
            value={tone === "idle" && perf.drawCalls === 0 ? fps
              : compact ? `${fps} · ${perf.drawCalls}d · ${formatTriangles(perf.triangles)}t`
                : `${fps} · ${perf.drawCalls} draws · ${formatTriangles(perf.triangles)} tris`}
            tooltip={`${fps} · ${perf.drawCalls} draws · ${formatTriangles(perf.triangles)} tris`}
            color={PERF_TONE_COLOR[tone]} mono shrink={false}
          />
        )}
      </RuneView>
      <RuneView grow={1} minWidth={0} items="end">
        {width >= 1024 ? <RuneLabel value="RMB orbit · MMB pan · W/E/R gizmo · F frame · ? shortcuts" /> : null}
      </RuneView>
      <RuneView layout="row" items="center" gap={4} shrink={false} tooltip={`Draft autosave ${autosaveLabel}`}>
        <RuneLabel value={compact ? "Autosave" : "Draft autosave"} />
        <RuneLabel value={autosaveLabel} color={autosave ? C.green : C.muted} />
      </RuneView>
    </RuneView>
  );
}
