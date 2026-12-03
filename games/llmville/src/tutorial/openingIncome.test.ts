import { expect, test } from "bun:test";

import { STARTER_RACK_CATALOG_ID } from "@llmville/game/infrastructure/catalog";
import { assignmentKey, normalizeHardwareInventory } from "@llmville/game/infrastructure/infrastructure";
import { decideLaunchLicensedBaseServe } from "@llmville/game/models/trainingTransition";
import { TUTORIAL_TRAIN_BASE_MODEL_ID } from "@llmville/game/tutorial/tutorialProgress";

import { deriveWorldSceneSummary } from "../infrastructure/infrastructure";

test("the client's live rate joins a model document _id to its real serving assignment", () => {
  const base = decideLaunchLicensedBaseServe({
    baseModelId: TUTORIAL_TRAIN_BASE_MODEL_ID, modelCatalog: {}, totalVramGb: 6, now: 0,
  });
  if (!base.launched) throw new Error(base.reason);
  const modelId = "licensed-base";
  const world = {
    racks: [{
      id: "rack", rackType: STARTER_RACK_CATALOG_ID, x: 0, y: 0, z: 0, createdAt: 0, rotationY: 0,
      installedHardwareModuleIds: ["gpu_1" as const],
    }],
    models: [{ ...base.model, _id: modelId }],
    isTraining: false, hardwareInventory: normalizeHardwareInventory({}), powerCapacityKw: 600,
  };
  expect(deriveWorldSceneSummary({ ...world, computeAssignments: {} }).servingIncomeRate).toBe(0);
  const assigned = deriveWorldSceneSummary({
    ...world, computeAssignments: { [assignmentKey("rack", 0)]: { lane: "serving", targetModelId: modelId } },
  });
  expect(assigned.servingIncomeRate).toBeGreaterThan(0);
  expect(assigned.servingThroughputTps).toBeGreaterThan(0);
});
