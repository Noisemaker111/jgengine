/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";

import { editorDocumentBounds } from "@jgengine/core/editor/index";
import type { Aabb } from "@jgengine/core/world/geometry";
import {
  createTerrainSnapshot,
  editableTerrainFromSnapshot,
  type EditableTerrain,
  type SurfaceDelta,
  type TerrainMaterialLayer,
  type TerrainSurfaceRule,
} from "@jgengine/core/terrain/terraform";

import type { EditorHostApi, EditorSession } from "./session";
import { TERRAIN_PAINT_PRESETS } from "@jgengine/core/terrain/terrainPaint";
import { MATERIAL_LIBRARY } from "@jgengine/assets/catalogs/materialLibrary";
import { type EditorUiStore, type TerrainBrushKind } from "./uiStore";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { RuneNumberField } from "./shell/runeFields";
import { RuneWorkspacePanel, WorkspaceLabel, WorkspaceNote, WorkspaceRange, WorkspaceSelect, WorkspaceToggle } from "./shell/runeWorkspaceFields";
import { useStoreVersion } from "./useStoreSelector";

const TERRAIN_BRUSHES: readonly { kind: TerrainBrushKind; label: string; hint: string }[] = [
  { kind: "raise", label: "Raise", hint: "Push terrain up" },
  { kind: "lower", label: "Lower", hint: "Dig terrain down" },
  { kind: "smooth", label: "Smooth", hint: "Average toward neighbors" },
  { kind: "flatten", label: "Flatten", hint: "Level to a target height" },
  { kind: "noise", label: "Noise", hint: "Roughen with fractal detail" },
  { kind: "ramp", label: "Ramp", hint: "Drag a straight grade A→B" },
];

/** Sensible sculpt area when none is authored yet: the document footprint padded, or a 200m square. */
function defaultTerrainBounds(document: Parameters<typeof editorDocumentBounds>[0]): Aabb {
  const bounds = editorDocumentBounds(document);
  if (bounds === null) return { minX: -100, minZ: -100, maxX: 100, maxZ: 100 };
  const pad = 40;
  const minX = bounds.min.x - pad;
  const minZ = bounds.min.z - pad;
  const maxX = bounds.max.x + pad;
  const maxZ = bounds.max.z + pad;
  const span = Math.max(80, Math.min(400, Math.max(maxX - minX, maxZ - minZ)));
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  return { minX: cx - span / 2, minZ: cz - span / 2, maxX: cx + span / 2, maxZ: cz + span / 2 };
}

const { rose, green } = editorRuneTheme.colors;
const meters = (value: number) => `${value.toFixed(1)}m`;

function SculptControls({ ui, narrow }: { ui: EditorUiStore; narrow: boolean }) {
  const sculpt = ui.getState().sculpt;
  const columns = narrow ? 2 : 3;
  return (
    <>
      {Array.from({ length: TERRAIN_BRUSHES.length / columns }, (_, row) => (
        <RuneView key={row} layout="row" gap={4}>
          {TERRAIN_BRUSHES.slice(row * columns, (row + 1) * columns).map(brush => (
            <EditorRuneButton key={brush.kind} label={brush.label} tooltip={brush.hint}
              active={sculpt.brush === brush.kind} variant="button" height={26} grow={1}
              run={() => ui.patchSculpt({ brush: brush.kind })} />
          ))}
        </RuneView>
      ))}
      {sculpt.brush === "ramp" ? <WorkspaceNote>Drag from the low end to the high end to grade a slope.</WorkspaceNote> : null}
      <WorkspaceRange label="Radius" value={sculpt.radius} min={1} max={60} step={0.5} onChange={radius => ui.patchSculpt({ radius })} format={meters} />
      <WorkspaceRange label="Strength" value={sculpt.strength} min={0.05} max={5} step={0.05} onChange={strength => ui.patchSculpt({ strength })} />
      <WorkspaceRange label="Spacing" value={sculpt.spacing} min={0.25} max={12} step={0.25}
        onChange={spacing => ui.patchSculpt({ spacing })} format={value => `${value.toFixed(2)}m`} />
      <WorkspaceLabel>Falloff</WorkspaceLabel>
      <RuneView layout="row" gap={4}>
        {(["smooth", "linear", "none"] as const).map(falloff => (
          <EditorRuneButton key={falloff} label={falloff} active={sculpt.falloff === falloff}
            variant="button" height={26} grow={1} run={() => ui.patchSculpt({ falloff })} />
        ))}
      </RuneView>
      <RuneView layout="row" gap={4}>
        <EditorRuneButton label={sculpt.shape === "circle" ? "Shape: Circle" : "Shape: Square"} accessibleLabel={`Brush shape: ${sculpt.shape}`}
          variant="button" height={26} grow={1} run={() => ui.patchSculpt({ shape: sculpt.shape === "circle" ? "square" : "circle" })} />
        <WorkspaceToggle label="Invert" value={sculpt.invert} onChange={invert => ui.patchSculpt({ invert })} />
      </RuneView>
      {sculpt.brush === "flatten" ? (
        <RuneView layout="row" gap={4}>
          <RuneNumberField label="Flatten to" value={sculpt.flattenHeight ?? 0} mixed={sculpt.flattenHeight === null}
            step={0.5} onCommit={flattenHeight => ui.patchSculpt({ flattenHeight })} />
          <EditorRuneButton label="Sample" variant="button" height={26} active={sculpt.flattenHeight === null}
            tooltip="Sample the height at the first point of the stroke" run={() => ui.patchSculpt({ flattenHeight: null })} />
        </RuneView>
      ) : null}
      {sculpt.brush === "noise" ? (
        <RuneNumberField label="Seed" value={sculpt.noiseSeed} step={1} precision={0}
          onCommit={value => ui.patchSculpt({ noiseSeed: Math.round(value) })} />
      ) : null}
    </>
  );
}

