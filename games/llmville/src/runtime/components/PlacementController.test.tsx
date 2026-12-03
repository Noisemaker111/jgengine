/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneNode, nativeLabel, nativeTreeHost, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";

import { LlmRoot } from "../../ui/kit";
import PlacementControls from "./PlacementController";

function shown(status: "claimable" | "blocked"): string {
  const container = new RuneNode("container");
  const root = new Root(nativeTreeHost(() => {}), container, "placement");
  root.render(
    <RuneViewport width={400} height={400}><LlmRoot>
      <PlacementControls onRotate={() => undefined} onPlace={() => undefined} onCancel={() => undefined} canPlace facingLabel="North" claimHint={{ cells: [{ key: "0,0", x: 0, z: 0, status }], cost: 50, affordable: false }} />
    </LlmRoot></RuneViewport>,
  );
  const surface = container.children[0];
  if (surface?.tag !== "rune-surface") throw new Error("placement did not mount its native surface");
  return visibleNativeNodes(surface).map((node) => `${nativeLabel(node)} ${node.text}`).join(" | ");
}

test("placement feedback distinguishes blocked land from unaffordable claims", () => {
  expect(shown("claimable")).toContain("Insufficient funds");
  expect(shown("blocked")).toContain("Land unavailable");
});

test("touch placement can be canceled while Place is disabled", () => {
  const container = new RuneNode("container");
  const root = new Root(nativeTreeHost(() => {}), container, "placement");
  let canceled = false;
  root.render(
    <RuneViewport width={377} height={812}><LlmRoot>
      <PlacementControls onRotate={() => undefined} onPlace={() => undefined} onCancel={() => { canceled = true; }}
        canPlace={false} facingLabel="North" claimHint={null} isTouch />
    </LlmRoot></RuneViewport>,
  );
  const nodes = visibleNativeNodes(container);
  expect(nodes.find((node) => nativeLabel(node) === "Place")?.props.disabled).toBe(true);
  const cancel = nodes.find((node) => nativeLabel(node) === "Cancel placement");
  expect(cancel?.props.disabled).not.toBe(true);
  cancel?.props.onPress?.();
  expect(canceled).toBe(true);
  root.unmount();
});
