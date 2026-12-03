import { describe, expect, test } from "bun:test";
import { defaultOpeningChoice, openingGuideStep, parseOpeningChoice, type OpeningSignals } from "./openingGuide";
import { MIN_SCRAPED_DATA_TOKENS } from "./tutorialProgress";

const empty: OpeningSignals = {
  rackPlaced: false, rackInStock: false, gpuInStock: false, gpuInstalled: false,
  dataTokens: 0, trainingGpuAssigned: false, training: false, trainingResult: null,
  baseDeployed: false, baseEarning: false,
};
const equipped = { ...empty, rackPlaced: true, gpuInstalled: true };

describe("optional starter guides", () => {
  test("both paths start at the open floor and advance after one installed GPU", () => {
    for (const path of ["train", "serve"] as const) {
      expect(openingGuideStep(path, empty)).toBe("buy_rack");
      expect(openingGuideStep(path, { ...empty, rackInStock: true })).toBe("place_rack");
      expect(openingGuideStep(path, { ...empty, rackPlaced: true })).toBe("buy_gpu");
      expect(openingGuideStep(path, { ...empty, rackPlaced: true, gpuInStock: true })).toBe("install_gpu");
    }
    expect(openingGuideStep("train", equipped)).toBe("collect_data");
    expect(openingGuideStep("serve", equipped)).toBe("choose_base");
  });

  test("Train stops collecting at the real data minimum, reuses the card and ends at reveal without serving", () => {
    expect(openingGuideStep("train", { ...equipped, dataTokens: MIN_SCRAPED_DATA_TOKENS - 1 })).toBe("collect_data");
    const collected = { ...equipped, dataTokens: MIN_SCRAPED_DATA_TOKENS, baseEarning: true };
    expect(openingGuideStep("train", collected)).toBe("assign_training");
    expect(openingGuideStep("train", { ...collected, trainingGpuAssigned: true })).toBe("start_training");
    expect(openingGuideStep("train", { ...equipped, training: true })).toBe("assign_training");
    expect(openingGuideStep("train", { ...equipped, training: true, trainingGpuAssigned: true })).toBe("training");
    expect(openingGuideStep("train", { ...equipped, trainingResult: "hidden" })).toBe("reveal");
    expect(openingGuideStep("train", { ...equipped, trainingResult: "revealed" })).toBe("complete");
  });

  test("Serve requires compatible deployment and income, not data, training or a reveal", () => {
    expect(openingGuideStep("serve", { ...equipped, trainingResult: "revealed" })).toBe("choose_base");
    expect(openingGuideStep("serve", { ...equipped, baseDeployed: true })).toBe("assign_serving");
    expect(openingGuideStep("serve", { ...equipped, baseDeployed: true, baseEarning: true })).toBe("complete");
  });

  test("legacy saves remain usable and switching checks the existing lab rather than replaying old stages", () => {
    expect(defaultOpeningChoice(undefined)).toBeNull();
    expect(defaultOpeningChoice("complete")).toBe("skipped");
    for (const legacy of ["buy_gpus", "install_gpus", "license_scraper", "fine_tune", "reveal_model", "serve"]) {
      expect(defaultOpeningChoice(legacy)).toBeNull();
    }
    expect(parseOpeningChoice("skipped")).toBe("skipped");
    expect(parseOpeningChoice("reset")).toBeNull();
    const continuing = { ...equipped, dataTokens: MIN_SCRAPED_DATA_TOKENS, baseDeployed: true };
    expect(openingGuideStep("train", continuing)).toBe("assign_training");
    expect(openingGuideStep("serve", continuing)).toBe("assign_serving");
  });
});
