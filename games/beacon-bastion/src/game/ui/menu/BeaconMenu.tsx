/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useMemo, useState, type ReactNode } from "@jgengine/core/ui/jsx";
import { RuneLabel, RuneLayers, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { createRuneFlow, type RuneFlow } from "@jgengine/core/ui/rune/primitives";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { useSaveSlots, relativeSavedAt } from "@jgengine/core/save/saveSlots.view";
import { slotNumber, slotText, type SaveSlotMeta } from "@jgengine/core/save/saveSlots";
import { useOptionalGamePhase } from "@jgengine/core/ui/hooks.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";
import type { GameContext } from "@jgengine/core/runtime/gameContext";

import { DIFFICULTIES, DIFFICULTY_IDS, type DifficultyId } from "../../campaign";
import { BEACON_CREDITS } from "../../credits";
import { resumeRun, withdrawToTitle } from "../../menu";
import { KEEP_LABEL, beaconSave, beaconSlots, keepCanCheckpoint, keepForNewRun, keepOpens, newestKeepSlot, refreshBeaconSlots, saveToSlot } from "../../save";
import { currentWaveNumber, session } from "../../session";
import { keepProfile } from "../../thumbs";
import { waveTotal } from "../../waves/mode";
import type { RunMode } from "../../waves/mode";
import { GameButton, Pips, Plate, Stamp, Tab, Ticket, useGameSkin } from "@jgengine/core/ui/game/parts.view";
import { AttentionMug, BLOOD, DIM, GOLD, Glyph, Heading, icon, INK, Label, PAPER_INK, Row, Text, usePhone } from "../look";
import { StoneSettings } from "./StoneSettings";
import { MAP_IDS, MAPS, type MapId } from "../../../maps";
import { newDayStarting, openKeep } from "../../travel";
import { menuFocus, onMenuFocus } from "./menuFocus";


/** Names a shift manager can sign with on a pad or a phone, where no keyboard is at hand. */
const ROSTER = ["Dot Moreno", "Hank Pruitt", "June Okafor", "Sal Benedetti", "Rita Kowalski"];

/** Roman numerals for the wave the door hanger is printed with. */
function roman(value: number): string {
  const table: [number, string][] = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let left = Math.max(0, Math.floor(value)), out = "";
  for (const [step, glyph] of table) while (left >= step) { out += glyph; left -= step; }
  return out === "" ? "0" : out;
}

/** A letter, digit, space or apostrophe typed onto the time card, from the key that was pressed. */
function typed(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code === "Space") return " ";
  if (code === "Minus") return "-";
  if (code === "Quote") return "'";
  return null;
}
const titleCase = (name: string) => name.replace(/(^|\s)([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase());

type Busy = (label: string, work: () => Promise<unknown>) => Promise<void>;

/** The front-end: the title is the town's enamel sign over a column of weighty buttons; the pause is a DO NOT DISTURB door hanger. */
export function BeaconMenu() {
  const ctx = useGameContext(), phase = useOptionalGamePhase();
  const [busy, setBusy] = useState<string | null>(null);
  const run: Busy = async (label, work) => {
    if (busy !== null) return;
    setBusy(label);
    try { await Promise.all([work(), new Promise((resolve) => setTimeout(resolve, 320))]); }
    finally { setBusy(null); }
  };
  if (phase !== "menu" && phase !== "paused") return null;
  return <>
    {phase === "menu" ? <TitleMenu key="title" run={run} /> : <PauseBanner key="pause" ctx={ctx} run={run} />}
    {busy === null ? null : <RuneView anchor="fill" fill="#0b1014e0" modal items="center" justify="center" gap={12} role="status" label={busy}>
      <AttentionMug size={74} strength={1} /><Heading size={22}>{busy}</Heading>
    </RuneView>}
  </>;
}

function useFlow(routes: readonly string[], initial: (flow: RuneFlow) => void): RuneFlow {
  const flow = useMemo(() => {
    const f = createRuneFlow(Object.fromEntries(routes.map((id) => [id, { layer: "screen" as const, pause: false, capture: true }])));
    f.push("main"); initial(f);
    return f;
  }, []);
  useEffect(() => {
    return onMenuFocus(() => { flow.clear(); flow.push("main"); if (menuFocus.id !== null && flow.routes[menuFocus.id] !== undefined) flow.push(menuFocus.id); });
  }, [flow]);
  return flow;
}

/** One menu screen: a dark wash and the screen's own column, Back on Escape. */
function Screen({ children, back, width = 760 }: { children: ReactNode; back?: () => void; width?: number }) {
  const viewport = useRuneViewport(), phone = viewport.width < 600;
  return <RuneView anchor="fill" gradient={{ angle: 180, stops: [[0, "#0b1218e8"], [0.6, "#10202ad0"], [1, "#1a2a30a8"]] }} padding={phone ? [16, 10, 16, 10] : [32, 40, 32, 40]} {...(back === undefined ? {} : { onBack: back })}>
    <RuneView anchor="center" width={Math.min(width, viewport.width - (phone ? 20 : 64))} maxHeight={viewport.height - 32} gap={phone ? 10 : 14}>{children}</RuneView>
  </RuneView>;
}

/** A menu button: every press on the front-end answers with the confirm cue. */
function MenuButton({ wide = true, ...props }: Parameters<typeof GameButton>[0] & { wide?: boolean }) {
  return <GameButton cue="confirm" {...(wide ? { width: { fraction: 1 } } : {})} {...props} />;
}

function TitleMenu({ run }: { run: Busy }) {
  const ctx = useGameContext(), phone = usePhone(), { height } = useRuneViewport(), skin = useGameSkin();
  const keeps = useSaveSlots(beaconSlots), recent = newestKeepSlot(), newKeep = keepForNewRun();
  const [commander, setCommander] = useState(keepProfile.commander ?? ""), [difficulty, setDifficultyChoice] = useState<DifficultyId>("fulltime");
  const [mode, setMode] = useState<RunMode>("day");
  const flow = useFlow(["main", "new", "keeps", "board", "settings", "credits"], (f) => { if (menuFocus.id !== null && f.routes[menuFocus.id] !== undefined) f.push(menuFocus.id); });
  useEffect(() => { void refreshBeaconSlots(ctx); }, [ctx]);
  const back = () => { if (flow.read().length > 1) { flow.pop(); menuFocus.id = null; } };
  const open = (slot: string) => void run("Opening the street", () => openKeep(ctx, slot));
  const raise = (slot: string) => run("Unlocking the shops", () => {
    ctx.game.commands.run("menu.start", { slot, difficulty, mode, commander });
    return newDayStarting();
  });
  const held = keeps.filter((slot) => !slot.empty).length;
  const backButton = <MenuButton tone="quiet" size="md" label="Back" run={back} />;
  return <RuneLayers flow={flow}>{(entry) => {
    if (entry.kind === "main") return <Screen width={460}>
      <RuneView items="center" gap={phone ? 4 : 8}>
        <AttentionMug size={phone ? 48 : 64} strength={1} />
        <Plate padding={phone ? 10 : 16} gap={0} items="center">
          <RuneLabel value="DO NOT" textStyle="title" size={phone ? 34 : 54} align="center" />
          <RuneLabel value="DISTURB" textStyle="title" size={phone ? 34 : 54} color={skin.colors.accent} align="center" />
        </Plate>
        <Tab text="The last analog town" />
      </RuneView>
      <RuneView gap={8} width={{ fraction: 1 }} maxHeight={height - (phone ? 260 : 330)} scroll>
        {newKeep === null ? null : <MenuButton tone="primary" size="lg" label="New Day" detail={`Open ${KEEP_LABEL[newKeep] ?? newKeep}`} run={() => ctx.game.commands.run("menu.pane", { pane: "new" })} />}
        {recent === null ? null : <MenuButton tone={newKeep === null ? "primary" : "secondary"} label="Continue" detail={recent.name ?? KEEP_LABEL[recent.id] ?? recent.id} run={() => void open(recent.id)} />}
        <MenuButton label="Streets" detail={`${held} of ${keeps.length} kept`} run={() => { flow.push("keeps"); void refreshBeaconSlots(ctx); }} />
        <MenuButton label="Overtime Board" detail={overtimeHint(keeps)} run={() => { flow.push("board"); void refreshBeaconSlots(ctx); }} />
        <Row gap={8}>
          <MenuButton size="sm" label="Settings" run={() => ctx.game.commands.run("menu.pane", { pane: "settings" })} wide={false} grow={1} />
          <MenuButton size="sm" label="Credits" run={() => ctx.game.commands.run("menu.pane", { pane: "credits" })} wide={false} grow={1} />
        </Row>
      </RuneView>
    </Screen>;
    if (entry.kind === "new") return <Screen back={back} width={520}>
      <Commission slot={newKeep} commander={commander} setCommander={setCommander} difficulty={difficulty} setDifficulty={setDifficultyChoice} mode={mode} setMode={setMode} onBegin={() => { if (newKeep !== null) void raise(newKeep); }} />
      {backButton}
    </Screen>;
    if (entry.kind === "keeps") return <Screen back={back} width={900}>
      <Heading align="center">Streets</Heading>
      <RuneView scroll maxHeight={height - 170} gap={10}>
        <RuneView layout="grid" columns={3} responsive={{ phone: { columns: 1 } }} gap={10}>
          {keeps.map((slot) => <KeepNiche key={slot.id} slot={slot} recent={slot.id === recent?.id} onTake={() => void (slot.empty ? raise(slot.id) : open(slot.id))} />)}
        </RuneView>
      </RuneView>
      {backButton}
    </Screen>;
    if (entry.kind === "settings") return <Screen back={back} width={640}>
      <Heading align="center">Settings</Heading>
      <Plate padding={phone ? 8 : 12}><RuneView scroll maxHeight={height - 190}><StoneSettings /></RuneView></Plate>
      {backButton}
    </Screen>;
    if (entry.kind === "board") return <Screen back={back} width={520}><OvertimeBoard keeps={keeps} />{backButton}</Screen>;
    return <Screen back={back} width={640}><Credits height={height} />{backButton}</Screen>;
  }}</RuneLayers>;
}

/** The deepest Overtime night any kept career has worked. */
function overtimeHint(keeps: readonly SaveSlotMeta[]): string {
  const best = Math.max(0, ...keeps.map((slot) => slotNumber(slot, "overtime") ?? 0));
  return best > 0 ? `Deepest night: wave ${best}` : "Endless night";
}

/** Every kept career's deepest Overtime night, deepest first, as a board of slips. */
function OvertimeBoard({ keeps }: { keeps: readonly SaveSlotMeta[] }) {
  const skin = useGameSkin();
  const rows = keeps
    .filter((slot) => !slot.empty && (slotNumber(slot, "overtime") ?? 0) > 0)
    .map((slot) => ({ id: slot.id, wave: slotNumber(slot, "overtime") ?? 0, who: slotText(slot, "character") ?? KEEP_LABEL[slot.id] ?? slot.id }))
    .sort((a, b) => b.wave - a.wave);
  return <Plate title="Overtime board" gap={8} label="Overtime board">
    <Text textStyle="small">Dial-up, smartphones, then AI. No end.</Text>
    {rows.length === 0 ? <Ticket><Text family={skin.fonts.display} size={14} color={PAPER_INK}>No night worked yet</Text></Ticket> : rows.map((row, index) =>
      <Ticket key={row.id} stub={<Text family={skin.fonts.display} size={16} color={PAPER_INK}>{`#${index + 1}`}</Text>}>
        <Row justify="between"><Text family={skin.fonts.display} size={14} color={PAPER_INK}>{row.who}</Text><Text family={skin.fonts.display} size={14} color="#8a2414">{`Wave ${row.wave}`}</Text></Row>
      </Ticket>)}
  </Plate>;
}

/** The New Day time card: a paper slip with the shift manager's name punched in, the shift, the work and which street opens. */
function Commission({ slot, commander, setCommander, difficulty, setDifficulty: choose, mode, setMode, onBegin }: {
  slot: string | null; commander: string; setCommander: (name: string) => void; difficulty: DifficultyId; setDifficulty: (id: DifficultyId) => void;
  mode: RunMode; setMode: (mode: RunMode) => void; onBegin: () => void;
}) {
  const skin = useGameSkin();
  const [signing, setSigning] = useState(false);
  const label = slot === null ? "No street available" : (KEEP_LABEL[slot] ?? slot);
  const nextName = () => { const at = ROSTER.indexOf(commander); setCommander(ROSTER[(at + 1) % ROSTER.length] ?? ""); };
  const sign = (code: string) => {
    if (code === "Enter" || code === "Escape" || code === "Tab") { setSigning(false); return; }
    if (code === "Backspace") { setCommander(commander.slice(0, -1)); return; }
    const letter = typed(code);
    if (letter !== null && commander.length < 24) setCommander(titleCase(commander + letter));
  };
  return <Plate title="Time Card" gap={8} label="Time Card">
    <Label>Shift manager</Label>
    <RuneView layout="row" gap={6} items="center" {...(signing ? { onKey: sign } : {})}>
      <Ticket grow={1} label="Shift manager name" run={() => setSigning(!signing)} {...(signing ? { stamp: { text: "Typing", color: "#2a6a2a" } } : {})}>
        <Text family={skin.fonts.display} size={15} color={commander === "" ? "#8a7454" : PAPER_INK}>{commander === "" ? (signing ? "Type your name, Enter to punch in" : "Sign your name") : signing ? `${commander}|` : commander}</Text>
      </Ticket>
      <GameButton size="sm" label="Next name" run={nextName} />
    </RuneView>
    <Label>Shift</Label>
    <RuneView layout="grid" columns={3} responsive={{ phone: { columns: 1 } }} gap={6} label="Difficulty">
      {DIFFICULTY_IDS.map((id) => <GameButton key={id} size="sm" tone={difficulty === id ? "primary" : "secondary"} label={DIFFICULTIES[id].label} run={() => choose(id)} tooltip={DIFFICULTIES[id].detail} />)}
    </RuneView>
    <Text textStyle="small">{DIFFICULTIES[difficulty].detail}</Text>
    <Label>Work</Label>
    <RuneView layout="grid" columns={2} gap={6} label="Run kind">
      <GameButton size="sm" tone={mode === "day" ? "primary" : "secondary"} label="A day" detail="12 waves" run={() => setMode("day")} />
      <GameButton size="sm" tone={mode === "overtime" ? "primary" : "secondary"} label="Overtime" detail="Endless" run={() => setMode("overtime")} />
    </RuneView>
    <Text textStyle="small">{mode === "day" ? "Twelve waves; each held street opens the next" : "No end. How deep can the town stay present?"}</Text>
    <Row gap={10} justify="center" label="Streets">
      {beaconSlots.list().map((entry) => <Row key={entry.id} gap={4}>
        <Pips count={1} filled={() => (entry.id === slot ? 1 : 0)} size={10} />
        <Text family={skin.fonts.display} size={11} color={entry.id === slot ? skin.colors.ink : DIM}>{KEEP_LABEL[entry.id] ?? entry.id}</Text>
      </Row>)}
    </Row>
    <GameButton tone="primary" size="lg" cue="confirm" icon={icon("megaphone")} label={`Open ${label}`} disabled={slot === null} run={onBegin} />
  </Plate>;
}

/** One kept street on its plate: last capture or a cold mug, manager, wave, cash, attention. */
function KeepNiche({ slot, recent, onTake }: { slot: SaveSlotMeta; recent: boolean; onTake: () => void }) {
  const label = KEEP_LABEL[slot.id] ?? slot.id, thumb = slotText(slot, "thumbnail");
  const wave = slotNumber(slot, "wave"), gold = slotNumber(slot, "gold"), lives = slotNumber(slot, "lives");
  return <Plate title={label} gap={6} items="center" tone={recent ? "accent" : "face"} label={label}>
    {thumb === null
      ? <RuneView height={90} width={{ fraction: 1 }} fill="#0e2a29" items="center" justify="center"><AttentionMug size={44} strength={slot.empty ? 0 : 0.55} /></RuneView>
      : <RuneView height={90} width={{ fraction: 1 }} image={thumb} fit="cover" clip />}
    {slot.empty ? <RuneView label="Closed for business"><Stamp text="Closed for business" color={DIM} size={11} /></RuneView> : <Text textStyle="small">{slotText(slot, "character") ?? slot.name ?? label}</Text>}
    {slot.empty ? null : <Row gap={10}>
      {wave === null ? null : <Row gap={3}><Glyph name="megaphone" size={13} /><Text family="Bungee" size={13}>{`W${wave}`}</Text></Row>}
      {gold === null ? null : <Text family="Bungee" size={13} color={GOLD}>{`$${gold}`}</Text>}
      {lives === null ? null : <Row gap={3}><Glyph name="coffee" size={13} color={BLOOD} /><Text family="Bungee" size={13}>{String(lives)}</Text></Row>}
    </Row>}
    {slot.empty || keepOpens(slot) ? null : <Text textStyle="small">An older build kept this street</Text>}
    {!keepOpens(slot) ? null : <Text textStyle="small">{`${MAPS[(slotText(slot, "map") as MapId | null) ?? "main-street"]?.label ?? "Main Street"} · season ${slotNumber(slot, "season") ?? 0}/${MAP_IDS.length}`}</Text>}
    {slot.empty || slot.savedAt === undefined ? null : <Text textStyle="small">{`Kept ${relativeSavedAt(slot.savedAt)}`}</Text>}
    <GameButton tone={slot.empty ? "secondary" : "primary"} width={{ fraction: 1 }} size="sm" label={slot.empty ? `Open ${label}` : `Return to ${label}`} disabled={!slot.empty && !keepOpens(slot)} run={onTake} />
  </Plate>;
}

function Credits({ height }: { height: number }) {
  return <Plate title="Credits" gap={8} label="Credits">
    <RuneView scroll maxHeight={height - 160} gap={8}>
      {BEACON_CREDITS.sections.map((section) => <RuneView key={section.heading} gap={3}>
        <Label>{section.heading}</Label>
        {section.entries.map((entry) => <Text key={entry.label} textStyle="small" color={INK}>{[entry.label, entry.detail, entry.href].filter(Boolean).join(" · ")}</Text>)}
      </RuneView>)}
      {BEACON_CREDITS.notice === undefined ? null : <Text textStyle="small">{BEACON_CREDITS.notice}</Text>}
    </RuneView>
  </Plate>;
}

/** The pause: a DO NOT DISTURB door hanger with the wave printed in Roman numerals and the verbs under it. */
function PauseBanner({ ctx, run }: { ctx: GameContext; run: Busy }) {
  const phone = usePhone(), { height } = useRuneViewport(), skin = useGameSkin();
  const [notice, setNotice] = useState<string | null>(null), [confirming, setConfirming] = useState(false);
  const flow = useFlow(["main", "settings", "credits"], (f) => { if (menuFocus.id === "settings" || menuFocus.id === "credits") f.push(menuFocus.id); });
  const back = () => { if (flow.read().length > 1) { flow.pop(); menuFocus.id = null; } else resumeRun(ctx); };
  const slot = beaconSave(ctx).slot(), keepName = KEEP_LABEL[slot] ?? slot;
  const write = () => { setConfirming(false); void run("Saving the street", async () => { await saveToSlot(ctx, slot); setNotice(`Kept on ${keepName}`); }); };
  const save = () => { if (!keepCanCheckpoint(ctx) && beaconSlots.get(slot)?.empty === false) setConfirming(true); else write(); };
  const wave = Math.min(currentWaveNumber(), waveTotal()), standing = session.creeps.size;
  return <RuneLayers flow={flow}>{(entry) => {
    if (entry.kind === "settings") return <Screen back={back} width={640}><Heading align="center">Settings</Heading><Plate padding={phone ? 8 : 12}><RuneView scroll maxHeight={height - 190}><StoneSettings /></RuneView></Plate><MenuButton tone="quiet" label="Back" run={back} /></Screen>;
    if (entry.kind === "credits") return <Screen back={back} width={640}><Credits height={height} /><MenuButton tone="quiet" label="Back" run={back} /></Screen>;
    return <Screen back={back} width={phone ? 340 : 400}>
      <RuneView items="center" gap={8} padding={phone ? [18, 14, 22, 14] : [22, 24, 28, 24]} fill={skin.colors.accent} border={{ width: 3, color: skin.colors.edge }}
        shape={{ points: [[0, 6], [38, 6], [40, 0], [60, 0], [62, 6], [100, 6], [100, 100], [0, 100]], viewBox: [100, 100] }} label="Day paused">
        <AttentionMug size={44} strength={1} />
        <RuneLabel value="DO NOT DISTURB" textStyle="title" size={phone ? 26 : 32} align="center" color={skin.colors.accentInk} />
        <Text textStyle="label" color="#ffe0ea">{`WAVE ${roman(wave)} · ${standing} GADGET${standing === 1 ? "" : "S"} ON THE STREET`}</Text>
        <RuneView gap={6} width={{ fraction: 1 }} padding={[8, 0, 0, 0]}>
          <MenuButton tone="secondary" size="lg" label="Back to work" run={() => ctx.game.commands.run("run.resume", {})} />
          {confirming
            ? <RuneView gap={6}><Text textStyle="small" color="#fff4e0" align="center">{`Replace the saved day on ${keepName}?`}</Text>
              <Row gap={6}><MenuButton size="sm" label="Replace" run={write} wide={false} grow={1} /><MenuButton size="sm" label="Keep it" run={() => setConfirming(false)} wide={false} grow={1} /></Row></RuneView>
            : <MenuButton size="sm" label={`Save ${keepName}`} run={save} />}
          <Row gap={6}>
            <MenuButton size="sm" label="Settings" run={() => ctx.game.commands.run("menu.pane", { pane: "settings" })} wide={false} grow={1} />
            <MenuButton size="sm" label="Credits" run={() => ctx.game.commands.run("menu.pane", { pane: "credits" })} wide={false} grow={1} />
          </Row>
          <MenuButton size="sm" tone="danger" label={keepCanCheckpoint(ctx) ? "Clock out to title" : "Clock out without saving"} run={() => void run("Saving the street", () => withdrawToTitle(ctx, slot))} />
        </RuneView>
        <Text textStyle="small" color="#ffe0ea" role="status" align="center">{notice ?? "Esc to get back to work"}</Text>
      </RuneView>
    </Screen>;
  }}</RuneLayers>;
}
