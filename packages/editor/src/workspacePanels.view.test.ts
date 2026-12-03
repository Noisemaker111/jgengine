import { expect, test } from "bun:test";
import { act, type ReactNode } from "@jgengine/core/ui/jsx";
import { jsx } from "@jgengine/core/ui/jsx/jsx-runtime";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { nativeTreeHost, RuneNode, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";
import { RuneRoot } from "@jgengine/core/ui/rune/primitives.view";

import { LightingPanel } from "./LightingPanel";
import { TerrainPanel } from "./TerrainPanel";
import { createEditorHost } from "./session";
import { editorRuneTheme } from "./shell/runeChrome";
import { createEditorUiStore } from "./uiStore";

function panelFixture(child: ReactNode, label: string) {
  const container = new RuneNode("container");
  const root = new Root(nativeTreeHost(() => {}), container);
  root.render(jsx(RuneViewport, { width: 390, height: 500, children: jsx(RuneRoot, { theme: editorRuneTheme, children: child }) }));
  const surface = container.children[0]!;
  const nodes = () => visibleNativeNodes(surface);
  expect(nodes().find(node => node.props.role === "region" && node.props.label === label)?.props.width).toBe(192);
  expect(nodes().some(node => node.props.scroll === true)).toBe(true);
  const action = (name: string) => {
    const node = nodes().find(candidate => candidate.props.onPress !== undefined && candidate.props.label === name);
    if (node === undefined) throw new Error(`Missing Rune action: ${name}`);
    return node.props;
  };
  return {
    action,
    press: (name: string) => act(() => action(name).onPress?.()),
    edit: (name: string, text: string) => act(() => {
      const node = nodes().find(candidate => candidate.tag === "rune-field" && candidate.props.label === name);
      if (node === undefined) throw new Error(`Missing Rune field: ${name}`);
      node.props.onFocus?.();
      node.props.onEdit?.(text);
      node.props.onSubmit?.(text);
    }),
    close: () => root.unmount(),
  };
}

test("terrain keeps live sculpt and paint preferences while actions edit the undoable scene", async () => {
  const host = createEditorHost({ gameId: "terrain-workspace", layers: undefined });
  const { session, api } = host;
  const ui = createEditorUiStore();
  ui.setTool("terrain");
  const panel = panelFixture(jsx(TerrainPanel, { session, ui, api, width: 192, height: 331 }), "Terrain");
  try {
    await panel.press("Create terrain");
    expect(session.getState().document.terrain).toBeDefined();
    await panel.press("Flatten");
    expect(panel.action("Flatten").pressed).toBe(true);
    await panel.edit("Flatten to", "-2.5");
    expect(ui.getState().sculpt.flattenHeight).toBe(-2.5);
    await panel.press("Sample");
    await panel.press("Increase Radius");
    await panel.press("linear");
    await panel.press("Brush shape: circle");
    await panel.press("Invert");
    expect(ui.getState().sculpt).toMatchObject({ brush: "flatten", flattenHeight: null, radius: 12.5, falloff: "linear", shape: "square", invert: true });

    await panel.press("Paint");
    await panel.press("Rock");
    await panel.press("Scan: Procedural");
    await panel.press("Cliff rock");
    expect(session.getState().document.terrain?.layers?.find(layer => layer.surface === "rock")?.material).toBeDefined();
    await panel.press("Fill all");
    const painted = session.getState().document.terrain;
    await panel.press("Clear paint");
    expect(session.getState().document.terrain).not.toEqual(painted);
    await panel.press("Undo");
    expect(session.getState().document.terrain).toEqual(painted);
    await panel.press("Sculpt");
    expect(panel.action("Flatten").pressed).toBe(true);
    await panel.press("Paint");
    expect(panel.action("Rock").pressed).toBe(true);
    await panel.press("Clear terrain");
    expect(session.getState().document.terrain).toBeUndefined();
    await panel.press("Back to select tool");
    expect(ui.getState().tool).toBe("select");
  } finally {
    panel.close();
    host.dispose();
  }
});

test("lighting authors nested settings, local lights and probes, then resets and undoes", async () => {
  const host = createEditorHost({ gameId: "lighting-workspace", layers: undefined });
  const { session } = host;
  const panel = panelFixture(jsx(LightingPanel, { session, width: 192, height: 331 }), "Lighting");
  const current = () => session.getState().document.environment;
  try {
    expect(current()).toBeUndefined();
    await panel.press("Dusk");
    await panel.press("Drive from time of day");
    await panel.press("Volumetric clouds");
    expect(current()).toMatchObject({ preset: "dusk", timeOfDay: true, volumetricClouds: {} });
    await panel.press("Decrease coverage (clear sky share)");
    expect(current()?.volumetricClouds?.coverage).toBeDefined();
    await panel.press("Remove every cloud layer setting set here");
    expect(current()?.volumetricClouds).toEqual({});
    await panel.press("Add point light");
    await panel.edit("X", "-7");
    await panel.edit("Light 1 color", "#abcdef");
    expect(current()?.pointLights?.[0]).toMatchObject({ position: [-7, 3, 0], color: "#abcdef" });
    await panel.press("Environment source: Gradient");
    await panel.press("HDRI / EXR");
    await panel.edit("HDRI URL", "https://example.test/sky.hdr");
    expect(current()?.source).toEqual({ kind: "hdri", url: "https://example.test/sky.hdr" });
    await panel.press("Add light probe");
    await panel.press("Decrease Sky reach");
    await panel.press("Bake all light probes");
    expect(current()?.probes?.[0]?.samples?.length).toBeGreaterThan(0);
    await panel.edit("Fog color", "#123456");
    await panel.press("Increase Near");
    expect(current()?.fog).toEqual({ near: 81, color: "#123456" });
    await panel.edit("Grade shadows tint", "#778899");
    await panel.press("Increase Max exposure");
    expect(current()?.grading).toEqual({ shadows: "#778899", autoExposure: { max: 2.55 } });
    await panel.press("Clear shadows tint");
    expect(current()?.grading).toEqual({ autoExposure: { max: 2.55 } });
    await panel.edit("Horizon", "#404040");
    const authored = current();
    await panel.press("Clear authored environment");
    expect(current()).toBeUndefined();
    await act(() => { session.dispatch({ type: "undo" }); });
    expect(current()).toEqual(authored);
  } finally {
    panel.close();
    host.dispose();
  }
});
