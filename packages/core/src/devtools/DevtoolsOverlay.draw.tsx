/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useState, useSyncExternalStore } from "@jgengine/core/ui/jsx";

import type { EngineDraw, EngineFrameState } from "@jgengine/core/frame/engineLoop.draw";
import { useEngineDraw } from "@jgengine/core/frame/useEngineDraw.draw";
import {
  devtools,
} from "@jgengine/core/devtools/devtools";
import type { GameContext } from "@jgengine/core/runtime/gameContext";

import type { ShellMultiplayer } from "../multiplayer/multiplayer.draw";
import type { PlayableGame } from "@jgengine/core/shell/registry.draw";
import { heavyModels } from "@jgengine/core/model/modelLoad.draw";
import { triangleProbe } from "@jgengine/core/render/triangleAttribution.draw";
import { webGpuContextOf } from "@jgengine/core/webgpu/engineRenderer.draw";
import { buildLeanReport } from "./devtoolsReports.draw";
import { sceneProbeReading } from "./discover";
import { PerfPanel } from "./PerfPanel.view";
import { LogsPanel } from "./LogsPanel.view";
import { NetPanel } from "./NetPanel.draw";
import { KeysPanel } from "./KeysPanel.view";
import { ColPanel } from "./ColPanel.view";
import { TunePanel } from "./TunePanel.view";

export { applyStoredDevtoolsOverrides, persistDevtoolsOverrides } from "./devtoolsOverrides.view";

const REFRESH_MS = 250;

export { withDevtoolsLatency } from "./latencyInstrumentation.draw";

const RENDER_SAMPLE_MS = 500;
const RENDER_PROBE_FRAME_PRIORITY = -10;

/**
 * Draw-side form of {@link DevtoolsRendererProbe}: registers the render probes against the mounted
 * renderer and scene, owns `gl.info.autoReset` for the frame, and samples draw stats once per
 * {@link RENDER_SAMPLE_MS} at {@link RENDER_PROBE_FRAME_PRIORITY}.
 * @internal
 */
export function devtoolsRendererProbeDraw(): EngineDraw {
  let disposes: (() => void)[] = [];
  let lastSampleAt = 0;
  return {
    priority: RENDER_PROBE_FRAME_PRIORITY,
    mount(state: EngineFrameState) {
      const gl = state.renderer;
      const scene = state.rootScene ?? state.scene;
      disposes.push(devtools.probes.register("heavyModels", () => heavyModels()));
      disposes.push(devtools.probes.register("shaderPrograms", () => gl.info.programs?.length ?? 0));
      const context = webGpuContextOf(gl);
      if (context !== null) {
        let last = { ...context.stats };
        let lastAt = performance.now();
        let reading = { frames: 0, passes: 0, clearPasses: 0, replayedPasses: 0, draws: 0, submits: 0, uniformBytes: 0, bindGroups: 0, pipelines: 0 };
        // Counters and state read back to back share one window; a new window opens every RENDER_SAMPLE_MS.
        const perFrame = () => {
          const at = performance.now();
          if (at - lastAt < RENDER_SAMPLE_MS && reading.frames > 0) return reading;
          const now = context.stats;
          const frames = Math.max(1, now.frames - last.frames);
          const per = (key: "passes" | "clearPasses" | "replayedPasses" | "draws" | "submits" | "uniformBytes" | "bindGroups" | "pipelines") => Math.round(((now[key] - last[key]) / frames) * 10) / 10;
          reading = { frames: now.frames - last.frames, passes: per("passes"), clearPasses: per("clearPasses"), replayedPasses: per("replayedPasses"), draws: per("draws"), submits: per("submits"), uniformBytes: per("uniformBytes"), bindGroups: per("bindGroups"), pipelines: per("pipelines") };
          last = { ...now };
          lastAt = at;
          return reading;
        };
        disposes.push(devtools.probes.registerSystem("render/webgpu", {
          counters: perFrame,
          state: () => {
            const { passes, clearPasses, replayedPasses, draws, submits, uniformBytes } = perFrame();
            return `per frame: ${passes} passes (${clearPasses} clear-only, ${replayedPasses} replayed) · ${draws} draws · ${submits} submits · ${uniformBytes} uniform bytes`;
          },
        }));
      }
      // One walk serves the counters, the state line and the probe: a snapshot reads the same frame.
      const probe = triangleProbe(scene);
      const read = sceneProbeReading(() => probe.table());
      disposes.push(devtools.probes.register("render/triangles", () => read()));
      disposes.push(devtools.probes.registerSystem("render/triangles", {
        counters: () => {
          const { triangles, casters, lines } = read();
          return { triangles, casters, lines: lines.length };
        },
        state: () => {
          const { triangles, casters, lines } = read();
          const top = lines[0];
          return top === undefined
            ? `${triangles} triangles`
            : `${triangles} triangles · casters ${casters} · top ${top.label} ${top.triangles}`;
        },
      }));
      // three resets gl.info after every render() call, so with a multi-pass
      // composer the counters only ever hold the last fullscreen pass. Own the
      // reset instead: accumulate across the whole frame, reset at frame start.
      gl.info.autoReset = false;
    },
    frame(state: EngineFrameState) {
      const info = state.gl.info;
      const now = performance.now();
      if (now - lastSampleAt >= RENDER_SAMPLE_MS) {
        lastSampleAt = now;
        devtools.render.record({
          drawCalls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
        });
      }
      info.reset();
    },
    dispose(state: EngineFrameState) {
      for (const dispose of disposes.splice(0)) dispose();
      state.gl.info.autoReset = true;
    },
  };
}

