/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { act, type ReactNode } from "@jgengine/core/ui/jsx";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { nativeLabel, nativeTreeHost, RuneNode, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";
import { RuneRoot } from "@jgengine/core/ui/rune/primitives.view";
import type { ParamSchema } from "@jgengine/core/generator/paramSchema";
import { SchemaInspector } from "./SchemaInspector";
import { NestedSchemaSection } from "./NestedSchemaSection";
import { editorRuneTheme } from "./shell/runeChrome";

const schema: ParamSchema = {
  presetKey: "preset", presets: [{ id: "lush", label: "Lush", group: "Looks", values: { amount: 7 } }],
  groups: [{ id: "advanced", label: "Advanced", collapsed: true }],
  fields: [
    { type: "range", key: "amount", min: 0, max: 10, step: 1, default: 2 },
    { type: "bool", key: "enabled", default: true },
    { type: "text", key: "name", default: "default", group: "advanced" },
    { type: "weightedList", key: "items", default: [{ item: "a", weight: 1 }] },
  ],
};

function fixture(child: ReactNode) {
  const container = new RuneNode("container"), root = new Root(nativeTreeHost(() => {}), container);
  root.render(<RuneViewport width={500} height={800}><RuneRoot theme={editorRuneTheme}>{child}</RuneRoot></RuneViewport>);
  const surface = container.children[0];
  if (surface === undefined) throw new Error("Missing native surface");
  const nodes = () => visibleNativeNodes(surface);
  const press = async (label: string) => act(() => {
    const node = nodes().find(n => n.props.onPress !== undefined && (n.props.label === label || nativeLabel(n) === label));
    if (node === undefined) throw new Error(`Missing action ${label}`);
    node.props.onPress?.();
  });
  return { root, nodes, press };
}

test("schema presets, collapsed groups, range, and composite edits preserve patch contracts", async () => {
  const patches: unknown[] = [];
  const f = fixture(<SchemaInspector schema={schema} label="Style" meta={{ preset: "lush" }} onMeta={(patch, key) => patches.push([patch, key])} />);
  expect(f.nodes().find(n => n.tag === "rune-field" && n.props.label === "amount")?.props.value).toBe("7");
  expect(f.nodes().some(n => n.tag === "rune-field" && n.props.label === "name")).toBe(false);
  await f.press("Advanced");
  expect(f.nodes().some(n => n.tag === "rune-field" && n.props.label === "name")).toBe(true);
  await f.press("preset");
  await f.press("Looks: Lush");
  expect(patches.pop()).toEqual([{ amount: 7, preset: "lush" }, "preset:lush"]);
  await f.press("Decrease amount");
  expect(patches.pop()).toEqual([{ amount: 6 }, "kind:amount"]);
  await f.press("Add items row");
  expect(patches.pop()).toEqual([{ items: [{ item: "a", weight: 1 }, { item: "", weight: 1 }] }, "kind:items"]);
  const input = f.nodes().find(n => n.tag === "rune-field" && n.props.label === "name");
  await act(() => { input?.props.onFocus?.(); input?.props.onEdit?.("edited"); });
  const leave = (input?.props as unknown as { onFieldLeave?: (reason: "blur", text: string) => void }).onFieldLeave;
  await act(() => leave?.("blur", "edited"));
  expect(patches.pop()).toEqual([{ name: "edited" }, "kind:name"]);
  f.root.unmount();
});

test("nested section applies only authored patches and clears the whole bag", async () => {
  const changes: unknown[] = [];
  const f = fixture(<NestedSchemaSection schema={schema} label="Style" authored={{ name: "authored" }} effective={{ amount: 5 }} onChange={(value, key) => changes.push([value, key])} />);
  await f.press("Decrease amount");
  expect(changes.pop()).toEqual([{ name: "authored", amount: 4 }, "kind:amount"]);
  await f.press("Remove every style setting set here");
  expect(changes.pop()).toEqual([undefined, "clear:Style"]);
  f.root.unmount();
});

test("invalid numeric and color drafts do not commit; composite rows retain sibling data", async () => {
  const patches: unknown[] = [];
  const fixtureSchema: ParamSchema = { fields: [
    { type: "number", key: "count", default: 2 },
    { type: "color", key: "tint", default: "#123456" },
    { type: "gradient", key: "ramp", default: [{ at: 0, color: "#000000" }, { at: 1, color: "#ffffff" }] },
    { type: "curve", key: "curve", default: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
  ] };
  const f = fixture(<SchemaInspector schema={fixtureSchema} label="Values" meta={undefined} onMeta={(patch, key) => patches.push([patch, key])} />);
  const edit = async (label: string, text: string) => {
    const node = f.nodes().find(n => n.tag === "rune-field" && n.props.label === label);
    if (node === undefined) throw new Error(`Missing field ${label}`);
    await act(() => { node.props.onFocus?.(); node.props.onEdit?.(text); });
    const leave = (node.props as unknown as { onFieldLeave?: (reason: "blur", text: string) => void }).onFieldLeave;
    await act(() => leave?.("blur", text));
  };
  await edit("count", "nope");
  await edit("tint", "#xyz");
  expect(patches).toEqual([]);
  await f.press("Pick tint");
  await f.press("Increase tint red");
  expect(patches.pop()).toEqual([{ tint: "#133456" }, "kind:tint"]);
  await edit("ramp color 2", "#abcdef");
  expect(patches.pop()).toEqual([{ ramp: [{ at: 0, color: "#000000" }, { at: 1, color: "#abcdef" }] }, "kind:ramp"]);
  await f.press("Decrease ramp position 2");
  expect(patches.pop()).toEqual([{ ramp: [{ at: 0, color: "#000000" }, { at: 0.99, color: "#abcdef" }] }, "kind:ramp"]);
  await f.press("Add curve row");
  expect(patches.pop()).toEqual([{ curve: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.5, y: 0.5 }] }, "kind:curve"]);
  f.root.unmount();
});
