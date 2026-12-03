/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { act } from "@jgengine/core/ui/jsx";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { nativeLabel, nativeTreeHost, RuneNode, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";
import { RuneRoot } from "@jgengine/core/ui/rune/primitives.view";

import { editorRuneTheme } from "./runeChrome";
import { RuneBooleanField, RuneNumberField, RuneSelectField, RuneTextField } from "./runeFields";

test("native fields forward edits and expose each select option", async () => {
  const changes: unknown[] = [];
  const container = new RuneNode("container"), root = new Root(nativeTreeHost(() => {}), container);
  root.render(<RuneViewport width={400} height={600}><RuneRoot theme={editorRuneTheme}>
    <RuneBooleanField label="Enabled" value={false} onChange={value => changes.push(value)} />
    <RuneTextField label="Name" value="old" onChange={value => changes.push(value)} />
    <RuneSelectField label="Mode" value="a" options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]} onChange={value => changes.push(value)} />
  </RuneRoot></RuneViewport>);
  const surface = container.children[0];
  if (surface === undefined) throw new Error("Missing native surface");
  const nodes = () => visibleNativeNodes(surface);
  nodes().find(node => node.props.label === "Enabled" && node.props.onPress)?.props.onPress?.();
  nodes().find(node => node.tag === "rune-field")?.props.onEdit?.("new");
  await act(() => nodes().find(node => node.props.label === "Mode" && node.props.onPress)?.props.onPress?.());
  await act(() => nodes().find(node => nativeLabel(node) === "Beta" && node.props.onPress)?.props.onPress?.());
  expect(changes).toEqual([true, "new", "b"]);
  root.unmount();
});

test("number fields reject invalid drafts and commit mixed values within bounds", async () => {
  const changes: number[] = [];
  const container = new RuneNode("container"), root = new Root(nativeTreeHost(() => {}), container);
  root.render(<RuneViewport width={400} height={600}><RuneRoot theme={editorRuneTheme}>
    <RuneNumberField label="X" value={1} mixed min={0} max={5} onCommit={value => changes.push(value)} />
  </RuneRoot></RuneViewport>);
  const surface = container.children[0];
  if (surface === undefined) throw new Error("Missing native surface");
  const input = visibleNativeNodes(surface).find(node => node.tag === "rune-field");
  expect(input?.props.value).toBe("—");
  await act(() => input?.props.onEdit?.("bad"));
  await act(() => input?.props.onEdit?.("9"));
  expect(changes).toEqual([5]);
  root.unmount();
});
