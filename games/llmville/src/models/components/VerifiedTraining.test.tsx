/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { act } from "@jgengine/core/ui/jsx";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneNode, nativeEnabled, nativeLabel, nativeTreeHost, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";
import { RuneRoot } from "@jgengine/core/ui/rune/primitives.view";
import type { Id } from "@llmville/backend/convex/_generated/dataModel";
import { llmvilleTheme } from "../../ui/theme";
import { VerifiedTraining } from "./VerifiedTraining";

type TrainingProps = Parameters<typeof VerifiedTraining>[0];
const quote = { dataTokens: 2_500, durationMs: 12_500, running: false, completedVerifiers: [] };

function mount(width: number) {
  const root = new RuneNode("container");
  const tree = new Root(nativeTreeHost(() => {}), root, "verified-training-test");
  const nodes = () => visibleNativeNodes(root);
  function action(id: string) {
    const node = nodes().find((entry) => entry.props.id === id && entry.props.onPress !== undefined);
    if (node === undefined) throw new Error(`Missing native action: ${id}`);
    return node;
  }
  return {
    sees: (text: string) => nodes().some((node) => nativeLabel(node).includes(text)),
    enabled: (id: string) => nativeEnabled(action(id)),
    press: (id: string) => act(() => {
      expect(nativeEnabled(action(id))).toBe(true);
      action(id).props.onPress?.();
    }),
    render: (props: Partial<TrainingProps> = {}) => act(() => tree.render(<RuneViewport width={width} height={820}>
      <RuneRoot theme={llmvilleTheme}><VerifiedTraining modelName="Lanternwick S" quote={quote} selection={undefined} activity={null} report={undefined}
        childName={undefined} onSelect={() => {}} onOpenChild={() => {}} onStart={() => {}} back={() => {}} {...props} /></RuneRoot>
    </RuneViewport>)),
    unmount: () => act(() => tree.unmount()),
  };
}

test.each([377, 1280])("explains verifier choice, exact commitment and failed or busy RL jobs at %i px", async (width) => {
  const ui = mount(width);
  const actions: string[] = [];
  try {
    await ui.render({ quote: undefined });
    expect(ui.sees("Checking training requirements")).toBe(true);
    await ui.render({ onSelect: (verifier) => actions.push(verifier) });
    expect(ui.sees("current version is the baseline")).toBe(true);
    expect(ui.sees("2,500 data tokens · 12.5 sec")).toBe(true);
    expect(ui.enabled("verified-training-start")).toBe(false);
    await ui.press("verified-training-format-v1");
    await ui.press("verified-training-route-v1");
    await ui.render({ selection: "route-v1", onStart: (verifier) => actions.push(`start:${verifier}`) });
    await ui.press("verified-training-start");
    expect(actions).toEqual(["format-v1", "route-v1", "start:route-v1"]);
    await ui.render({ selection: "route-v1", activity: { kind: "pending", verifier: "route-v1" } });
    expect(ui.enabled("verified-training-start")).toBe(false);
    expect(ui.sees("Submitting verified training")).toBe(true);
    await ui.render({ selection: "format-v1", quote: { ...quote, running: true, runningVerifier: "route-v1" } });
    expect(ui.sees("Route verifier running")).toBe(true);
    expect(ui.enabled("verified-training-start")).toBe(false);
    await ui.render({ selection: "route-v1", quote: { ...quote, durationMs: 0, blockingReason: "training_slot_required" },
      activity: { kind: "failed", verifier: "route-v1", message: "A job started on the same GPU before this request." } });
    expect(ui.sees("Assign an available, unreserved GPU")).toBe(true);
    expect(ui.sees("A job started on the same GPU")).toBe(true);
    expect(ui.sees("data tokens · 0 sec")).toBe(false);
    expect(ui.enabled("verified-training-start")).toBe(false);
  } finally {
    await ui.unmount();
  }
});

test("separates practice reward from blind accuracy, shows the example, and opens only a real child", async () => {
  const ui = mount(377);
  const childModelId = "training-child" as Id<"models">;
  const selection = "format-v1";
  const result = { verifier: selection, childModelId, parentAccuracyPct: 75, childAccuracyPct: 20,
    parentRewardPct: 44, childRewardPct: 100,
    example: { prompt: "Find a route for a shipping inquiry.", expected: "orders", parentAnswer: "orders", childAnswer: "support", childRewarded: true },
  } as const;
  let childOpened = false;
  try {
    await ui.render({ selection, quote: { ...quote, completedVerifiers: [selection] }, report: result,
      childName: "Lanternwick S · Format", onOpenChild: () => { childOpened = true; } });
    expect(ui.sees("Held-out routing accuracy: 75% → 20%")).toBe(true);
    expect(ui.sees("Training reward: 44% → 100%")).toBe(true);
    expect(ui.sees("Find a route for a shipping inquiry.")).toBe(false);
    expect(ui.enabled("verified-training-start")).toBe(false);
    await ui.press("verified-training-example");
    expect(ui.sees("Prompt: Find a route for a shipping inquiry.")).toBe(true);
    expect(ui.sees("Expected: orders")).toBe(true);
    expect(ui.sees("Parent: orders")).toBe(true);
    expect(ui.sees("Child: support")).toBe(true);
    expect(ui.sees("The verifier rewarded the child’s answer.")).toBe(true);
    await ui.press("verified-training-child");
    expect(childOpened).toBe(true);
    const { childModelId: _child, ...noChange } = result;
    await ui.render({ selection, quote: { ...quote, completedVerifiers: [selection] },
      report: { ...noChange, childAccuracyPct: 75, childRewardPct: 44 } });
    expect(ui.sees("No duplicate checkpoint was created.")).toBe(true);
    expect(ui.sees("Open child model")).toBe(false);
  } finally {
    await ui.unmount();
  }
});
