/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { bind } from "@jgengine/core/ui/rune/primitives";
import { Dial, FramedMeter, GameButton, KeyCap, Plate, Readout, Stamp, Tab, Ticket, useGameSkin } from "@jgengine/core/ui/game/parts.view";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { campaign } from "../campaign";
import { hiredTrades } from "../union";
import { useActionBindings } from "@jgengine/core/input/actionBindings.view";
import { actionLabel } from "@jgengine/core/input/actionBindings";
import { summarizeWave } from "../../engine-local/waves/wavePreview";
import { useGameStore } from "@jgengine/core/ui/hooks.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";
import type { GameContext } from "@jgengine/core/runtime/gameContext";

import { abilityDef } from "../combat/abilities";
import { distractedCount } from "../combat/distraction";
import { creepDef, creepTraits } from "../entities/enemies/catalog";
import { TOWER_IDS, towerDef } from "../entities/towers/catalog";
import { editorLayers } from "../../editorLayers";
import { buildCost, keep, MEND_RULE } from "../keep";
import { activeCreepCount, currentWaveNumber, session } from "../session";
import { canSendWave, waveOverlapBonus } from "../waves/director";
import { eraOf } from "../waves/endless";
import { isOvertime, waveTotal } from "../waves/mode";
import { bossLine } from "../waves/status";
import { FLANK_POINT_KEY } from "../world/path";
import { OPENING_GOAL, openingStep, PLACE_GOAL } from "../tips";
import { GOLD, Glyph, icon, INK, Row, Text, usePhone } from "./look";
import type { GlyphName } from "./glyphs";

const num = (ctx: GameContext, stat: string) => keep.of(ctx).num(stat);
const started = (ctx: GameContext) => keep.of(ctx).fact("keep.wave_started") === true;

/** The cheapest trade on the crew the till can pay for right now, or null. */
function cheapestHire(ctx: GameContext, hired: readonly string[]): number | null {
  const costs = hired.map((id) => buildCost(id));
  return costs.length === 0 ? null : Math.min(...costs);
}

/**
 * The one thing to do next, as a verb: hire, place, open for business; then the street's own state,
 * and "Hire another worker" whenever the till can pay for one between waves.
 */
function objective(ctx: GameContext): string {
  const step = openingStep(ctx);
  if (step === 1 && session.selectedTowerId !== null) return PLACE_GOAL;
  if (step !== 0) return OPENING_GOAL[step - 1]!;
  const alive = activeCreepCount(), cheapest = cheapestHire(ctx, hiredTrades(campaign.read(ctx)));
  const releasing = keep.of(ctx).fact("keep.wave_ready") !== true && !session.encounter.view().done;
  if (alive > 0) return `${alive} gadget${alive === 1 ? "" : "s"} left`;
  if (releasing) return "Tech incoming";
  if (cheapest !== null && num(ctx, "keep.gold") >= cheapest) return "Hire another worker";
  return "Street clear";
}

/** The town's own readouts: attention as a framed meter with the mug on its cap, the till as a counting number. */
export function TownSigns() {
  const ctx = useGameContext(), phone = usePhone(), skin = useGameSkin();
  const breached = useGameStore((c) => num(c, "keep.breaches") > 0);
  const keys = useActionBindings(), mendKey = actionLabel(keys, "mendWalls");
  return <Plate padding={phone ? 6 : 8} gap={6} label="Town">
    <FramedMeter label="Attention" icon={icon("mug")} value={() => num(ctx, "keep.lives")} max={() => num(ctx, "keep.lives_max")}
      color={(f) => (f <= 0.3 ? skin.colors.bad : skin.colors.good)} numbers={(v, m) => `${Math.ceil(v)}/${Math.round(m)}`} width={phone ? 150 : 200} height={phone ? 12 : 14} />
    <Readout icon={icon("coin")} iconColor={GOLD} value={() => num(ctx, "keep.gold")} format={(n) => `$${Math.round(n)}`} size={phone ? 20 : 26} />
    {breached ? <GameButton size="sm" label="Coffee break" detail={`$${MEND_RULE.gold} · +1 attention`} icon={icon("coffee")} {...(mendKey === null || phone ? {} : { keyName: mendKey })}
      command={{ name: "mendWalls" }} tooltip={`Win back one attention for ${MEND_RULE.gold} cash once the street is clear`} /> : null}
  </Plate>;
}

const TRAIT_MARK: Record<string, { glyph: GlyphName; label: string }> = {
  flying: { glyph: "wing", label: "Flyers" },
  armored: { glyph: "shield", label: "Armored" },
  notifies: { glyph: "phone", label: "Pings workers" },
  spots: { glyph: "camera", label: "Lookout cam" },
  overheats: { glyph: "thermometer", label: "Runs hot" },
  shielded: { glyph: "shield", label: "Shielded" },
  boosts: { glyph: "wifi", label: "Boosts tech" },
  splits: { glyph: "swap", label: "Splits" },
  powered: { glyph: "plug", label: "Mains power" },
};