const SCAN_OPTIONS = [
  { value: "", label: "Procedural" },
  ...MATERIAL_LIBRARY.filter(entry => entry.source !== undefined && entry.surface === "opaque"
    && (entry.group === "ground" || entry.group === "foliage")).map(entry => ({ value: entry.name, label: entry.title })),
];

function PaintControls({ session, ui, api, narrow }: { session: EditorSession; ui: EditorUiStore; api: EditorHostApi; narrow: boolean }) {
  const paint = ui.getState().paint;
  const document = session.getState().document;
  const [scanError, setScanError] = useState<string | null>(null);
  const layers: readonly TerrainMaterialLayer[] = document.terrain?.layers ?? [];
  const activeLayer = layers.find(layer => layer.surface === paint.material);

  const pickScan = (name: string) => {
    const { materialMaps: _maps, material: _name, ...rest } = activeLayer ?? { id: paint.material, surface: paint.material };
    const next: TerrainMaterialLayer = name === "" ? rest : { ...rest, material: name };
    const stack = activeLayer === undefined ? [...layers, next] : layers.map(layer => layer === activeLayer ? next : layer);
    const response = api.handle({ method: "set_terrain_layers", layers: stack });
    setScanError(response.ok ? null : (response.error ?? "could not set the scan"));
  };

  const paintDelta = (build: (terrain: EditableTerrain) => SurfaceDelta) => {
    if (document.terrain === undefined) return;
    const delta = build(editableTerrainFromSnapshot(document.terrain));
    if (delta.indices.length > 0) session.dispatch({ type: "paintTerrain", delta });
  };

  return (
    <>
      {Array.from({ length: TERRAIN_PAINT_PRESETS.length / 2 }, (_, row) => (
        <RuneView key={row} layout="row" gap={4}>
          {TERRAIN_PAINT_PRESETS.slice(row * 2, row * 2 + 2).map(material => (
            <EditorRuneButton key={material.id} accessibleLabel={material.label} active={paint.material === material.id}
              variant="button" height={26} grow={1} run={() => ui.patchPaint({ material: material.id })}>
              <RuneView width={10} height={10} radius={2} fill={material.color} shrink={false} />
              <RuneLabel value={material.label} size={11} />
            </EditorRuneButton>
          ))}
        </RuneView>
      ))}
      <WorkspaceSelect label="Scan" value={activeLayer?.material ?? ""} options={SCAN_OPTIONS} onChange={pickScan} />
      {scanError === null ? null : <WorkspaceNote color={rose}>{scanError}</WorkspaceNote>}
      <WorkspaceNote>Click/drag to paint · Alt-click to sample.</WorkspaceNote>
      <WorkspaceRange label="Radius" value={paint.radius} min={1} max={60} step={0.5}
        onChange={radius => ui.patchPaint({ radius })} format={meters} />
      <EditorRuneButton label={paint.shape === "circle" ? "Shape: Circle" : "Shape: Square"} accessibleLabel={`Brush shape: ${paint.shape}`}
        variant="button" height={26} run={() => ui.patchPaint({ shape: paint.shape === "circle" ? "square" : "circle" })} />
      <RuneView layout="row" gap={4}>
        <EditorRuneButton label="Fill all" variant="button" height={26} grow={1}
          run={() => paintDelta(terrain => terrain.fillSurfaceDelta(paint.material))} />
        <EditorRuneButton label="Clear paint" variant="button" height={26} grow={1}
          run={() => paintDelta(terrain => terrain.fillSurfaceDelta(null))} />
      </RuneView>
      <WorkspaceLabel>Auto rules</WorkspaceLabel>
      <RuneView layout={narrow ? "stack" : "row"} gap={4}>
        <EditorRuneButton label="On steep slopes" tooltip="Paint the selected material onto slopes steeper than ~30°"
          variant="button" height={26} grow={1}
          run={() => paintDelta(terrain => terrain.autoPaintDelta({ surface: paint.material, minSlope: 0.6 } satisfies TerrainSurfaceRule))} />
        <EditorRuneButton label="On high ground" tooltip="Paint the selected material above height 15"
          variant="button" height={26} grow={1}
          run={() => paintDelta(terrain => terrain.autoPaintDelta({ surface: paint.material, minHeight: 15 } satisfies TerrainSurfaceRule))} />
      </RuneView>
    </>
  );
}

