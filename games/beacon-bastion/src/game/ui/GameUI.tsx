/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useMemo, useState } from "@jgengine/core/ui/jsx";
import { RuneTransient, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { Banner, GameButton, GameSkinRoot, Plate } from "@jgengine/core/ui/game/parts.view";
import { gamePhase } from "@jgengine/core/game/gamePhase";
import { useGameStore, useOptionalGamePhase } from "@jgengine/core/ui/hooks.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";
import type { Notice } from "@jgengine/core/notifications/notices";

import { keep } from "../keep";
import { pauseRun } from "../menu";
import { session } from "../session";
import { BANNER_KEY } from "../tips";
import { HireTray, TownButtons, TownSigns, WaveCall } from "./Hud";
import { BLOOD, DND_SKIN, icon, INK, Text, usePhone } from "./look";
import { Memorial } from "./Memorial";
import { BeaconMenu } from "./menu/BeaconMenu";
import { TowerPanel } from "./TowerPanel";
import { TownActions } from "./TownActions";
import { LandmarkSigns, SpeechBubbles, townRuneProjection } from "./SpeechBubbles";

/**
 * The HUD is the town's own signage at the screen edges: the attention meter and till top-left, the
 * wave dial with the one objective and the wave call top-centre, hire slips along the foot, the
 * town hall and the town's two big buttons in the bottom corners. The phone stacks the same parts in
 * one top column and one bottom column so nothing sits on anything else. Moments (a wave rolling in,
 * a wave held) cross the screen as a banner.
 */
export function GameUI() {
  const ctx = useGameContext(), phase = useOptionalGamePhase();
  useEffect(() => {
    if (typeof window === "undefined") return;
    const key = (event: KeyboardEvent) => {
      if (event.code !== "Escape" || event.repeat || gamePhase(ctx) !== "playing") return;
      event.preventDefault(); event.stopImmediatePropagation();
      pauseRun(ctx);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [ctx]);
  const live = phase === "playing" || phase === "ended";
  const project = useMemo(() => townRuneProjection(ctx), [ctx]);
  return <GameSkinRoot skin={DND_SKIN} context={ctx} project={project}>
    {live ? <PlayHud /> : null}
    <BeaconMenu />
  </GameSkinRoot>;
}

const isBanner = (notice: Notice) => notice.key === BANNER_KEY;

/** The notice feed split in two: banners for the day's moments, one-line slips for everything else. */
function useNoticeSources() {
  const ctx = useGameContext();
  return useMemo(() => {
    const pick = (banner: boolean) => {
      let from: readonly Notice[] | null = null, cached: Notice[] = [];
      return {
        read: () => { const all = ctx.game.notices.list(); if (all !== from) { from = all; cached = all.filter((n) => isBanner(n) === banner); } return cached; },
        subscribe: ctx.game.notices.subscribe,
      };
    };
    return { banners: pick(true), slips: pick(false) };
  }, [ctx]);
}

function Notices({ max }: { max: number }) {
  const ctx = useGameContext(), { slips } = useNoticeSources();
  return <RuneView gap={4} items="center" maxWidth={max}>
    <RuneTransient source={slips} expire={ctx.game.notices.prune}>{(notice) =>
      <Plate tone="dark" padding={6} gap={0}><Text family={DND_SKIN.fonts.body} size={14} align="center" color={notice.tone === "deny" ? BLOOD : INK}>{notice.text}</Text></Plate>}
    </RuneTransient>
  </RuneView>;
}

function Banners() {
  const ctx = useGameContext(), { banners } = useNoticeSources();
  return <RuneTransient source={banners} expire={ctx.game.notices.prune}>{(notice) => {
    const [text, sub] = notice.text.split("\n");
    return <Banner text={text ?? ""} {...(sub === undefined ? {} : { sub })} tone={notice.tone === "success" ? "good" : "accent"} />;
  }}</RuneTransient>;
}

/** Live-play signage; the end-of-day board sits over it. */
function PlayHud() {
  const ctx = useGameContext(), phone = usePhone();
  const open = useGameStore((c) => keep.of(c).fact("keep.wave_started") === true);
  const inspecting = useGameStore(() => session.inspectedTowerId !== null);
  const [hall, setHall] = useState(false);
  const pause = <GameButton size="sm" tone="secondary" icon={icon("pause")} label="Pause" run={() => pauseRun(ctx)} />;
  if (phone) return <>
    <LandmarkSigns />
    <SpeechBubbles />
    <RuneView anchor="top" safe inset={8} width={{ fraction: 1 }} gap={6} items="center" padding={[0, 8, 0, 8]}>
      <RuneView layout="row" width={{ fraction: 1 }} justify="between" items="start"><TownSigns />{pause}</RuneView>
      <WaveCall />
    </RuneView>
    <RuneView anchor="center" padding={[0, 0, 120, 0]}><Banners /></RuneView>
    <RuneView anchor="bottom" safe inset={8} width={{ fraction: 1 }} gap={6} items="center" padding={[0, 8, 0, 8]}>
      <Notices max={360} />
      {inspecting ? <TowerPanel /> : hall && open ? <TownActions /> : null}
      {open && !inspecting ? <RuneView layout="row" width={{ fraction: 1 }} gap={6} items="end">
        <GameButton size="sm" tone={hall ? "primary" : "secondary"} icon={icon("megaphone")} label="Hall" run={() => setHall(!hall)} />
        <TownButtons />
      </RuneView> : null}
      <HireTray />
    </RuneView>
    <Memorial />
  </>;
  return <>
    <LandmarkSigns />
    <SpeechBubbles />
    <RuneView anchor="top-left" safe inset={16}><TownSigns /></RuneView>
    <RuneView anchor="top" safe inset={10}><WaveCall /></RuneView>
    <RuneView anchor="top-right" safe inset={16}>{pause}</RuneView>
    <RuneView anchor="center" padding={[0, 0, 160, 0]}><Banners /></RuneView>
    <RuneView anchor="bottom" safe inset={12} gap={6} items="center"><Notices max={560} /><HireTray /></RuneView>
    {open ? <RuneView anchor="bottom-left" safe inset={16}><TownActions /></RuneView> : null}
    {open ? <RuneView anchor="bottom-right" safe inset={16}><TownButtons /></RuneView> : null}
    {inspecting ? <RuneView anchor="top-right" safe inset={16} padding={[56, 0, 0, 0]}><TowerPanel /></RuneView> : null}
    <Memorial />
  </>;
}
