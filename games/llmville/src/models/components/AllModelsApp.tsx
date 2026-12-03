/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useState } from "@jgengine/core/ui/jsx";

import type { BaseModelLibraryEntry } from "../training";
import type { TutorialStage } from "@llmville/game/tutorial/tutorialStages";
import { TUTORIAL_TRAIN_BASE_MODEL_ID } from "@llmville/game/tutorial/tutorialProgress";
import { computeModelVramFootprintGb } from "@llmville/game/models/quantization";

import { BaseModelCard } from "./ModelCard";
import { ModelDetailView } from "./ModelDetailView";
import { Button, C, FULL, Icon, Label, Row, Stack, Text } from "../../ui/kit";

function useTrainingCountdownSeconds(isTraining: boolean, trainingEndsAt: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isTraining || trainingEndsAt == null) return;
    setNow(Date.now());
    const intervalId = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(intervalId);
  }, [isTraining, trainingEndsAt]);

  if (!isTraining || trainingEndsAt == null) return null;
  return Math.max(0, Math.ceil((trainingEndsAt - now) / 1000));
}

interface AllModelsAppProps {
  tutorialStarted: boolean;
  tutorialCompleted: boolean;
  tutorialStage: TutorialStage;
  servingVramGb: number;
  servingGuide?: "choose" | "assign" | undefined;
  onOpenGpuJobs?: (() => void) | undefined;
  baseModelLibrary: readonly BaseModelLibraryEntry[];
  isTraining: boolean;
  trainingEndsAt: number | null;
  trainingBaseModelId: string | null;
  lastUnlockedBaseModelId: string | null;
  postTrainError: string | null;
  onDismissPostTrainError: () => void;
  estimateTrainingDurationSeconds: (model: BaseModelLibraryEntry, overtrainBracket?: number) => number;
  onCommitFineTune: (model: BaseModelLibraryEntry) => void;
  onStartPostTraining: (baseModelId: string, options?: { overtrainBracket?: number }) => void;
  onUnlockBaseModel: (baseModelId: string, amount?: number) => void;
  onLaunchLicensedBaseServe: (baseModelId: string) => void;
}

export function AllModelsApp({
  tutorialStarted,
  tutorialCompleted,
  tutorialStage,
  servingVramGb,
  servingGuide,
  onOpenGpuJobs,
  baseModelLibrary,
  isTraining,
  trainingEndsAt,
  trainingBaseModelId,
  lastUnlockedBaseModelId,
  postTrainError,
  onDismissPostTrainError,
  estimateTrainingDurationSeconds,
  onCommitFineTune,
  onStartPostTraining,
  onUnlockBaseModel,
  onLaunchLicensedBaseServe,
}: AllModelsAppProps) {
  const [detailBaseModelId, setDetailBaseModelId] = useState<string | null>(null);
  const trainingCountdownSeconds = useTrainingCountdownSeconds(isTraining, trainingEndsAt);

  const highlighted = (id: string) => tutorialStarted && !tutorialCompleted
    && tutorialStage === "fine_tune" && id === TUTORIAL_TRAIN_BASE_MODEL_ID;
  const act = (baseModel: BaseModelLibraryEntry) => {
    if (baseModel.actionKind === "unlock") { onUnlockBaseModel(baseModel.id, baseModel.licenseCost); return; }
    if (baseModel.actionKind !== "train") return;
    if (baseModel.trainingMethod === "fine_tune" && baseModel.sourceType === "open_source") onCommitFineTune(baseModel);
    else onStartPostTraining(baseModel.id);
  };
  const detailModel = detailBaseModelId === null ? undefined : baseModelLibrary.find((entry) => entry.id === detailBaseModelId);
  const starterModel = baseModelLibrary.find((entry) => entry.id === TUTORIAL_TRAIN_BASE_MODEL_ID);

  return <Stack width={FULL} gap={12}>
    {postTrainError == null ? null : <Row gap={10} items="start" padding={[10, 12, 10, 14]} radius={12} fill="#e0a95c1a" border={{ width: 1, color: "#e0a95c40" }} width={FULL}>
      <Text size={12} color={C.amber} grow={1} shrink>{postTrainError}</Text>
      <Button tone="ghost" minHeight={28} padding={4} label="Dismiss error" onPress={onDismissPostTrainError}><Icon name="close" size={14} color={C.amber} /></Button>
    </Row>}
    <Row justify="between" width={FULL}>
      <Label>BASE MODELS</Label>
      {isTraining ? <Label color={C.amber}>JOB RUNNING</Label> : null}
    </Row>
    {servingGuide === "choose" && starterModel !== undefined ? <Text size={12} color={C.teal}>{`${starterModel.name} fits one Sprout 60. Larger bases can use the combined memory of multiple GPUs.`}</Text> : null}
    {servingGuide === "assign" && onOpenGpuJobs !== undefined ? <Row width={FULL}>
      <Text size={12} color={C.teal} grow={1} shrink>Assign enough GPU memory to the base model to start earning.</Text>
      <Button tone="secondary" minHeight={40} onPress={onOpenGpuJobs}>Open GPU jobs</Button>
    </Row> : null}
    {baseModelLibrary.map((baseModel) => {
      const footprintGb = computeModelVramFootprintGb(baseModel.paramsB, "fp16");
      return <BaseModelCard
        key={baseModel.id}
        model={baseModel}
        highlight={highlighted(baseModel.id)}
        justUnlocked={baseModel.id === lastUnlockedBaseModelId}
        estimatedTrainingDurationSeconds={baseModel.actionKind === "train" ? estimateTrainingDurationSeconds(baseModel) : undefined}
        onPrimaryAction={() => act(baseModel)}
        serveBase={!baseModel.canServeBase ? undefined : footprintGb <= servingVramGb
          ? { launch: () => onLaunchLicensedBaseServe(baseModel.id) }
          : { requiredVramGb: footprintGb }}
        onViewDetail={setDetailBaseModelId}
        trainingSecondsRemaining={baseModel.id === trainingBaseModelId ? trainingCountdownSeconds : null}
      />;
    })}
    {detailBaseModelId === null ? null : <ModelDetailView
      baseModelId={detailBaseModelId}
      initialMode="base"
      estimatedTrainingDurationSeconds={detailModel?.actionKind === "train" ? estimateTrainingDurationSeconds(detailModel) : undefined}
      onClose={() => setDetailBaseModelId(null)}
    />}
  </Stack>;
}
