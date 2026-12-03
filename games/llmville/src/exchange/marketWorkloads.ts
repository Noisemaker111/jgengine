import { BASE_MODELS } from "@llmville/game/models/baseModels";

const overtrainBrackets = [1, 2, 3, 4] as const;

export const marketWorkloads = BASE_MODELS
  .filter(model => model.sourceType === "open_source" && model.trainingMethod === "fine_tune" && model.requiredDataTokens > 0)
  .flatMap(model => overtrainBrackets.map(overtrainBracket => ({
    id: `${model.id}:${overtrainBracket}`,
    name: `${model.name} · ${overtrainBracket}× · ${(model.requiredDataTokens * overtrainBracket).toLocaleString()} tokens`,
    baseModelId: model.id,
    overtrainBracket,
  })));
