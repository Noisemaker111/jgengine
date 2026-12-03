import { MIN_SCRAPED_DATA_TOKENS } from "./tutorialProgress";

export type OpeningPath = "train" | "serve";
export type OpeningChoice = OpeningPath | "skipped" | null;
export type OpeningStep =
  | "buy_rack" | "place_rack" | "buy_gpu" | "install_gpu"
  | "collect_data" | "assign_training" | "start_training" | "training" | "reveal"
  | "choose_base" | "assign_serving" | "complete";

export interface OpeningSignals {
  rackPlaced: boolean;
  rackInStock: boolean;
  gpuInStock: boolean;
  gpuInstalled: boolean;
  dataTokens: number;
  trainingGpuAssigned: boolean;
  training: boolean;
  trainingResult: "hidden" | "revealed" | null;
  baseDeployed: boolean;
  baseEarning: boolean;
}

export function openingGuideStep(path: OpeningPath, signals: OpeningSignals): OpeningStep {
  if (path === "train" && signals.trainingResult === "revealed") return "complete";
  if (path === "serve" && signals.baseEarning) return "complete";
  if (path === "train" && signals.trainingResult === "hidden") return "reveal";
  if (!signals.rackPlaced) return signals.rackInStock ? "place_rack" : "buy_rack";
  if (!signals.gpuInstalled) return signals.gpuInStock ? "install_gpu" : "buy_gpu";
  if (path === "serve") return signals.baseDeployed ? "assign_serving" : "choose_base";
  if (signals.training) return signals.trainingGpuAssigned ? "training" : "assign_training";
  if (signals.dataTokens < MIN_SCRAPED_DATA_TOKENS) return "collect_data";
  return signals.trainingGpuAssigned ? "start_training" : "assign_training";
}

export function parseOpeningChoice(value: unknown): OpeningChoice {
  return value === "train" || value === "serve" || value === "skipped" ? value : null;
}

export function defaultOpeningChoice(legacyStage: string | undefined): OpeningChoice {
  return legacyStage === "complete" ? "skipped" : null;
}
