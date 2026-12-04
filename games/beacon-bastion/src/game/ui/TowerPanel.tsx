/** @jsxImportSource @jgengine/core/ui/jsx */
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { FramedMeter, GameButton, Pips, Plate, Stamp, Ticket, useGameSkin } from "@jgengine/core/ui/game/parts.view";
import { bind } from "@jgengine/core/ui/rune/primitives";
import { useActionBindings } from "@jgengine/core/input/actionBindings.view";
import { actionLabel } from "@jgengine/core/input/actionBindings";
import { useGameStore } from "@jgengine/core/ui/hooks.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";

import { editorLayers } from "../../editorLayers";
import type { DamageType } from "../combat/damage";
import { towerDef } from "../entities/towers/catalog";
import { TOWER_LADDERS } from "../entities/towers/ladders";
import { keep, MAX_TOWER_LEVEL, sellAction, sellValue, towerOptions, towerStats } from "../keep";
import { gameClockMs, session } from "../session";
import { GEAR, gearCost } from "../sinks";
import type { GlyphName } from "./glyphs";
import { DIM, Glyph, icon, INK, Row, Text, usePhone } from "./look";

const AIM_LABEL: Record<string, string> = { first: "First", last: "Last", strongest: "Strongest", nearest: "Nearest" };
const TYPE_GLYPH: Record<DamageType, GlyphName> = { hot: "coffee", water: "hose", shock: "bolt", blunt: "hardhat", pierce: "pitchfork", legal: "gavel", analog: "book" };
const TYPE_LABEL: Record<DamageType, string> = { hot: "Hot", water: "Water", shock: "Shock", blunt: "Blunt", pierce: "Pierce", legal: "Legal", analog: "Analog" };

/**
 * The inspected worker's enamel plate: rank as pips, the career they took, their numbers
 * beside their glyphs, whether they are on their phone, the aim they hold, and the next promotion —
 * one button for a shared rank, two career cards at the fork. It re-renders only when the worker's
 * rank, career, offer or condition changes.
 */
