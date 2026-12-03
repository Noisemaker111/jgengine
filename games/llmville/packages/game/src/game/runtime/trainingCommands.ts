import { defineCommand } from "@jgengine/core/commands/commandRunner";
import type { GameRuntimeSnapshot } from "@jgengine/core/runtime/snapshot";
import {
  placedRackAssignmentMap,
  placedRackSnapshots,
  listPlacedObjects,
  type PlacedRackObject,
} from "@llmville/game/datacenter/placedObjects";
import { isRecord } from "@jgengine/core/data/untyped";
import {
  readFiniteNumber,
  readString,
  readStringArray,
} from "@llmville/game/game/runtime/commandInput";
import { chargeCurrency, currencyBalance } from "@llmville/game/game/runtime/economy";
import {
  enqueueTraining,
  readTrainingState,
  writeTrainingState,
} from "@llmville/game/game/runtime/trainingQueue";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { decideTrainingStart, type TrainingStartDecision } from "@llmville/game/models/trainingTransition";

export const START_TRAINING_COMMAND = "startTraining";

const UNKNOWN_PLAYER = "Unknown player";

export interface StartTrainingCommandInput {
  baseModelId: string;
  overtrainBracket: number | null;
  isUnlocked: boolean;
  trainingDurationMultiplier: number;
  powerCapacityKw: number;
  liveModelIds: string[];
  chunkKeys: string[];
}

function parseStartTrainingInput(input: unknown): StartTrainingCommandInput | null {
  if (!isRecord(input)) return null;
  const { isUnlocked, overtrainBracket: rawBracket } = input;
  const baseModelId = readString(input["baseModelId"]);
  const trainingDurationMultiplier = readFiniteNumber(input["trainingDurationMultiplier"]);
  const powerCapacityKw = readFiniteNumber(input["powerCapacityKw"]);
  const liveModelIds = readStringArray(input["liveModelIds"]);
  const chunkKeys = readStringArray(input["chunkKeys"]);
  const overtrainBracket = readFiniteNumber(rawBracket);
  if (
    baseModelId === null
    || trainingDurationMultiplier === null
    || powerCapacityKw === null
    || liveModelIds === null
    || chunkKeys === null
    || (rawBracket != null && overtrainBracket === null)
    || typeof isUnlocked !== "boolean"
  ) {
    return null;
  }
  return {
    baseModelId,
    overtrainBracket,
    isUnlocked,
    trainingDurationMultiplier,
    powerCapacityKw,
    liveModelIds,
    chunkKeys,
  };
}

function ownedRacks(snapshot: GameRuntimeSnapshot, actorUserId: string): PlacedRackObject[] {
  return listPlacedObjects(snapshot).filter(
    (object): object is PlacedRackObject => object.kind === "rack" && object.ownerUserId === actorUserId,
  );
}

function decide(
  snapshot: GameRuntimeSnapshot,
  input: StartTrainingCommandInput,
  actorUserId: string,
  nowMs: number,
): TrainingStartDecision {
  const racks = ownedRacks(snapshot, actorUserId);
  return decideTrainingStart({
    baseModel: getBaseModelDefinition(input.baseModelId),
    isUnlocked: input.isUnlocked,
    ...(input.overtrainBracket === null ? {} : { overtrainBracket: input.overtrainBracket }),
    gameDataTokens: currencyBalance(snapshot, actorUserId, "data"),
    hasActiveTraining: readTrainingState(snapshot, actorUserId, nowMs).queue.jobs.length > 0,
    racks: placedRackSnapshots(racks),
    computeAssignments: placedRackAssignmentMap(racks, new Set(input.liveModelIds)),
    trainingDurationMultiplier: input.trainingDurationMultiplier,
    powerCapacityKw: input.powerCapacityKw,
    startedBy: actorUserId,
    now: nowMs,
  });
}

export const startTrainingCommand = defineCommand({
  access: "server",
  parse: parseStartTrainingInput,
  scope: ({ chunkKeys }) => ({ players: "actor", chunkKeys }),
  validate(snapshot, input, actorUserId, nowMs) {
    if (snapshot.players[actorUserId] === undefined) return { reason: UNKNOWN_PLAYER };
    const decision = decide(snapshot, input, actorUserId, nowMs);
    return decision.started ? null : { reason: decision.reason };
  },
  apply(snapshot, input, actorUserId, nowMs) {
    const decision = decide(snapshot, input, actorUserId, nowMs);
    if (!decision.started) return snapshot;

    const state = readTrainingState(snapshot, actorUserId, nowMs);
    const enqueued = enqueueTraining(state.queue, decision.spec);
    if (!enqueued.ok) return snapshot;

    let next = snapshot;
    if (decision.reserveDataTokens > 0) {
      const charge = chargeCurrency(snapshot, {
        userId: actorUserId,
        currency: "data",
        amount: decision.reserveDataTokens,
        type: "expense_training",
        description: `Training ${decision.spec.baseModelId}`,
      });
      if (!charge.ok) return snapshot;
      next = charge.snapshot;
    }

    return writeTrainingState(next, actorUserId, {
      queue: enqueued.state,
      lastTickAtMs: nowMs,
    });
  },
});
