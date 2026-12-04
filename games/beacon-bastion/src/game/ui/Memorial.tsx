/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { useGameStore } from "@jgengine/core/ui/hooks.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";

import { campaign, COUNCIL_NODES, councilPoints, councilTree, DIFFICULTIES, DIFFICULTY_IDS } from "../campaign";
import { keep } from "../keep";
import { currentWaveNumber } from "../session";
import { bountyReadout } from "../waves/bounty";
import { boonDef, carriedRelic, legacy, relicBountyScale } from "../waves/legacy";
import { eraOf } from "../waves/endless";
import { isOvertime, waveTotal } from "../waves/mode";
import { GameButton, Tab, Ticket } from "@jgengine/core/ui/game/parts.view";
import { AttentionMug, Glyph, GOLD, Heading, icon, Label, Overlay, PAPER_INK, Row, Text, usePhone } from "./look";
import { activeMap, MAP_IDS, MAPS, type MapId } from "../../maps";
import { districtOpen, districtStars, nextDistrict, seasonProgress } from "../season";
import { travelTo } from "../travel";
import { duesFor } from "../union";
import { UnionHall } from "./UnionHall";

/**
 * The end-of-day chalkboard: what the day paid, what it banked, the town council between days and
 * the perks the next day may open with. One board for a held street and a lost one alike.
 */
export function Memorial() {
  const outcome = useGameStore((c) => (keep.of(c).fact("keep.held") === true ? "held" : keep.of(c).fact("keep.fallen") === true ? "fallen" : null));
  if (outcome === null) return null;
  return <MemorialStone victory={outcome === "held"} />;
}

function MemorialStone({ victory }: { victory: boolean }) {
  const ctx = useGameContext(), phone = usePhone();
  const view = useGameStore((c) => {
    const account = legacy.read(c);
    const career = campaign.read(c);
    return { earned: keep.of(c).num("keep.bounty_earned"), stars: keep.of(c).num("keep.stars"), difficulty: career.difficulty, account, nextMode: career.mode,
      place: keep.of(c).num("keep.board_place"), best: career.overtime[0]?.wave ?? 0 };
  });
  const wave = Math.max(1, Math.min(waveTotal(), currentWaveNumber()));
  const overtime = isOvertime();
  const readout = bountyReadout(wave, view.earned, relicBountyScale(view.account));
  const relic = carriedRelic(view.account);
  const here = activeMap();
  // The season map's pick: the district the next day opens on. A held day points at the next one.
  const [target, setTarget] = useState<MapId>(() => (victory ? nextDistrict(campaign.read(ctx), here) ?? here : here));
  const choose = (boon: string | null) => {
    ctx.game.commands.run("legacy.choose", { boon });
    if (target !== here) void travelTo(ctx, target);
  };
  const lines: [string, string][] = [
    overtime ? ["Night reached", `wave ${wave} · ${eraOf(wave).label}`] : ["Waves reached", `${wave} / ${waveTotal()}`],
    ...(overtime ? [["Overtime board", view.place > 0 ? `#${view.place} · best wave ${view.best}` : `missed it · best wave ${view.best}`] as [string, string]] : []),
    ["Kill pay earned", `${readout.earned} cash`],
    ["Kill pay", `${readout.opening} → ${readout.closing} cash (×${readout.scale.toFixed(2)})`],
    ["Cash banked", `${view.account.bankedGold}`],
    ["Seniority", String(view.account.standing)],
    ["Perk carried", relic === null ? "none" : relic.label],
    ["Union dues earned", `+${duesFor(victory, wave, view.stars)}`],
  ];
  const [board, setBoard] = useState<"union" | "council">("union");
  const difficulty = DIFFICULTIES[view.difficulty];
  const title = overtime ? "Overtime's Over" : victory ? "The Street Held" : "Total Distraction";
  const clockIn = target === here ? (view.nextMode === "overtime" ? "Work Overtime" : "Clock in again") : `Clock in at ${MAPS[target].label}`;
  return <Overlay label={title} width={720}>
    <RuneView items="center" gap={4}>
      <AttentionMug size={phone ? 36 : 44} strength={victory ? 1 : 0} />
      <Heading size={phone ? 24 : 32} align="center">{title}</Heading>
      {overtime ? <Tab text={`Wave ${wave} · ${eraOf(wave).label}`} /> : <Row gap={4} label={`${view.stars} stars on ${difficulty.label}`}>
        {Array.from({ length: 3 + difficulty.bonusStar }, (_, index) => <Glyph key={index} name="star" size={26} color={index < view.stars ? "#ffd84a" : "#0e2a29"} />)}
      </Row>}
    </RuneView>
    <GameButton tone="primary" size="lg" icon={icon("megaphone")} label={clockIn} run={() => choose(null)} />
    <RuneView layout="grid" columns={2} responsive={{ phone: { columns: 1 } }} gap={4}>
      {lines.map(([label, value]) => <Row key={label} justify="between" gap={10} padding={[2, 10, 2, 0]}><Label>{label}</Label><Text family="Bungee" size={13}>{value}</Text></Row>)}
    </RuneView>
    <Label color={GOLD}>Take one perk into tomorrow</Label>
    <RuneView layout="grid" columns={3} responsive={{ phone: { columns: 1 } }} gap={8}>
      {view.account.offer.map((id) => {
        const boon = boonDef(id);
        return <Ticket key={id} label={boon?.label ?? id} run={() => choose(id)} stub={<Glyph name="star" size={18} color="#c8245a" />}>
          <Text family="Bungee" size={12} color={PAPER_INK}>{boon?.label ?? id}</Text>
          <Text family="Baloo 2" size={11} color="#6a5038">{boon?.detail ?? ""}</Text>
        </Ticket>;
      })}
    </RuneView>
    <SeasonMap target={target} setTarget={setTarget} />
    <Row gap={6} label="Between days">
      <GameButton size="sm" tone={board === "union" ? "primary" : "secondary"} label="Union Hall" run={() => setBoard("union")} />
      <GameButton size="sm" tone={board === "council" ? "primary" : "secondary"} label="Town Council" run={() => setBoard("council")} />
    </Row>
    {board === "union" ? <UnionHall /> : <WarCouncil />}
    <Row gap={6} label="Next run">
      <GameButton grow={1} size="sm" tone={view.nextMode === "day" ? "primary" : "secondary"} label="Next: a day" detail="12 waves" command={{ name: "campaign.mode", input: { mode: "day" } }} />
      <GameButton grow={1} size="sm" tone={view.nextMode === "overtime" ? "primary" : "secondary"} label="Next: Overtime" detail="Endless" command={{ name: "campaign.mode", input: { mode: "overtime" } }} />
    </Row>
  </Overlay>;
}

