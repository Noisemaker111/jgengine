/** @jsxImportSource @jgengine/core/ui/jsx */
import { devtools } from "@jgengine/core/devtools/devtools";

import type { ShellMultiplayer } from "../multiplayer/multiplayer.draw";
import { ms, PanelStatRow } from "./panelAtoms.view";

export function NetPanel({ multiplayer }: { multiplayer: ShellMultiplayer | null }) {
  const stats = devtools.latency.stats();
  if (multiplayer === null) {
    return <div style={{ color: "#a3a3a3" }}>Offline — no multiplayer backend attached.</div>;
  }
  return (
    <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.5rem" }}>
      <PanelStatRow name="game / user" value={`${multiplayer.gameId} / ${multiplayer.userId}`} />
      {stats === null ? (
        <div style={{ color: "#a3a3a3" }}>No round trips observed yet — latency is sampled from real backend calls.</div>
      ) : (
        <>
          <PanelStatRow name="last round trip" value={ms(stats.lastMs)} alert={stats.lastMs > 250} />
          <PanelStatRow name="avg / min / max" value={`${ms(stats.avgMs)} / ${ms(stats.minMs)} / ${ms(stats.maxMs)}`} />
          <PanelStatRow name="samples" value={String(stats.samples)} />
        </>
      )}
    </div>
  );
}
