import { useCallback, useEffect, useMemo, useRef, useState } from "@jgengine/core/ui/jsx";
import { useMutation } from "convex/react";

import { api } from "@llmville/backend/convex/_generated/api";
import { RACK_CATALOG, getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { computeAssignmentStats, getRackInstalledHardware } from "@llmville/game/infrastructure/infrastructure";
import { defaultOpeningChoice, openingGuideStep, parseOpeningChoice, type OpeningChoice, type OpeningStep } from "@llmville/game/tutorial/openingGuide";
import { normalizeTutorialStage } from "@llmville/game/tutorial/tutorialMachine";
import type { TutorialStage } from "@llmville/game/tutorial/tutorialStages";

import { placedRackAssignmentInputs } from "../infrastructure/infrastructure";
import { wrapMutation } from "../runtime/engineAccess";
import { engineActions } from "../runtime/gameEngine";
import type { WorldViewModel } from "../runtime/worldViewModel";

const HIGHLIGHT: Partial<Record<OpeningStep, TutorialStage>> = {
  place_rack: "place_rack",
  install_gpu: "install_gpus",
  collect_data: "scrape_tokens",
  start_training: "fine_tune",
  reveal: "reveal_model",
};

interface OpeningPreference {
  choice: OpeningChoice;
  served: boolean;
}

export interface TutorialViewModel {
  choice: OpeningChoice;
  step: OpeningStep | null;
  select: (choice: OpeningChoice) => void;
  isTouch: boolean;
  tutorialStarted: boolean;
  tutorialCompleted: boolean;
  tutorialStage: TutorialStage;
  maxSingleGpuVramGb: number;
}

export function openingTutorialView(
  world: WorldViewModel, preference: OpeningPreference, select: TutorialViewModel["select"], isTouch: boolean,
): TutorialViewModel {
  const { choice, served } = preference;
  const models = world.userModels ?? [];
  const trained = models.filter((model) => model.isLicensedBaseServe !== true);
  const bases = models.filter((model) => model.isLicensedBaseServe === true && model.launchState === "serving");
  const maxSingleGpuVramGb = Math.max(0, ...world.racks.flatMap(getRackInstalledHardware).map((id) => getHardwareDefinition(id).vramGb));
  const liveBaseIncome = world.servingIncomeRate > 0 && bases.length > 0 && (() => {
    const { servingByModel } = computeAssignmentStats(placedRackAssignmentInputs(world.racks), world.computeAssignments);
    return bases.some((model) => {
      const assigned = servingByModel.get(model.id);
      return assigned !== undefined && assigned.tflops > 0 && assigned.vramGb + 1e-6 >= model.footprintGb;
    });
  })();
  const path = choice === "train" || choice === "serve" ? choice : null;
  const step = path === null ? null : openingGuideStep(path, {
    rackPlaced: world.racks.length > 0,
    rackInStock: RACK_CATALOG.some((rack) => (world.buildInventory[rack.id] ?? 0) > 0),
    gpuInStock: Object.values(world.hardwareInventory).some((amount) => amount > 0),
    gpuInstalled: maxSingleGpuVramGb > 0,
    dataTokens: world.dataTokens,
    trainingGpuAssigned: world.trainingGpus > 0,
    training: world.isTraining,
    trainingResult: trained.some((model) => model.isRevealed) ? "revealed" : trained.length > 0 ? "hidden" : null,
    baseDeployed: bases.some((model) => model.footprintGb <= maxSingleGpuVramGb + 1e-6),
    baseEarning: served || liveBaseIncome,
  });
  return {
    choice, step, select, isTouch, maxSingleGpuVramGb,
    tutorialStarted: path !== null,
    tutorialCompleted: choice === "skipped" || step === "complete",
    tutorialStage: (step === null ? undefined : HIGHLIGHT[step]) ?? "complete",
  };
}

export function useTutorialState({ world, isTouch }: { world: WorldViewModel; isTouch: boolean }): TutorialViewModel {
  const { engine, game, routeGameId, canEditGame, servingIncomeRate } = world;
  const key = `llmville:opening-guide:${routeGameId}`;
  const stored = useMemo<OpeningPreference | null>(() => {
    try {
      const value = JSON.parse(globalThis.localStorage.getItem(key) ?? "null");
      return value === null ? null : { choice: parseOpeningChoice(value.choice), served: value.served === true };
    } catch {
      return null;
    }
  }, [key]);
  const [current, setCurrent] = useState<{ key: string; preference: OpeningPreference } | null>(null);
  const preference = current?.key === key
    ? current.preference
    : stored ?? { choice: defaultOpeningChoice(game?.tutorialStage), served: false };
  const save = useCallback((next: OpeningPreference) => {
    setCurrent({ key, preference: next });
    try { globalThis.localStorage.setItem(key, JSON.stringify(next)); } catch {}
  }, [key]);
  const tutorial = openingTutorialView(world, preference, (choice) => save({ ...preference, choice }), isTouch);
  useEffect(() => {
    if (tutorial.choice === "serve" && tutorial.step === "complete" && !preference.served) {
      save({ ...preference, served: true });
    }
  }, [preference, save, tutorial.choice, tutorial.step]);

  const gameId = game?._id;
  const stage = game?.tutorialStage;
  const words = game?.tutorialWords ?? 0;
  const hydrated = useRef<{ engine: typeof engine; gameId: typeof gameId } | null>(null);
  useEffect(() => {
    if (gameId == null || (hydrated.current?.engine === engine && hydrated.current.gameId === gameId)) return;
    hydrated.current = { engine, gameId };
    engine.dispatch(engineActions.hydrateTutorialProgress(normalizeTutorialStage(stage), words));
  }, [engine, gameId, stage, words]);

  const setTutorialProgress = useMutation(api.world.setTutorialProgress);
  const earning = servingIncomeRate > 0;
  useEffect(() => {
    if (!canEditGame || gameId == null || stage === "complete" || !earning) return;
    void wrapMutation("setTutorialProgress", setTutorialProgress({ gameId, tutorialStage: "complete", tutorialWords: words }));
  }, [canEditGame, earning, gameId, setTutorialProgress, stage, words]);

  return tutorial;
}