/**
 * The season map: the town's districts in order, each with its best stars, locked until the one
 * before it is held. Picking an open district sends the next day there.
 */
function SeasonMap({ target, setTarget }: { target: MapId; setTarget: (id: MapId) => void }) {
  const state = useGameStore((c) => campaign.read(c));
  const here = activeMap(), progress = seasonProgress(state);
  return <RuneView gap={6} label="Season map">
    <Row justify="between" gap={8}>
      <Label color={GOLD}>{progress.held === progress.total ? "The season is kept" : `The season · ${progress.held}/${progress.total} held`}</Label>
      <Text textStyle="small">Pick tomorrow's district</Text>
    </Row>
    <RuneView layout="grid" columns={MAP_IDS.length} responsive={{ phone: { columns: 1 } }} gap={8}>
      {MAP_IDS.map((id, index) => {
        const open = districtOpen(state, id), stars = districtStars(state, id), picked = target === id;
        return <Ticket key={id} disabled={!open} opacity={open ? 1 : 0.7} label={`${MAPS[id].label}${open ? "" : ", locked"}`}
          tooltip={open ? MAPS[id].detail : `Hold ${MAPS[MAP_IDS[index - 1]!].label} for two stars to open it`} run={() => setTarget(id)}
          {...(!open ? { stamp: { text: "Locked" } } : picked ? { stamp: { text: id === here ? "Here" : "Next", color: "#2a6a2a" } } : {})}
          stub={<Text family="Bungee" size={16} color={PAPER_INK}>{String(index + 1)}</Text>}>
          <Text family="Bungee" size={12} color={PAPER_INK}>{MAPS[id].label}</Text>
          <Row gap={2}>{Array.from({ length: 3 }, (_, star) => <Glyph key={star} name="star" size={13} color={star < stars ? "#d9a514" : "#cbb98f"} />)}</Row>
        </Ticket>;
      })}
    </RuneView>
  </RuneView>;
}

/**
 * The town council: the best stars on each shift are its points, spent on seats that strengthen a
 * trade, the town budget or the town's two big buttons. The next day's shift is chosen here too.
 */
function WarCouncil() {
  const view = useGameStore((c) => {
    const state = campaign.read(c), tree = councilTree(c);
    return { difficulty: state.difficulty, points: councilPoints(state), free: tree.pointsAvailable(),
      seats: COUNCIL_NODES.map((node) => `${node.id}:${tree.rank(node.id)}:${tree.canSpend(node.id).ok}`).join(",") };
  });
  const ctx = useGameContext(), tree = councilTree(ctx);
  const branches = [{ id: "union", label: "Labor Union" }, { id: "budget", label: "Town Budget" }, { id: "rituals", label: "Town Rituals" }];
  return <RuneView gap={8} padding={[10, 0, 4, 0]} label="Town council">
    <Row justify="between" gap={8}>
      <Row gap={5}><Glyph name="star" size={14} color={GOLD} /><Text family="Bungee" size={13}>{`Town Council · ${view.free}/${view.points} free`}</Text></Row>
      <Row gap={4} label="Next day shift">{DIFFICULTY_IDS.map((id) =>
        <GameButton key={id} size="sm" tone={view.difficulty === id ? "primary" : "secondary"} tooltip={DIFFICULTIES[id].detail}
          command={{ name: "campaign.difficulty", input: { difficulty: id } }} label={DIFFICULTIES[id].label} />)}</Row>
    </Row>
    <RuneView layout="grid" columns={3} responsive={{ phone: { columns: 1 } }} gap={8}>
      {branches.map((branch) => <RuneView key={branch.id} gap={4}>
        <Label>{branch.label}</Label>
        {COUNCIL_NODES.filter((node) => node.branch === branch.id).map((node) => {
          const rank = tree.rank(node.id), open = tree.canSpend(node.id);
          return <GameButton key={node.id} size="sm" tone={rank > 0 ? "primary" : "secondary"} opacity={open.ok || rank > 0 ? 1 : 0.6}
            tooltip={`${node.detail}${open.ok ? "" : ` — ${open.reason}`}`} label={node.label} detail={`${rank}/${node.maxRank ?? 1}`}
            command={{ name: "council.rank", input: { node: node.id } }} />;
        })}
      </RuneView>)}
    </RuneView>
    {view.points > view.free ? <GameButton size="sm" tone="quiet" command={{ name: "council.reset" }} label="Vacate every seat" /> : null}
  </RuneView>;
}