export function TowerPanel() {
  const ctx = useGameContext(), keys = useActionBindings(), phone = usePhone(), skin = useGameSkin();
  const shape = useGameStore((c) => {
    const id = session.inspectedTowerId;
    if (id === null) return null;
    const world = keep.of(c), tower = world.instance(id);
    if (tower === null) return null;
    const stats = towerStats(world, tower.id);
    const offer = towerOptions(world, tower.id, tower.kind).map((option) => `${option.action}:${option.refusal === null}`).join(",");
    const condition = ["distracted", "spotted", "overheated"].filter((id) => session.workers.has(tower.id, id)).join("+");
    return `${tower.id}|${tower.ready}|${stats.level}|${stats.branch ?? ""}|${stats.aim}|${offer}|${sellValue(world, tower.id, tower.kind)}|${condition}`;
  });
  if (shape === null) return null;
  const world = keep.of(ctx), id = shape.slice(0, shape.indexOf("|")), tower = world.instance(id);
  if (tower === null) return null;
  const width = phone ? 357 : 300;

  if (!tower.ready) {
    const progress = () => world.orders("build").find((entry) => entry.target === tower.id)?.progress ?? 1;
    return <Plate title={tower.label} width={width} label="Worker" role="dialog">
      <FramedMeter label="Clocking in" icon={icon("hourglass")} value={progress} max={() => 1} color={skin.colors.warn} numbers={(v) => `${Math.round(v * 100)}%`} width={width - 40} />
      <GameButton size="sm" tone="quiet" label="Cancel the hire" command={{ name: "beacon.remove", input: { id: tower.id } }} />
    </Plate>;
  }

  const stats = towerStats(world, tower.id), def = towerDef(tower.kind, editorLayers);
  const branch = TOWER_LADDERS[tower.kind]?.branches?.find((entry) => entry.id === stats.branch) ?? null;
  const options = towerOptions(world, tower.id, tower.kind), fork = options.length > 1;
  const lines: { glyph: GlyphName; text: string; dim?: boolean }[] = [
    { glyph: TYPE_GLYPH[def.damageType], text: `${Math.round(stats.damage)} ${TYPE_LABEL[def.damageType]}` },
    { glyph: "crosshair", text: stats.range.toFixed(1) },
    { glyph: "hourglass", text: `${stats.fireRateHz.toFixed(2)}/s` },
  ];
  if (stats.splashRadius > 0) lines.push({ glyph: "bomb", text: stats.splashRadius.toFixed(1) });
  lines.push({ glyph: "wing", text: stats.air > 0 ? "Hits air" : "Ground only", dim: stats.air <= 0 });
  if (stats.shots > 1) lines.push({ glyph: "arrow", text: `${stats.shots} targets` });
  if (stats.pen > 0) lines.push({ glyph: "shield", text: `Pierces ${Math.round(stats.pen)}` });
  if (stats.chain > 0) lines.push({ glyph: "lightning", text: `Chains ${stats.chain}` });
  if (stats.burn > 0) lines.push({ glyph: "fire", text: `Scalds ${Math.round(stats.burn * 1.5)}/s` });
  if (stats.shred > 0) lines.push({ glyph: "debuffArrow", text: `Crushes armor ×${stats.shred}` });
  if (stats.slow < 1 && stats.slow_ms > 0) lines.push({ glyph: "hourglass", text: `Slows ${Math.round((1 - stats.slow) * 100)}%` });
  if (stats.wet_ms > 0) lines.push({ glyph: "hose", text: `Soaks ${(stats.wet_ms / 1000).toFixed(1)}s` });
  if (stats.freeze_every > 0) lines.push({ glyph: "frost", text: `Ties up every ${stats.freeze_every}` });
  if (stats.stun_ms > 0) lines.push({ glyph: "star", text: `Stuns ${(stats.stun_ms / 1000).toFixed(1)}s` });
  if (stats.crit_every > 0) lines.push({ glyph: "star", text: `×${stats.crit_mult} every ${stats.crit_every}` });
  if (def.job === "librarian") lines.push({ glyph: "book", text: "Hushes pings" });
  if (def.job === "monk") lines.push({ glyph: "lotus", text: "Offline aura" });
  if (stats.snap > 0) lines.push({ glyph: "eye", text: "Snaps workers back" });
  if (stats.confiscate_s > 0) lines.push({ glyph: "phone", text: `Confiscates /${stats.confiscate_s.toFixed(1)}s` });
  if (stats.switchoff > 0) lines.push({ glyph: "teacup", text: `${Math.round(stats.switchoff * 100)}% switch-off` });
  if (stats.reboot_s > 0) lines.push({ glyph: "laptop", text: `Reboots /${stats.reboot_s.toFixed(0)}s` });
  if (stats.cease_s > 0) lines.push({ glyph: "gavel", text: `C&D /${stats.cease_s.toFixed(0)}s` });
  if (stats.overheat_mult > 0) lines.push({ glyph: "thermometer", text: `×${(1 + stats.overheat_mult).toFixed(1)} vs hot` });
  if (stats.air_mult > 0) lines.push({ glyph: "wing", text: `×${(1 + stats.air_mult).toFixed(1)} vs flyers` });
  if (stats.income > 0) lines.push({ glyph: "envelope", text: def.job === "mail" ? `+$${Math.round(stats.income)}/wave` : `+$${Math.round(stats.income)}/phone` });
  if (stats.power_drain > 0) lines.push({ glyph: "plug", text: `Cuts power ×${stats.power_drain}` });
  const upgradeKey = actionLabel(keys, "upgradeTower"), sellKey = actionLabel(keys, "sellTower"), aimKey = actionLabel(keys, "cycleAim");
  const refund = sellValue(world, tower.id, tower.kind);

  const title = stats.level >= 3 ? def.ranks[1] : stats.level >= 2 ? def.ranks[0] : def.label;
  const distracted = session.workers.has(tower.id, "distracted"), spotted = session.workers.has(tower.id, "spotted"), hot = session.workers.has(tower.id, "overheated");
  return <Plate title={title} width={width} gap={8} padding={phone ? 10 : 12} label="Worker" role="dialog">
    <Row justify="between" gap={8}>
      <Text textStyle="small" text={`${def.label} · ${def.role}`} shrink minWidth={0} />
      <RuneView label={`Rank ${stats.level} of ${MAX_TOWER_LEVEL}`}><Pips count={MAX_TOWER_LEVEL} filled={() => stats.level} size={11} /></RuneView>
    </Row>
    {branch === null && !distracted && !spotted && !hot ? null : <Row gap={6}>
      {branch === null ? null : <Stamp text={branch.label} color={skin.colors.warn} size={11} />}
      {distracted ? <Stamp text="On phone" color="#7ab8ff" size={11} /> : null}
      {spotted ? <Stamp text="Spotted" color={skin.colors.bad} size={11} /> : null}
      {hot ? <Stamp text="Overheated" color="#ff9a4a" size={11} /> : null}
    </Row>}
    <RuneView layout="grid" columns={2} gap={5}>{lines.map((line) => <Row key={line.text} gap={5}>
      <Glyph name={line.glyph} size={15} color={line.dim === true ? DIM : INK} /><Text family={skin.fonts.display} size={12} color={line.dim === true ? DIM : INK}>{line.text}</Text>
    </Row>)}</RuneView>
    <GameButton size="sm" icon={icon("eye")} command={{ name: "cycleAim", input: { instanceId: tower.id } }} label={`Aim: ${AIM_LABEL[stats.aim] ?? stats.aim}`} {...(aimKey === null || phone ? {} : { keyName: aimKey })} />
    {GEAR[tower.kind] === undefined ? null : <GameButton size="sm" icon={icon("star")} command={{ name: "town.buy", input: { gear: tower.id } }}
      label={GEAR[tower.kind]!.label} tooltip={GEAR[tower.kind]!.detail}
      detail={bind(() => {
        const worn = session.sinks.gear.get(tower.id), left = Math.ceil(((worn?.untilMs ?? 0) - gameClockMs(ctx)) / 1000);
        return left > 0 ? `${left}s left` : `Gear · $${gearCost(tower.kind)}`;
      })} />}
    {options.length === 0 ? <Stamp text="Top of the ladder" color={skin.colors.good} /> : null}
    {fork ? <Text textStyle="label" color={skin.colors.warn}>Pick a career</Text> : null}
    <RuneView {...(fork ? { layout: "grid", columns: 2 } as const : {})} width={{ fraction: 1 }} gap={6}>{options.map((option) => {
      const ready = option.refusal === null, cost = -((option.cost["keep.gold"] as number | undefined) ?? 0);
      // A refused step still runs, so its "needs N more cash" reaches the notice feed.
      const run = () => ctx.game.commands.run("beacon.act", { action: option.action, target: tower.id });
      return fork
        ? <Ticket key={option.action} label={option.branchLabel ?? option.label} opacity={ready ? 1 : 0.65} run={run} {...(option.detail == null ? {} : { tooltip: option.detail })}
          stub={<Text family={skin.fonts.display} size={14} color={skin.colors.paperInk}>{`$${cost}`}</Text>}>
          <Text family={skin.fonts.display} size={12} color={skin.colors.paperInk}>{option.branchLabel ?? option.label}</Text>
        </Ticket>
        : <GameButton key={option.action} tone="primary" size="md" icon={icon("arrowUp")} label={`Promote: ${option.label}`} detail={`$${cost}`} opacity={ready ? 1 : 0.65} run={run}
          {...(option.detail == null ? {} : { tooltip: option.detail })} {...(upgradeKey === null || phone ? {} : { keyName: upgradeKey })} />;
    })}</RuneView>
    <GameButton size="sm" tone="danger" command={{ name: "beacon.act", input: { action: sellAction(tower.kind), target: tower.id } }} label="Let go" detail={`+$${refund}`}
      {...(sellKey === null || phone ? {} : { keyName: sellKey })} />
  </Plate>;
}