/**
 * The street's clock: the wave on a dial, the seconds until the next one rolls in on a ring, the one
 * objective line, and the wave call as the screen's one primary button.
 */
export function WaveCall() {
  const ctx = useGameContext(), phone = usePhone(), skin = useGameSkin();
  const shown = useGameStore((c) => canSendWave(c) && !session.encounter.view().done);
  const open = useGameStore((c) => started(c));
  const nextIndex = useGameStore((c) => (started(c) ? currentWaveNumber() : 0));
  const armed = useGameStore(() => session.countdown.view().armed);
  const boss = useGameStore(() => bossLine(session.boss));
  const distracted = useGameStore((c) => distractedCount(c));
  const next = shown ? session.encounter.waveAt(nextIndex) : null;
  const summary = next === null ? null : summarizeWave(next, { traitsOf: creepTraits });
  const traits = summary === null ? [] : Object.keys(summary.traits).filter((trait) => TRAIT_MARK[trait] !== undefined);
  const flank = summary?.entries.includes(FLANK_POINT_KEY) === true;
  const overtime = isOvertime();
  const dial = phone ? 62 : 78;
  return <RuneView items="center" gap={6}>
    <Row gap={8} items="center">
      <Dial size={dial} value={() => (overtime ? Math.max(1, currentWaveNumber()) : Math.min(currentWaveNumber(), waveTotal()))} max={() => (overtime ? Math.max(1, currentWaveNumber()) : waveTotal())}
        color={skin.colors.accent} label={overtime ? eraOf(Math.max(1, currentWaveNumber())).label : "Wave"} readout={(v, m) => (overtime ? String(v) : `${v}/${m}`)} />
      {armed ? <Dial size={Math.round(dial * 0.72)} sweep={1} value={() => session.countdown.view().remaining} max={() => Math.max(1, session.countdown.view().total)}
        color={skin.colors.warn} label="Sec" readout={(v) => String(Math.ceil(v))} /> : null}
    </Row>
    <Row gap={0} items="stretch">
      <Tab text={bind(() => objective(ctx))} />
      {traits.length === 0 && !flank ? null : <Row gap={5} padding={[0, 8, 0, 6]} fill={skin.colors.lip} label="Next wave">
        {traits.map((trait) => { const mark = TRAIT_MARK[trait]!; return <RuneView key={trait} tooltip={mark.label} label={mark.label}><Glyph name={mark.glyph} size={14} color={INK} /></RuneView>; })}
        {flank ? <RuneView tooltip="Some come down the side street" label="Side street"><Glyph name="arrowLeft" size={14} color={INK} /></RuneView> : null}
      </Row>}
    </Row>
    {distracted > 0 ? <Row gap={5} label="Distracted workers">
      <Glyph name="phone" size={14} color="#7ab8ff" /><Text textStyle="label" color="#bcdcff">{`${distracted} on phones`}</Text>
    </Row> : null}
    {boss === null ? null : <BossMeter line={boss} />}
    {shown ? <RuneView items="center" gap={4}>
      <GameButton tone="primary" size={phone ? "md" : "lg"} icon={icon("megaphone")} command={{ name: "wave.send" }}
        label={open ? `Send wave ${nextIndex + 1}` : "Open for business"}
        detail={bind(() => { const bonus = waveOverlapBonus(ctx); return bonus > 0 ? `+$${bonus} early` : ""; })} />
    </RuneView> : null}
  </RuneView>;
}

/** The boss's name and, while it is on mains power, how much an Electrician still has to drain. */
function BossMeter({ line }: { line: string }) {
  const skin = useGameSkin(), phone = usePhone();
  const power = () => {
    const creep = session.boss === null ? undefined : session.creeps.get(session.boss.instanceId);
    const max = creep === undefined ? undefined : creepDef(creep.catalogId).power?.max;
    return creep?.power === null || creep?.power === undefined || max === undefined ? 0 : Math.max(0, creep.power / max);
  };
  const powered = useGameStore(() => power() > 0);
  return <RuneView items="center" gap={4}>
    <Tab text={line} color={skin.colors.bad} />
    {powered ? <FramedMeter label="Mains power" icon={icon("plug")} value={power} max={() => 1} color={skin.colors.warn} width={phone ? 170 : 230} height={10} /> : null}
  </RuneView>;
}

