/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef } from "@jgengine/core/ui/jsx";

import { devtools, LONG_FRAME_MS, type LongFrameEvent, type PhaseStats } from "@jgengine/core/devtools/devtools";
import type { GameContext } from "@jgengine/core/runtime/gameContext";

import type { FrameBreakdownSummary } from "./frameBreakdown";
import { ms, SectionLabel, PanelStatRow } from "./panelAtoms.view";
import { diagnose } from "./perfDiagnose.view";

const PHASE_BAR_BUDGET_MS = 16.7;

function FrameBars({ frames }: { frames: readonly number[] }) {
  return (
    <div style={{ display: "flex", height: "2.5rem", alignItems: "flex-end", gap: "1px" }}>
      {frames.map((frameMs, index) => (
        <div
          key={index}
          style={{ width: "0.25rem", borderRadius: "9999px", background: frameMs > LONG_FRAME_MS ? "#f87171" : "rgb(34 211 238 / 70%)", height: `${Math.min(100, (frameMs / (LONG_FRAME_MS * 2)) * 100)}%` }}
          title={`${frameMs.toFixed(1)}ms`}
        />
      ))}
    </div>
  );
}

function PhaseBars({ phases, avgSimMs }: { phases: readonly PhaseStats[]; avgSimMs: number }) {
  if (phases.length === 0) {
    return <div style={{ color: "#737373" }}>No phase samples yet.</div>;
  }
  const budget = Math.max(PHASE_BAR_BUDGET_MS, avgSimMs, ...phases.map((phase) => phase.avgMs));
  return (
    <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
      {phases.slice(0, 8).map((phase) => {
        const hot = phase.avgMs > 4 || phase.maxMs > 8;
        return (
          <div key={phase.name} className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.125rem" }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.5rem" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: hot ? "#fcd34d" : "#d4d4d4" }} title={phase.name}>
                {phase.name}
              </span>
              <span style={{ flexShrink: 0, fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", color: hot ? "#fcd34d" : "#f5f5f5" }}>
                {ms(phase.avgMs)}
                <span style={{ color: "#737373" }}> avg</span>
                <span style={{ color: "#525252" }}> · </span>
                {ms(phase.maxMs)}
                <span style={{ color: "#737373" }}> max</span>
                <span style={{ color: "#525252" }}> · </span>
                {phase.pctOfSim.toFixed(0)}%
              </span>
            </div>
            <div style={{ height: "0.375rem", overflow: "hidden", borderRadius: "9999px", background: "color-mix(in srgb, #fff 6%, transparent)" }}>
              <div
                style={{ height: "100%", borderRadius: "9999px", background: hot ? "linear-gradient(to right, #fbbf24, #fcd34d)" : "linear-gradient(to right, #06b6d4, rgb(34 211 238 / 70%))", width: `${Math.min(100, (phase.avgMs / budget) * 100)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function BudgetSplit({ simMs, outsideMs }: { simMs: number; outsideMs: number }) {
  const total = Math.max(1e-6, simMs + outsideMs);
  const simPct = (simMs / total) * 100;
  const outsideHot = outsideMs > simMs && outsideMs > 4;
  const simHot = simMs > 8;
  return (
    <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
      <div style={{ display: "flex", height: "0.5rem", overflow: "hidden", borderRadius: "9999px", background: "color-mix(in srgb, #fff 6%, transparent)" }}>
        <div style={{ height: "100%", background: simHot ? "#fbbf24" : "#38bdf8", width: `${simPct}%` }} title={`sim ${ms(simMs)}`} />
        <div
          style={{ height: "100%", background: outsideHot ? "#ef4444" : "rgb(167 139 250 / 80%)", width: `${100 - simPct}%` }}
          title={`outside sim ${ms(outsideMs)}`}
        />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "10px" }}>
        <span style={{ color: simHot ? "#fcd34d" : "#7dd3fc" }}>sim {ms(simMs)}</span>
        <span style={{ color: outsideHot ? "#f87171" : "#c4b5fd" }}>outside {ms(outsideMs)}</span>
      </div>
      <div style={{ fontSize: "10px", color: "#737373" }}>
        outside = render / UI / GPU / GC / missed vsync — not measured inside the sim driver
      </div>
    </div>
  );
}

function LongFrameList({ events }: { events: readonly LongFrameEvent[] }) {
  if (events.length === 0) {
    return <div style={{ color: "#737373" }}>No long frames (&gt;{ms(LONG_FRAME_MS)}) captured yet.</div>;
  }
  const newest = [...events].reverse().slice(0, 12);
  return (
    <div className="jg-devtools-scroll jg-devtools-stack" style={{ maxHeight: "10rem", "--jg-devtools-gap": "0.375rem", overflow: "auto" }}>
      {newest.map((event, index) => (
        <div key={`${event.at}-${index}`} style={{ borderRadius: "0.375rem", border: "1px solid", borderColor: "color-mix(in srgb, #fff 6%, transparent)", background: "color-mix(in srgb, #fff 3%, transparent)", paddingInline: "0.5rem", paddingBlock: "0.375rem" }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.5rem" }}>
            <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", color: "#f87171" }}>{ms(event.frameMs)}</span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#fcd34d" }} title={event.culprit}>
              {event.culprit}
            </span>
            <span style={{ flexShrink: 0, color: "#737373" }}>{new Date(event.at).toLocaleTimeString()}</span>
          </div>
          <div style={{ marginTop: "0.125rem", fontSize: "10px", lineHeight: 1.375, color: "#d4d4d4" }}>{event.reason}</div>
          {event.phases.length > 0 ? (
            <div style={{ marginTop: "0.125rem", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "9px", color: "#737373" }}>
              {event.phases
                .slice(0, 4)
                .map((phase) => `${phase.name} ${phase.ms.toFixed(1)}`)
                .join(" · ")}
              {event.outsideMs >= 2 ? ` · outside ${event.outsideMs.toFixed(1)}` : ""}
            </div>
          ) : event.outsideMs >= 2 ? (
            <div style={{ marginTop: "0.125rem", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "9px", color: "#737373" }}>outside {event.outsideMs.toFixed(1)}</div>
          ) : null}
          {event.render !== null ? (
            <div style={{ marginTop: "0.125rem", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "9px", color: "#525252" }}>
              draws {event.render.drawCalls} · tris {event.render.triangles.toLocaleString()}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** The last 600 frames of the live breakdown (`window.__jg.frames`), when the dev telemetry installed it. */
function readBreakdown(): FrameBreakdownSummary | null {
  const live = typeof window === "undefined" ? undefined : window.__jg?.frames;
  return live === undefined ? null : live.summary({ top: 6, last: 600 });
}

function Breakdown({ summary }: { summary: FrameBreakdownSummary }) {
  const cost = Math.max(summary.work.p50, summary.gpu?.p50 ?? 0);
  return (
    <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
      <SectionLabel>{`where the frame goes (last ${summary.frames} frames)`}</SectionLabel>
      <PanelStatRow name="frame p50 / p95 / p99" value={`${ms(summary.frame.p50)} / ${ms(summary.frame.p95)} / ${ms(summary.frame.p99)}`} alert={summary.frame.p95 > 16.7} />
      <PanelStatRow name="cpu work p50 / p95" value={`${ms(summary.work.p50)} / ${ms(summary.work.p95)}`} alert={summary.work.p95 > 6.94} />
      <PanelStatRow name="gpu p50 / p95" value={summary.gpu === null ? "no timer queries" : `${ms(summary.gpu.p50)} / ${ms(summary.gpu.p95)}`} alert={(summary.gpu?.p95 ?? 0) > 6.94} />
      <PanelStatRow name="fps the cost allows" value={cost > 0 ? (1000 / cost).toFixed(0) : "?"} alert={cost > 6.94} />
      {summary.cpu.map((entry) => (
        <PanelStatRow key={`cpu-${entry.name}`} name={`cpu ${entry.name}`} value={`${ms(entry.avgMs)} / ${ms(entry.p95Ms)}`} alert={entry.p95Ms > 4} />
      ))}
      {summary.passes.map((entry) => (
        <PanelStatRow key={`gpu-${entry.name}`} name={`gpu ${entry.name}`} value={`${ms(entry.avgMs)} / ${ms(entry.p95Ms)}`} alert={entry.p95Ms > 4} />
      ))}
      <PanelStatRow name="draws / triangles" value={`${summary.counts.drawsAvg} / ${summary.counts.trianglesAvg.toLocaleString()}`} />
      <PanelStatRow name="compiles / uploads" value={`${summary.counts.compiles} (${summary.counts.compileMs} ms) / ${summary.counts.uploadMb} MB`} alert={summary.counts.compiles > 0} />
      {summary.hitches.slice(0, 3).map((hitch) => (
        <div key={`${hitch.atS}-${hitch.ms}`} style={{ fontSize: "10px", color: "#fde68a" }}>
          {hitch.ms.toFixed(0)} ms {hitch.cause}: {hitch.detail}
        </div>
      ))}
    </div>
  );
}

export function PerfPanel({ ctx }: { ctx: GameContext }) {
  const breakdown = readBreakdown();
  const rateRef = useRef<{ version: number; at: number; perSecond: number }>({ version: 0, at: 0, perSecond: 0 });
  const frame = devtools.frame.stats();
  const render = devtools.render.latest();
  const longs = devtools.frame.longFrames();
  const now = performance.now();
  const rate = rateRef.current;
  if (rate.at === 0) {
    rateRef.current = { version: ctx.version(), at: now, perSecond: 0 };
  } else if (now - rate.at >= 900) {
    const perSecond = ((ctx.version() - rate.version) / (now - rate.at)) * 1000;
    rateRef.current = { version: ctx.version(), at: now, perSecond };
  }
  const diagnosis = frame !== null ? diagnose(frame, longs) : null;
  return (
    <div className="jg-devtools-scroll jg-devtools-stack" style={{ maxHeight: "28rem", "--jg-devtools-gap": "0.75rem", overflow: "auto" }}>
      {frame === null ? (
        <div style={{ color: "#a3a3a3" }}>Waiting for frames…</div>
      ) : (
        <>
          <FrameBars frames={frame.recentFrameMs} />
          <PanelStatRow name="fps" value={frame.fps.toFixed(0)} alert={frame.fps < 50} />
          <PanelStatRow name="frame avg / p95 / max" value={`${ms(frame.avgFrameMs)} / ${ms(frame.p95FrameMs)} / ${ms(frame.maxFrameMs)}`} alert={frame.p95FrameMs > LONG_FRAME_MS} />
          <PanelStatRow name="sim avg / max" value={`${ms(frame.avgSimMs)} / ${ms(frame.maxSimMs)}`} alert={frame.avgSimMs > 8} />
          <PanelStatRow name="outside avg / max" value={`${ms(frame.avgOutsideMs)} / ${ms(frame.maxOutsideMs)}`} alert={frame.avgOutsideMs > 12} />
          <PanelStatRow name={`long frames (of ${frame.samples})`} value={String(frame.longFrames)} alert={frame.longFrames > 5} />
          {diagnosis !== null ? (
            <div style={{ borderRadius: "0.25rem", border: "1px solid", borderColor: "color-mix(in srgb, #f59e0b 40%, transparent)", background: "color-mix(in srgb, #f59e0b 10%, transparent)", paddingInline: "0.5rem", paddingBlock: "0.375rem", fontSize: "10px", lineHeight: 1.375, color: "#fef3c7" }}>
              <span style={{ fontWeight: 600, color: "#fcd34d" }}>Why slow · </span>
              {diagnosis}
            </div>
          ) : (
            <div style={{ fontSize: "10px", color: "color-mix(in srgb, #34d399 90%, transparent)" }}>Frame budget healthy — no dominant hitch pattern.</div>
          )}
          <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
            <SectionLabel>frame budget</SectionLabel>
            <BudgetSplit simMs={frame.avgSimMs} outsideMs={frame.avgOutsideMs} />
          </div>
          <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
            <SectionLabel>sim phases (avg)</SectionLabel>
            <PhaseBars phases={frame.phases} avgSimMs={frame.avgSimMs} />
          </div>
        </>
      )}
      <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
          <SectionLabel>long frames</SectionLabel>
          {longs.length > 0 ? (
            <button
              type="button"
              className="jg-devtools-reset"
              onClick={() => devtools.frame.clearLongFrames()}
            >
              Clear
            </button>
          ) : null}
        </div>
        <LongFrameList events={longs} />
      </div>
      {breakdown !== null && breakdown.frames > 0 ? <Breakdown summary={breakdown} /> : null}
      {render !== null ? (
        <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
          <SectionLabel>render sample</SectionLabel>
          <PanelStatRow name="draw calls" value={String(render.drawCalls)} alert={render.drawCalls > 1000} />
          <PanelStatRow name="triangles" value={render.triangles.toLocaleString()} />
          <PanelStatRow name="geometries / textures" value={`${render.geometries} / ${render.textures}`} />
        </div>
      ) : null}
      <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
        <SectionLabel>probes</SectionLabel>
        <PanelStatRow name="state notifies /s" value={rateRef.current.perSecond.toFixed(0)} alert={rateRef.current.perSecond > 90} />
        {Object.entries(devtools.probes.read()).map(([name, value]) => (
          <PanelStatRow key={name} name={name} value={String(value)} />
        ))}
      </div>
      <div style={{ fontSize: "9px", lineHeight: 1.375, color: "#525252" }}>
        Game code: measure("physics", () =&gt; …) inside onTick. Agents: snapshot().longFrames + frame.phases
      </div>
    </div>
  );
}
