/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneAction, RuneLabel, RuneView, type RuneActionProps } from "@jgengine/core/ui/rune/primitives.view";
import { BODY, DISPLAY } from "../game/ui/theme";
import type { readStaff, StaffBlock, StaffCandidateId } from "./staff";

type StaffSheet = ReturnType<typeof readStaff>;
type Candidate = StaffSheet["candidates"][number];
type Worker = StaffSheet["workers"][number];

export interface StaffBookProps {
  staff: StaffSheet;
  canManage: boolean;
  message: string | null;
  close: () => void;
  hire: (candidateId: StaffCandidateId, blocks: StaffBlock[]) => void;
  schedule: (candidateId: StaffCandidateId, blocks: StaffBlock[]) => void;
}

const INK = "#39271d";
const OXBLOOD = "#8d332a";
const ENAMEL = "#194942";
const PAPER = "#fff0ce";
const RULE = "#caaa7d";
const GOLD = "#dfaa57";
const blocks = [
  ["opening", "Opening"],
  ["rush", "Rush"],
  ["close", "Close"],
] as const satisfies readonly (readonly [StaffBlock, string])[];
const duty = {
  "off-shift": "Off shift",
  idle: "On duty · Waiting",
  working: "On duty · Working",
  blocked: "Blocked",
  "en-route": "On duty · En route",
} satisfies Record<Worker["status"], string>;
const roles = { cashier: "Cashier", cook: "Cook", driver: "Driver" } satisfies Record<Candidate["role"], string>;
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function Stamp({ children, ...props }: RuneActionProps & { children: string }) {
  return <RuneAction label={children} minHeight={46} padding={[4, 9, 4, 9]} items="center" justify="center"
    border={{ color: INK, width: 1 }} radius={1} fill={GOLD} hover="#f6c97d" press="#bb8648" {...props}>
    <RuneLabel value={children} family={DISPLAY} size={18} color={INK} />
  </RuneAction>;
}

function Timecard({ candidate, worker, canManage, hire, schedule }: Pick<StaffBookProps, "canManage" | "hire" | "schedule"> &
  { candidate: Candidate; worker: Worker | undefined }) {
  const committed = worker?.blocks ?? [];
  const signature = blocks.filter(([block]) => committed.includes(block)).map(([block]) => block).join("/");
  const [draft, setDraft] = useState<{ signature: string; blocks: StaffBlock[] }>();
  const selected = draft?.signature === signature ? draft.blocks : committed;
  const editable = canManage && (worker !== undefined || candidate.lockReason === null);
  const changed = blocks.some(([block]) => committed.includes(block) !== selected.includes(block));
  const submit = worker === undefined ? hire : schedule;
  const disabled = !editable || (worker === undefined ? selected.length === 0 : !changed);

  return <RuneView gap={8}>
    <RuneView gap={2}>
      <RuneLabel value={worker ? "ON THE ROSTER" : "HIRING SLIP"} family={BODY} color={OXBLOOD} weight={800} size={12} tracking={1.4} />
      <RuneLabel value={candidate.name} family={DISPLAY} color={INK} size={33} />
      <RuneLabel value={`${roles[candidate.role]}   /   Skill ${(worker ?? candidate).skill}`} family={BODY} color={INK} weight={700} size={17} />
      <RuneLabel value={worker
        ? `${money(worker.wage)}/min   /   ${money(worker.wagesPaid)} paid`
        : `${money(candidate.hireCost)} to hire   /   ${money(candidate.wage)}/min`}
        family={BODY} color={INK} weight={700} size={15} />
    </RuneView>
    {worker || candidate.lockReason ? <RuneView border={{ width: 1, color: RULE }} padding={[4, 8, 5, 8]} gap={2}>
      <RuneLabel value={worker ? duty[worker.status] : "Hiring on hold"} family={BODY} size={16} weight={800}
        color={worker?.status === "blocked" || !worker ? OXBLOOD : ENAMEL} />
      <RuneLabel value={worker?.reason ?? candidate.lockReason ?? ""} family={BODY} size={15} color={INK} />
    </RuneView> : null}
    <RuneView height={1} fill={RULE} />
    <RuneLabel value="PUNCH SHIFT BLOCKS" family={BODY} size={12} weight={800} tracking={1.1} color={OXBLOOD} />
    <RuneView layout="row" gap={6} items="stretch">
      {blocks.map(([block, label]) => {
        const punched = selected.includes(block);
        const toggle = () => setDraft({ signature, blocks: blocks.filter(([other]) =>
          other === block ? !punched : selected.includes(other)).map(([other]) => other) });
        const marks = <>
          <RuneLabel value={label} family={BODY} weight={800} size={15} color={punched ? PAPER : INK} />
          <RuneLabel value={punched ? "• IN" : "– OUT"} family={BODY} weight={800} size={12} tracking={0.9}
            color={punched ? PAPER : OXBLOOD} />
        </>;
        const face = {
          grow: 1, width: { fraction: 0 }, minWidth: 62, minHeight: 48, padding: 3, gap: 1, items: "center", justify: "center",
          fill: punched ? ENAMEL : "#f0d8ac", border: { color: punched ? ENAMEL : RULE, width: 1 },
        } as const;
        return editable
          ? <RuneAction key={block} {...face} label={`${label} block: ${punched ? "in" : "out"}`}
            run={toggle} hover={punched ? "#28645b" : "#f8e4bf"} press={punched ? "#123b35" : "#d6b888"}>{marks}</RuneAction>
          : <RuneView key={block} {...face}>{marks}</RuneView>;
      })}
    </RuneView>
    {editable && selected.length === 0 ? <RuneLabel family={BODY} size={14} color={OXBLOOD}
      value={worker ? "All blocks out keeps this worker off the rota." : "Punch at least one block before hiring."} /> : null}
    {editable ? <Stamp run={() => submit(candidate.id, [...selected])} disabled={disabled}
      fill={disabled ? "#e0c69c" : GOLD}>{worker ? "Save rota" : "Approve hire"}</Stamp> : null}
  </RuneView>;
}