/** Hire slips along the foot: the wage on the stub, the trade and what it does, a UNION stamp until the union has it. */
export function HireTray() {
  const ctx = useGameContext(), keys = useActionBindings(), phone = usePhone(), { width } = useRuneViewport(), skin = useGameSkin();
  const hired = useGameStore((c) => hiredTrades(campaign.read(c)).join(",")).split(",").filter(Boolean);
  const selected = useGameStore(() => session.selectedTowerId);
  const [union, setUnion] = useState(false);
  const gold = () => num(ctx, "keep.gold");
  const slip = phone ? 172 : 200, gap = 6;
  const locked = TOWER_IDS.filter((id) => !hired.includes(id));
  const shown = TOWER_IDS.map((id, index) => ({ id, index })).filter(({ id }) => union || hired.includes(id))
    .sort((a, b) => Number(!hired.includes(a.id)) - Number(!hired.includes(b.id)));
  const columns = phone ? 2 : Math.max(2, Math.min(shown.length, 6, Math.floor((width - 2 * 290) / (slip + gap))));
  return <RuneView gap={4} items="center" label="Hiring board">
    {locked.length === 0 ? null : <GameButton size="sm" tone="quiet" label={union ? "Hide union trades" : `${locked.length} more in the union`} run={() => setUnion(!union)} />}
    <RuneView scroll maxHeight={phone ? 128 : 136} width={columns * slip + (columns - 1) * gap + 4}>
      <RuneView layout="grid" columns={columns} gap={gap}>
        {shown.map(({ id, index }) => {
          const def = towerDef(id, editorLayers), cost = buildCost(id), key = actionLabel(keys, `buildTower${index + 1}`);
          const onCrew = hired.includes(id), chosen = selected === id;
          const affordable = () => onCrew && gold() >= cost;
          return <Ticket key={id} width={slip} label={onCrew ? `${def.label}, ${cost} cash` : `${def.label}, not in the union yet`}
            tooltip={onCrew ? `${def.label}: ${def.role}` : `${def.label}: hire this trade at the union hall between days`}
            opacity={bind(() => (!onCrew ? 0.8 : affordable() ? 1 : 0.6))} disabled={!onCrew}
            stub={<Text family={skin.fonts.display} size={phone ? 15 : 16} color={bind(() => (affordable() ? "#2a6a2a" : onCrew ? "#9a3a2a" : "#8a7454"))}>{`$${cost}`}</Text>}
            run={() => { ctx.game.commands.run(`buildTower${index + 1}`, {}); if (!affordable()) ctx.game.audio.play("denied"); }}>
            <Row gap={4} justify="between">
              <Row gap={4} shrink minWidth={0}><Glyph name={def.icon} size={14} color={skin.colors.paperInk} /><Text family={skin.fonts.display} size={phone ? 11 : 12} color={skin.colors.paperInk} shrink>{def.label}</Text></Row>
              {key === null || phone || !onCrew ? null : <KeyCap keyName={key} size={14} />}
            </Row>
            {!onCrew ? <Row><Stamp text="Union" size={10} /></Row>
              : chosen ? <Row><Stamp text="Hiring" color="#2a8a3a" size={10} /></Row>
              : <Text family={skin.fonts.body} size={11} color="#6a5038">{def.role}</Text>}
          </Ticket>;
        })}
      </RuneView>
    </RuneView>
  </RuneView>;
}

/** How far a button has recharged, 0 to 1. */
function recharge(id: string): number {
  const slot = session.abilities.snapshot().find((entry) => entry.id === id);
  return slot === undefined ? 1 : 1 - slot.cooldownFraction;
}

/** The town's two big buttons: key, name, seconds left, and a bar that fills back up as they recharge. */
export function TownButtons() {
  const keys = useActionBindings(), phone = usePhone(), skin = useGameSkin();
  const ids = useGameStore(() => session.abilities.snapshot().map((slot) => slot.id).join(","));
  const armed = useGameStore(() => session.armedAbility);
  return <RuneView layout={phone ? "row" : "stack"} gap={8} label="Town buttons">
    {ids.split(",").filter(Boolean).map((id) => {
      const def = abilityDef(id);
      if (def === null) return null;
      const key = actionLabel(keys, def.action);
      const slot = () => session.abilities.snapshot().find((entry) => entry.id === id);
      return <RuneView key={id} gap={3} items="center" {...(phone ? { grow: 1 } : {})}>
        <GameButton tone={armed === id ? "primary" : "secondary"} size={phone ? "sm" : "md"} icon={icon(def.icon)} label={def.label} tooltip={def.detail}
          {...(key === null || phone ? {} : { keyName: key })} command={{ name: `ability.${id}` }}
          detail={bind(() => { const s = slot(); return s === undefined || s.ready ? (armed === id ? "Click the street" : "Ready") : `${Math.ceil(s.cooldownRemainingMs / 1000)}s`; })} />
        <FramedMeter value={() => recharge(id)} max={() => 1} color={(f) => (f >= 1 ? skin.colors.good : skin.colors.warn)} width={phone ? 130 : 170} height={5} />
      </RuneView>;
    })}
  </RuneView>;
}

