/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useRef, useState } from "@jgengine/core/ui/jsx";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@llmville/backend/convex/_generated/api";
import type { Id } from "@llmville/backend/convex/_generated/dataModel";
import type { VerifierId } from "@llmville/game/models/verification";
import { Button, C, ErrorText, FULL, Heading, Label, Muted, Panel, Stack, Text } from "../../ui/kit";

const verifiers = [
  { id: "format-v1", name: "Format verifier", terms: "Rewards a reply for using the right format, even if it picks the wrong route." },
  { id: "route-v1", name: "Route verifier", terms: "Rewards a reply only when it gives the correct route." },
] as const satisfies readonly { id: VerifierId; name: string; terms: string }[];

type Quote = NonNullable<FunctionReturnType<typeof api.verifiedTraining.state>>;
type Report = NonNullable<Quote["result"]>;
type TrainingActivity = { kind: "pending"; verifier: VerifierId } | { kind: "failed"; verifier: VerifierId; message: string } | null;

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const percent = (value: number) => `${number.format(value)}%`;
const verifierName = (id: VerifierId) => verifiers.find((verifier) => verifier.id === id)?.name;

function trainingFailure(reason: string): string {
  switch (reason) {
    case "insufficient_data": return "Collect more lab data tokens before starting this run.";
    case "already_training": return "Another training job is running in this lab.";
    case "training_slot_required": return "Assign an available, unreserved GPU to Training in GPU Jobs.";
    case "model_does_not_fit": return "No powered training GPU in this lab fits the model in FP16.";
    case "site_too_large": return "This site has too many installed objects to quote verified training.";
    case "unauthorized": case "lab_closing": case "ineligible_model": return "This model isn’t available for verified training.";
    default: return "Couldn’t start verified training. Check your training GPU and available data before retrying.";
  }
}

export function VerifiedTraining({ modelName, quote, selection, onSelect, activity, report, childName, onOpenChild, onStart, back }: {
  modelName: string;
  quote: Quote | null | undefined;
  selection: VerifierId | undefined;
  onSelect: (verifier: VerifierId) => void;
  activity: TrainingActivity;
  report: Report | undefined;
  childName: string | undefined;
  onOpenChild: () => void;
  onStart: (verifier: VerifierId) => void;
  back: () => void;
}) {
  const [exampleOpen, setExampleOpen] = useState(false);
  const busy = quote?.running === true || activity?.kind === "pending";
  const selectedCompleted = selection !== undefined && quote?.completedVerifiers.includes(selection) === true;
  const failure = activity?.kind === "failed" && activity.verifier === selection && activity.verifier !== quote?.runningVerifier
    && !selectedCompleted ? activity.message : undefined;
  const canStart = quote !== null && quote !== undefined && !busy && selection !== undefined
    && !selectedCompleted && quote.blockingReason === undefined;
  const startLabel = selection === undefined ? "Start verified training" : `Start with ${verifierName(selection)?.toLowerCase()}`;

  return <Stack width={FULL} gap={12}>
    <Button id="verified-training-back" tone="link" minHeight={44} onPress={back}>Back to model</Button>
    <Heading size={21} width={FULL}>{modelName}</Heading>
    <Muted width={FULL}>Your current version is the baseline. RL trains a separate child with a verifier that decides which practice answers earn reward. The parent stays unchanged.</Muted>
    {quote === undefined ? <Muted width={FULL} role="status">Checking training requirements…</Muted>
      : quote === null ? <ErrorText width={FULL}>Verified training is only available for eligible, revealed models you trained.</ErrorText>
      : <Panel shell="inset" width={FULL} gap={8}>
        <Label>CHOOSE A VERIFIER</Label>
        {verifiers.map(({ id, name, terms }) => {
          const selected = selection === id;
          const completed = quote.completedVerifiers.includes(id);
          return <Stack key={id} width={FULL} gap={4}>
            <Button id={`verified-training-${id}`} minHeight={44} width={FULL} label={name} onPress={() => onSelect(id)}
              {...(selected ? { border: { width: 1, color: C.teal }, fill: "#5fc2a828" } : {})}>
              <Text width={FULL} size={14} weight={800} color={selected ? C.teal : C.cream}>{`${name}${completed ? " · report" : quote.runningVerifier === id ? " · running" : ""}`}</Text>
            </Button>
            <Muted width={FULL} size={12}>{terms}</Muted>
          </Stack>;
        })}
        <Text width={FULL} size={14} weight={800}>{`${number.format(quote.dataTokens)} data tokens${quote.durationMs <= 0 ? "" : ` · ${number.format(quote.durationMs / 1000)} sec`}`}</Text>
        <Muted width={FULL} size={12}>Uses one available FP16-fit training GPU. Each verifier can train this version once.</Muted>
        {busy ? <Text role="status" width={FULL} color={C.amber}>{quote.runningVerifier
          ? `${verifierName(quote.runningVerifier)} running…` : "Submitting verified training…"}</Text>
          : selectedCompleted ? <Muted width={FULL}>{quote.completedVerifiers.length === verifiers.length
            ? "Both verifiers have run on this version. Select either one to revisit its report."
            : "This verifier has already run on this version. Pick the other verifier to train again."}</Muted>
          : quote.blockingReason === undefined ? null : <ErrorText width={FULL}>{trainingFailure(quote.blockingReason)}</ErrorText>}
        <Button id="verified-training-start" label={startLabel} tone="primary" minHeight={44} width={FULL} disabled={!canStart}
          onPress={() => { if (canStart) onStart(selection); }}>{startLabel}</Button>
        {failure === undefined ? null : <ErrorText width={FULL}>{failure}</ErrorText>}
      </Panel>}
    {selectedCompleted && report == null ? <Muted width={FULL} role="status">Loading comparison…</Muted> : null}
    {report == null ? null : <Panel shell="inset" width={FULL} gap={8}>
      <Label color={C.teal}>{report.childModelId === undefined ? "PARENT → TRAINED POLICY" : "PARENT → CHILD"}</Label>
      <Heading width={FULL} size={18}>{`${verifierName(report.verifier)} comparison`}</Heading>
      <Text width={FULL} size={15} weight={800}>{`Held-out routing accuracy: ${percent(report.parentAccuracyPct)} → ${percent(report.childAccuracyPct)}`}</Text>
      <Muted width={FULL} size={12}>Both versions answered the same unseen routing tasks. Only correct routes count here.</Muted>
      <Text width={FULL} size={15} weight={800}>{`Training reward: ${percent(report.parentRewardPct)} → ${percent(report.childRewardPct)}`}</Text>
      <Muted width={FULL} size={12}>This measures what the chosen verifier rewarded on practice tasks. Higher reward doesn’t guarantee better routing.</Muted>
      <Button id="verified-training-example" width={FULL} minHeight={44} label="Inspect training example" onPress={() => setExampleOpen(!exampleOpen)}>
        {exampleOpen ? "Hide training example" : "Inspect training example"}
      </Button>
      {exampleOpen ? <Panel shell="inset" width={FULL} gap={4}>
        <Label>TRAINING EXAMPLE</Label>
        <Text width={FULL} size={13}>{`Prompt: ${report.example.prompt}`}</Text>
        <Text width={FULL} size={13}>{`Expected: ${report.example.expected}`}</Text>
        <Text width={FULL} size={13}>{`Parent: ${report.example.parentAnswer}`}</Text>
        <Text width={FULL} size={13}>{`Child: ${report.example.childAnswer}`}</Text>
        <Text width={FULL} size={13} weight={800} color={report.example.childRewarded ? C.teal : C.amber}>
          {report.example.childRewarded ? "The verifier rewarded the child’s answer." : "The verifier did not reward the child’s answer."}
        </Text>
      </Panel> : null}
      {report.childModelId === undefined ? <Muted width={FULL}>The trained policy matched the parent. No duplicate checkpoint was created.</Muted> : <>
        <Muted width={FULL}>The parent is still yours. Serve the new child from the GPU Jobs model deck, or list it under Exchange → Checkpoints if it meets the license terms.</Muted>
        <Button id="verified-training-child" label="Open child model" width={FULL} minHeight={44} disabled={childName === undefined} onPress={onOpenChild}>
          {childName === undefined ? "Finding the child in your model deck…" : `Open ${childName}`}
        </Button>
      </>}
    </Panel>}
  </Stack>;
}