/** The terrain-tool panel: create/clear the heightfield and drive the sculpt/paint controls. */
export function TerrainPanel({ session, ui, api, width, height }: {
  session: EditorSession; ui: EditorUiStore; api: EditorHostApi; width: number; height: number;
}) {
  const [bakeStatus, setBakeStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  useStoreVersion(ui, session);
  const { terrainMode } = ui.getState();
  const document = session.getState().document;
  const panelHeight = document.terrain === undefined ? Math.min(height, bakeStatus === null ? 184 : 220) : height;
  const narrow = width < 212;

  const createTerrain = () => {
    session.dispatch({ type: "setTerrain", terrain: createTerrainSnapshot({ bounds: defaultTerrainBounds(document), cellSize: 2 }) });
  };

  const bakeMinimap = () => {
    const response = api.handle({ method: "bake_minimap" });
    if (response.ok) setBakeStatus({ tone: "ok", text: "Minimap baked onto the scene." });
    else setBakeStatus({ tone: "error", text: response.error ?? "Bake failed." });
  };

  return (
    <RuneWorkspacePanel label="Terrain" width={width} height={panelHeight} actions={
      <EditorRuneButton label="×" accessibleLabel="Back to select tool" tooltip="Back to select tool" height={26}
        run={() => ui.setTool("select")} />
    }>
      <EditorRuneButton label="Bake minimap" variant="button" height={26} run={bakeMinimap}
        tooltip="Rasterize the authored terrain into a stored minimap PNG the game reads at runtime" />
      {bakeStatus === null ? null : <WorkspaceNote color={bakeStatus.tone === "error" ? rose : green}>{bakeStatus.text}</WorkspaceNote>}
      {document.terrain === undefined ? (
        <>
          <WorkspaceNote>No terrain yet. Create an editable heightfield over the scene, then sculpt its shape and paint material layers on it.</WorkspaceNote>
          <EditorRuneButton label="Create terrain" active variant="button" height={28} run={createTerrain} />
        </>
      ) : (
        <>
          <RuneView layout="row" gap={4}>
            {([["sculpt", "Sculpt"], ["paint", "Paint"]] as const).map(([mode, label]) => (
              <EditorRuneButton key={mode} label={label} active={terrainMode === mode} variant="button"
                height={26} grow={1} run={() => ui.setTerrainMode(mode)} />
            ))}
          </RuneView>
          {terrainMode === "paint" ? <PaintControls session={session} ui={ui} api={api} narrow={narrow} />
            : <SculptControls ui={ui} narrow={narrow} />}
          <RuneView layout="row" gap={4}>
            <EditorRuneButton label="Undo" variant="button" height={26} grow={1}
              disabled={!session.canUndo()} run={() => session.dispatch({ type: "undo" })} />
            <EditorRuneButton label="Clear terrain" variant="button" height={26} grow={1}
              color={rose} run={() => session.dispatch({ type: "clearTerrain" })} />
          </RuneView>
        </>
      )}
    </RuneWorkspacePanel>
  );
}
