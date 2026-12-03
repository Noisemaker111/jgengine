/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { act, type ReactNode } from "@jgengine/core/ui/jsx";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneNode, nativeLabel, nativeTreeHost, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";
import { RuneRoot } from "@jgengine/core/ui/rune/primitives.view";
import { STARTER_RACK_CATALOG_ID } from "@llmville/game/infrastructure/catalog";
import { assignmentKey } from "@llmville/game/infrastructure/infrastructure";
import type { Id } from "@llmville/backend/convex/_generated/dataModel";

import { InferenceApp } from "../../inference/components/InferenceApp";
import { llmvilleTheme } from "../../ui/theme";
import type { GameUserModel } from "../models";
import { buildBaseModelLibrary } from "../training";
import { BaseModelCard, RevealedModelCard } from "./ModelCard";
import { ModelDetailView } from "./ModelDetailView";
import ModelRevealOverlay from "./ModelRevealOverlay";

const noop = () => {};
const model: GameUserModel = {
  id: "test-model" as GameUserModel["id"],
  name: "Test Model",
  qualityTier: "common",
  isRevealed: true,
  launchState: "owned",
  moneyPerToken: 0.06,
  tokensPerSecond: 6.016723640764074,
  tokensPerToken: 0.012671708605361636,
  estimatedIncomePerSecond: 1,
  trainingDataTokens: 7800,
  tflopsUsed: 123.456789,
  paramsB: 2,
  precision: "fp16",
  precisionLabel: "FP16",
  footprintGb: 4,
  benchmarkScore: 62,
};

async function withModelUi(view: ReactNode, assert: (nodes: () => RuneNode[]) => void | Promise<void>) {
  const container = new RuneNode("container");
  const root = new Root(nativeTreeHost(noop), container, "model-stats");
  await act(() => root.render(<RuneViewport width={1280} height={720}><RuneRoot theme={llmvilleTheme}>{view}</RuneRoot></RuneViewport>));
  try {
    await assert(() => visibleNativeNodes(container));
  } finally {
    await act(() => root.render(null));
  }
}

function text(nodes: RuneNode[]): string[] {
  return nodes.filter((node) => node.tag === "rune-text").map(nativeLabel);
}

test("both model card types render bounded throughput and data yield", async () => {
  const baseModel = buildBaseModelLibrary({ money: 0, dataTokens: 0, isTraining: false, modelCatalog: undefined })[0]!;
  await withModelUi(<>
    <BaseModelCard model={{ ...baseModel, tokensPerSecond: model.tokensPerSecond, tokensPerToken: model.tokensPerToken }} onPrimaryAction={noop} />
    <RevealedModelCard model={model} onServe={noop} />
  </>, (nodes) => {
    expect(text(nodes()).filter((value) => value.endsWith(" tok/s"))).toEqual(["6.02 tok/s", "6.02 tok/s"]);
    expect(text(nodes()).filter((value) => value.endsWith(" data/token"))).toEqual(["0.0127 data/token", "0.0127 data/token"]);
    expect(nodes().some((node) => node.props.tooltip === "Data yield per inference token")).toBe(true);
  });
});

test("deployed checkpoints show serve-only terms instead of legacy income, data or edits", async () => {
  const licensed = { ...model, launchState: "serving", isCheckpointDeployment: true } as const;
  await withModelUi(<RevealedModelCard model={licensed} onServe={noop} />, (nodes) => {
    expect(text(nodes())).toContain("SERVE-ONLY LICENSE");
    expect(text(nodes()).some(value => value.includes("data/token"))).toBe(false);
  });
  await withModelUi(<ModelDetailView initialMode="user" userModel={licensed} onClose={noop} onQuantizeModel={noop}
    verifiedTraining={{ gameId: "test-lab" as Id<"games">, modelNameFor: () => undefined, onOpenChild: noop }} />, (nodes) => {
    expect(text(nodes()).some(value => value.includes("pays per accepted output token"))).toBe(true);
    expect(nodes().some(node => nativeLabel(node).includes("Quantize to"))).toBe(false);
    expect(nodes().some(node => node.props.id === "verified-training-open")).toBe(false);
  });
});

test("trained model details keep a tiny nonzero yield and round receipt compute", async () => {
  await withModelUi(<ModelDetailView userModel={{ ...model, tokensPerToken: 0.000012671708605361636 }} initialMode="user" onClose={noop} />, (nodes) => {
    const labels = text(nodes());
    expect(labels).toContain("6.02 TPS");
    expect(labels).toContain("1.27E-5 data/token");
    expect(labels).toContain("123.46");
    expect(labels).not.toContain(String(model.tflopsUsed));
  });
});

test("base model details format rates without changing units or the throughput tooltip", async () => {
  await withModelUi(<ModelDetailView baseModelId="llamma_3" initialMode="base" onClose={noop} />, (nodes) => {
    expect(text(nodes())).toEqual(expect.arrayContaining(["$60,000/M", "6 TPS", "0.012 data/token"]));
    expect(nodes().some((node) => node.props.tooltip === "Throughput per 1 TFLOP of inference")).toBe(true);
  });
});

test("GPU Jobs shows fractional model VRAM without rounding a shortage to zero", async () => {
  const rackId = "test-rack";
  await withModelUi(<InferenceApp
    racks={[{ id: rackId, rackType: STARTER_RACK_CATALOG_ID, x: 0, y: 0, z: 0, rotationY: 0, createdAt: 0, installedHardwareModuleIds: ["gpu_1"] }]}
    computeAssignments={{ [assignmentKey(rackId, 0)]: { lane: "serving", targetModelId: model.id } }}
    userModels={[{ ...model, launchState: "serving", footprintGb: 6.012671708605361636 }]}
    onAssignCard={noop} onUnassignCard={noop}
    activeScrapeTier="books" scrapeSourceTokensPerToken={0} onSetScrapeTier={noop}
    servingMode="balanced" onSetServingMode={noop}
    onServeModel={noop} onQuantizeModel={noop} onQueueModelReveal={noop}
    tutorialStarted={false} tutorialCompleted={true} tutorialStage="complete"
  />, (nodes) => {
    const labels = text(nodes());
    expect(labels).toContain("6/6.01 GB");
    expect(labels.find((label) => label.includes("GB more GPU memory"))).toMatch(/^Needs 0\.0127 GB more GPU memory/);
  });
});

test("opening a reveal dossier uses the same precision for stats and the receipt", async () => {
  await withModelUi(<ModelRevealOverlay model={{ ...model, modelId: model.id, trainingVolumeLabel: "Test volume" }} onComplete={noop} onReveal={noop} />, async (nodes) => {
    const open = nodes().find((node) => node.props.onPress !== undefined && nativeLabel(node) === "Open classified model");
    expect(open?.props.onPress).toBeDefined();
    await act(() => open?.props.onPress?.());
    const deadline = performance.now() + 4500;
    while (!nodes().some((node) => node.props.onPress !== undefined && nativeLabel(node) === "Continue") && performance.now() < deadline) {
      await act(() => Bun.sleep(25));
    }
    const labels = text(nodes());
    expect(labels).toContain("6.02 / TFLOP");
    expect(labels).toContain("0.0127");
    expect(labels).toContain("7,800");
    expect(labels).toContain("123.46");
  });
}, 6000);
