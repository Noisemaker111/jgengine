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
import { AttentionMug, DIM, FIRE, Glyph, GOLD, Heading, INK, Plank, Row, Sheet, Tag, Text, usePhone } from "./look";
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
  return <Sheet label={title} width={720}>
    <RuneView items="center" gap={4}>
      <AttentionMug size={phone ? 36 : 40} strength={victory ? 1 : 0} />
      <Heading size={phone ? 24 : 30} align="center">{title}</Heading>
      <Text size={14} color={DIM} align="center">{overtime ? `The town held out until wave ${wave}, deep into the ${eraOf(wave).label}.` : victory ? "The town stayed present. Nobody even checked their phone." : "The whole town is staring at a screen. Try again tomorrow."}</Text>
      {overtime ? null : <Row gap={4} label={`${view.stars} stars on ${difficulty.label}`}>
        {Array.from({ length: 3 + difficulty.bonusStar }, (_, index) => <Glyph key={index} name="star" size={24} color={index < view.stars ? "#ffd84a" : "#1b2420"} />)}
        <Tag>{difficulty.label.toUpperCase()}</Tag>
      </Row>}
    </RuneView>
    <RuneView layout="grid" columns={2} responsive={{ phone: { columns: 1 } }} gap={6}>
      {lines.map(([label, value]) => <Row key={label} justify="between" gap={10} padding={[2, 10, 2, 0]}><Tag>{label.toUpperCase()}</Tag><Text size={14}>{value}</Text></Row>)}
    </RuneView>
    <SeasonMap target={target} setTarget={setTarget} />
    <Row gap={6} label="Between days">
      <Plank tone={board === "union" ? "enamel" : "plank"} minHeight={30} padding={[3, 12, 3, 12]} run={() => setBoard("union")}>Union Hall</Plank>
      <Plank tone={board === "council" ? "enamel" : "plank"} minHeight={30} padding={[3, 12, 3, 12]} run={() => setBoard("council")}>Town Council</Plank>
    </Row>
    {board === "union" ? <UnionHall /> : <WarCouncil />}
    <Tag color={FIRE}>TAKE ONE PERK INTO TOMORROW</Tag>
    <RuneView layout="grid" columns={3} responsive={{ phone: { columns: 1 } }} gap={8}>
      {view.account.offer.map((id) => {
        const boon = boonDef(id);
        return <Plank key={id} variant="parchment" layout="stack" items="start" gap={3} label={boon?.label ?? id} run={() => choose(id)}>
          <Row gap={5}><Glyph name="star" size={13} color="#c8245a" /><Text size={14} weight={700} color="#3a2a12">{boon?.label ?? id}</Text></Row>
          <Text size={12} color="#5a4520">{boon?.detail ?? ""}</Text>
        </Plank>;
      })}
    </RuneView>
    <Row gap={6} label="Next run">
      <Plank grow={1} tone={view.nextMode === "day" ? "enamel" : "plank"} minHeight={30} command={{ name: "campaign.mode", input: { mode: "day" } }}>Next: a day (12 waves)</Plank>
      <Plank grow={1} tone={view.nextMode === "overtime" ? "enamel" : "plank"} minHeight={30} command={{ name: "campaign.mode", input: { mode: "overtime" } }}>Next: Overtime (endless)</Plank>
    </Row>
    <Plank tone="enamel" run={() => choose(null)}>{target === here ? (view.nextMode === "overtime" ? "Work Overtime" : "Clock in again") : `Clock in at ${MAPS[target].label}`}</Plank>
  </Sheet>;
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
      <Tag color={FIRE}>{progress.held === progress.total ? "SEASON KEPT: EVERY DISTRICT HELD" : `THE SEASON · ${progress.held} OF ${progress.total} DISTRICTS HELD`}</Tag>
      <Text size={12} color={DIM}>Next day opens on the district you pick</Text>
    </Row>
    <RuneView layout="grid" columns={MAP_IDS.length} responsive={{ phone: { columns: 1 } }} gap={8}>
      {MAP_IDS.map((id, index) => {
        const open = districtOpen(state, id), stars = districtStars(state, id), picked = target === id;
        return <Plank key={id} variant="parchment" layout="stack" items="start" gap={2} disabled={!open} opacity={open ? 1 : 0.55}
          border={{ width: picked ? 3 : 1, color: picked ? "#c8245a" : "#9c7f4c" }} label={`${MAPS[id].label}${open ? "" : ", locked"}`}
          tooltip={open ? MAPS[id].detail : `Hold ${MAPS[MAP_IDS[index - 1]!].label} for two stars to open it`} run={() => { if (open) setTarget(id); }}>
          <Row gap={4} justify="between" width={{ fraction: 1 }}>
            <Text size={14} weight={700} color="#3a2a12">{`${index + 1}. ${MAPS[id].label}`}</Text>
            {id === here ? <Tag color="#8a2414">HERE</Tag> : null}
          </Row>
          {open
            ? <Row gap={2}>{Array.from({ length: 3 }, (_, star) => <Glyph key={star} name="star" size={13} color={star < stars ? "#d9a514" : "#cbb98f"} />)}</Row>
            : <Text size={12} color="#6a4a2a">{`Locked: two stars on ${MAPS[MAP_IDS[index - 1]!].label}`}</Text>}
        </Plank>;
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
      <Row gap={5}><Glyph name="star" size={14} color={GOLD} /><Text size={15} weight={700}>{`Town Council · ${view.free} of ${view.points} free`}</Text></Row>
      <Row gap={4} label="Next day shift">{DIFFICULTY_IDS.map((id) =>
        <Plank key={id} tone={view.difficulty === id ? "enamel" : "plank"} minHeight={30} padding={[3, 9, 3, 9]} tooltip={DIFFICULTIES[id].detail}
          command={{ name: "campaign.difficulty", input: { difficulty: id } }}>{DIFFICULTIES[id].label}</Plank>)}</Row>
    </Row>
    <RuneView layout="grid" columns={3} responsive={{ phone: { columns: 1 } }} gap={8}>
      {branches.map((branch) => <RuneView key={branch.id} gap={4}>
        <Tag>{branch.label.toUpperCase()}</Tag>
        {COUNCIL_NODES.filter((node) => node.branch === branch.id).map((node) => {
          const rank = tree.rank(node.id), open = tree.canSpend(node.id);
          return <Plank key={node.id} variant="keystone" minHeight={26} padding={[2, 8, 2, 8]} layout="row" justify="between"
            fill={rank > 0 ? "#2f7a5a" : "#2a2f3a"} opacity={open.ok || rank > 0 ? 1 : 0.6}
            tooltip={`${node.detail}${open.ok ? "" : ` — ${open.reason}`}`} label={node.label}
            command={{ name: "council.rank", input: { node: node.id } }}>
            <Text size={12} color={INK}>{node.label}</Text><Text size={12} color={rank > 0 ? GOLD : DIM}>{`${rank}/${node.maxRank ?? 1}`}</Text>
          </Plank>;
        })}
      </RuneView>)}
    </RuneView>
    {view.points > view.free ? <Plank minHeight={30} command={{ name: "council.reset" }}>Vacate every seat</Plank> : null}
  </RuneView>;
}