export function StaffBook({ staff, canManage, message, close, hire, schedule }: StaffBookProps) {
  const { width, height } = useRuneViewport();
  const [page, setPage] = useState(0);
  const candidate = staff.candidates[page];
  const worker = staff.workers.find(({ id }) => id === candidate?.id);
  const block = blocks.find(([id]) => id === staff.block)?.[1];
  const remaining = Math.max(0, Math.ceil(staff.blockRemaining));
  const clock = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;

  return <RuneView width={Math.min(396, width - 28)} fill={ENAMEL} padding={8} radius={4} gap={2} label="Vell’s staff rota"
    border={{ color: "#15302b", width: 2 }} shadow={{ x: 4, y: 5, blur: 0, color: "#19180fb8" }}>
    <RuneView items="center" height={17}>
      <RuneView width={118} height={14} layout="row" justify="between" items="center" padding={[0, 8, 0, 8]}
        border={{ color: "#70502b", width: 1 }} radius={2}
        gradient={{ angle: Math.PI / 2, stops: [[0, "#f3d596"], [0.54, GOLD], [1, "#9a6d39"]] }}>
        <RuneView width={4} height={4} fill="#70502b" radius={2} />
        <RuneView width={4} height={4} fill="#70502b" radius={2} />
      </RuneView>
    </RuneView>
    <RuneView fill={PAPER} padding={[9, 11, 10, 13]} gap={8}>
      <RuneView pin={[6, 0, null, 0]} width={1} fill="#cc8a73" />
      <RuneView layout="row" items="center" justify="between" gap={8}>
        <RuneView gap={0}>
          <RuneLabel value="VELL’S PIZZA   /   CREW" family={BODY} size={11} weight={800} color={OXBLOOD} tracking={1.2} />
          <RuneLabel value="Staff Rota" family={DISPLAY} size={34} color={INK} />
        </RuneView>
        <Stamp run={close} fill="#f1d9ad">Close book</Stamp>
      </RuneView>
      <RuneView layout="row" justify="between" items="center" gap={6} fill={ENAMEL} padding={[4, 7, 4, 7]}>
        <RuneLabel value={`${block}  /  ${clock}`} family={BODY} size={14} weight={800} color={PAPER} />
        <RuneLabel value={`Paid  ${money(staff.wagesPaid)}`} family={BODY} size={14} weight={700} color={PAPER} />
      </RuneView>
      <RuneView scroll maxHeight={Math.max(90, height - 192)} gap={8}>
        {!canManage ? <RuneLabel value="Read only · Management sets the rota." family={BODY} size={14} weight={700} color={OXBLOOD} /> : null}
        {message ? <RuneLabel value={message} family={BODY} size={15} weight={800} color={OXBLOOD} /> : null}
        {candidate ? <Timecard key={`${candidate.id}:${worker !== undefined}`} candidate={candidate}
          worker={worker} canManage={canManage} hire={hire} schedule={schedule} /> :
          <RuneLabel value="No timecards on file." family={BODY} size={16} color={INK} />}
      </RuneView>
      {staff.candidates.length > 1 ? <RuneView layout="row" justify="between" items="center" gap={6}>
        <Stamp run={() => setPage((page + staff.candidates.length - 1) % staff.candidates.length)} minWidth={68} fill="#f1d9ad">Back</Stamp>
        <RuneLabel value={`SLIP ${page + 1} / ${staff.candidates.length}`} family={BODY} size={12} weight={800} color={OXBLOOD} tracking={1} />
        <Stamp run={() => setPage((page + 1) % staff.candidates.length)} minWidth={68} fill="#f1d9ad">Next</Stamp>
      </RuneView> : null}
    </RuneView>
  </RuneView>;
}