export function ConnectedVerifiedTraining({ gameId, modelId, modelName, modelNameFor, onOpenChild, back }: {
  gameId: Id<"games">;
  modelId: Id<"models">;
  modelName: string;
  modelNameFor: (modelId: Id<"models">) => string | undefined;
  onOpenChild: (modelId: Id<"models">) => void;
  back: () => void;
}) {
  const [selection, setSelection] = useState<VerifierId>();
  const [activity, setActivity] = useState<TrainingActivity>(null);
  const inFlight = useRef(false);
  const observedRun = useRef<VerifierId | undefined>(undefined);
  const quote = useQuery(api.verifiedTraining.state, { gameId, modelId });
  const selectedState = useQuery(api.verifiedTraining.state, selection !== undefined && quote?.completedVerifiers.includes(selection) && selection !== quote?.result?.verifier
    ? { gameId, modelId, verifier: selection }
    : "skip");
  const start = useMutation(api.verifiedTraining.start);
  useEffect(() => {
    if (quote == null) return;
    const previous = observedRun.current;
    observedRun.current = quote.runningVerifier;
    if (previous !== undefined && previous !== quote.runningVerifier && !quote.completedVerifiers.includes(previous)) {
      setActivity({ kind: "failed", verifier: previous, message: "Verified training ended without a result. Check your assigned training GPU before retrying." });
    }
  }, [quote]);
  const selectedReport = selection === quote?.result?.verifier ? quote?.result : selectedState?.result;
  const report = selection === undefined || !quote?.completedVerifiers.includes(selection) ? quote?.result : selectedReport;
  const childId = report?.childModelId;
  return <VerifiedTraining modelName={modelName} quote={quote} selection={selection} activity={activity} report={report}
    childName={childId === undefined ? undefined : modelNameFor(childId)} onOpenChild={() => { if (childId !== undefined) onOpenChild(childId); }}
    onSelect={(id) => {
      setSelection(id);
      setActivity((previous) => previous?.kind === "failed" ? null : previous);
    }}
    onStart={(verifier) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setActivity({ kind: "pending", verifier });
      void (async () => {
        try {
          const result = await start({ gameId, modelId, verifier });
          setActivity((previous) => result.ok ? previous?.kind === "pending" ? null : previous
            : { kind: "failed", verifier, message: trainingFailure(result.reason) });
        } catch {
          setActivity({ kind: "failed", verifier, message: "Couldn’t confirm this run. Check its status before trying again." });
        } finally {
          inFlight.current = false;
        }
      })();
    }} back={back} />;
}