/** @internal */
export function DevtoolsRendererProbe() {
  useEngineDraw(() => devtoolsRendererProbeDraw(), []);
  return null;
}

type DevtoolsTab = "perf" | "logs" | "net" | "keys" | "tune" | "col";

const TABS: { id: DevtoolsTab; label: string }[] = [
  { id: "perf", label: "Perf" },
  { id: "tune", label: "Tune" },
  { id: "col", label: "Col" },
  { id: "logs", label: "Logs" },
  { id: "net", label: "Net" },
  { id: "keys", label: "Keys" },
];

export { buildLeanReport, buildFullReport } from "./devtoolsReports.draw";

/** @internal */
export function DevtoolsOverlay({
  open,
  ctx,
  playable,
  multiplayer,
}: {
  open: boolean;
  ctx: GameContext;
  playable: PlayableGame;
  multiplayer: ShellMultiplayer | null;
}) {
  const [tab, setTab] = useState<DevtoolsTab>("perf");
  const [, setTick] = useState(0);
  const [copied, setCopied] = useState(false);
  useSyncExternalStore(devtools.signal.subscribe, devtools.signal.version, devtools.signal.version);

  useEffect(() => {
    if (!open) return;
    let lastRefresh = 0;
    return ctx.subscribe(() => {
      const now = performance.now();
      if (now - lastRefresh < REFRESH_MS) return;
      lastRefresh = now;
      setTick((current) => current + 1);
    });
  }, [ctx, open]);

  if (!open) return null;

  const copyReport = () => {
    const report = JSON.stringify(buildLeanReport(playable), null, 2);
    const clipboard = navigator.clipboard;
    if (clipboard !== undefined) {
      void clipboard.writeText(report).catch(() => console.log(report));
    } else {
      console.log(report);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="jg-devtools-overlay jg-devtools-scroll">
      <style>{`
        .jg-devtools-overlay {
          position: absolute;
          top: 1rem;
          left: 1rem;
          z-index: 50;
          pointer-events: auto;
          width: min(22rem, calc(100% - 2rem));
          max-height: calc(100% - 2rem);
          overflow: auto;
          padding: 0.75rem;
          border: 1px solid rgb(255 255 255 / 10%);
          border-radius: 0.75rem;
          background: rgb(12 14 18 / 95%);
          color: #f5f5f5;
          font: 0.75rem / 1rem system-ui, sans-serif;
          box-shadow: 0 25px 50px -12px rgb(0 0 0 / 60%);
          backdrop-filter: blur(12px);
        }
        .jg-devtools-overlay, .jg-devtools-overlay * { box-sizing: border-box; }
        .jg-devtools-overlay :where(button, input, select) { margin: 0; font: inherit; }
        .jg-devtools-header, .jg-devtools-title {
          display: flex;
          align-items: center;
        }
        .jg-devtools-header { margin-bottom: 0.5rem; justify-content: space-between; }
        .jg-devtools-title {
          gap: 0.375rem;
          color: #d4d4d4;
          font-size: 10px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.14em;
        }
        .jg-devtools-indicator {
          width: 0.375rem;
          height: 0.375rem;
          border-radius: 50%;
          background: #22d3ee;
          box-shadow: 0 0 6px rgb(34 211 238 / 80%);
        }
        .jg-devtools-tabs {
          display: flex;
          gap: 0.125rem;
          margin-bottom: 0.625rem;
          padding: 0.125rem;
          border-radius: 0.5rem;
          background: rgb(0 0 0 / 40%);
          box-shadow: inset 0 0 0 1px rgb(255 255 255 / 6%);
        }
        .jg-devtools-tab, .jg-devtools-button, .jg-devtools-save {
          border: 0;
          border-radius: 0.375rem;
          padding: 0.125rem 0.5rem;
          transition: background-color 150ms, color 150ms;
        }
        .jg-devtools-tab {
          flex: 1 1 0%;
          padding-block: 0.25rem;
          background: transparent;
          color: #a3a3a3;
        }
        .jg-devtools-tab:hover { background: rgb(255 255 255 / 6%); color: #e5e5e5; }
        .jg-devtools-tab[aria-pressed="true"] {
          background: rgb(6 182 212 / 90%);
          color: #fff;
          font-weight: 500;
          box-shadow: 0 1px 2px rgb(8 51 68 / 50%);
        }
        .jg-devtools-button {
          background: rgb(255 255 255 / 4%);
          color: #d4d4d4;
          box-shadow: inset 0 0 0 1px rgb(255 255 255 / 8%);
        }
        .jg-devtools-button:enabled:hover { background: rgb(255 255 255 / 10%); }
        .jg-devtools-save {
          background: rgb(6 182 212 / 15%);
          color: #a5f3fc;
          box-shadow: inset 0 0 0 1px rgb(34 211 238 / 25%);
        }
        .jg-devtools-save:enabled:hover { background: rgb(6 182 212 / 25%); }
        .jg-devtools-overlay button:disabled { opacity: 0.4; }
        .jg-devtools-reset {
          padding: 0.125rem 0.375rem;
          border: 1px solid #404040;
          border-radius: 0.25rem;
          background: transparent;
          color: #a3a3a3;
          font-size: 9px;
        }
        .jg-devtools-reset:hover { background: #262626; }
        .jg-devtools-field, .jg-devtools-filter {
          padding: 0.125rem 0.25rem;
          border: 1px solid rgb(255 255 255 / 10%);
          border-radius: 0.375rem;
          background: rgb(0 0 0 / 40%);
          color: #f5f5f5;
        }
        .jg-devtools-filter {
          flex: 1 1 0%;
          min-width: 0;
          padding-inline: 0.5rem;
          background: rgb(0 0 0 / 30%);
          color: #e5e5e5;
        }
        .jg-devtools-filter::placeholder { color: #737373; }
        .jg-devtools-filter:focus { border-color: #22d3ee; }
        .jg-devtools-stack > :not([hidden]) ~ :not([hidden]) { margin-top: var(--jg-devtools-gap); }
        .jg-devtools-footer {
          margin-top: 0.625rem;
          padding-top: 0.5rem;
          border-top: 1px solid rgb(255 255 255 / 6%);
          color: #737373;
          font-size: 9px;
          letter-spacing: 0.025em;
        }
        .jg-devtools-scroll {
          scrollbar-width: thin;
          scrollbar-color: #52525b #18181b;
        }
        .jg-devtools-scroll::-webkit-scrollbar {
          width: 8px;
          height: 8px;
        }
        .jg-devtools-scroll::-webkit-scrollbar-track {
          background: #18181b;
          border-radius: 9999px;
        }
        .jg-devtools-scroll::-webkit-scrollbar-thumb {
          background-color: #52525b;
          border-radius: 9999px;
          border: 2px solid #18181b;
        }
        .jg-devtools-scroll::-webkit-scrollbar-thumb:hover {
          background-color: #71717a;
        }
      `}</style>
      <div className="jg-devtools-header">
        <span className="jg-devtools-title">
          <span className="jg-devtools-indicator" />
          {playable.game.name} devtools
        </span>
        <button
          type="button"
          className="jg-devtools-button"
          onClick={copyReport}
        >
          {copied ? "Copied" : "Copy report"}
        </button>
      </div>
      <div className="jg-devtools-tabs">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className="jg-devtools-tab"
            aria-pressed={tab === entry.id}
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {tab === "perf" ? <PerfPanel ctx={ctx} /> : null}
      {tab === "logs" ? <LogsPanel /> : null}
      {tab === "net" ? <NetPanel multiplayer={multiplayer} /> : null}
      {tab === "keys" ? <KeysPanel input={playable.game.input} /> : null}
      {tab === "tune" ? <TunePanel gameName={playable.game.name} /> : null}
      {tab === "col" ? <ColPanel /> : null}
      <div className="jg-devtools-footer">
        F2+D toggles · Col = collision · agents: __jg.devtools.snapshot() · .collisionDebug
      </div>
    </div>
  );
}
