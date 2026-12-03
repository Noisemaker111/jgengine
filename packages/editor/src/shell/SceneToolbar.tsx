/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef, useState, type ReactNode } from "@jgengine/core/ui/jsx";

import { WELL_KNOWN_MARKER_KINDS } from "@jgengine/core/editor/index";
import { listSceneKinds } from "@jgengine/core/scene/sceneKinds";

import {
  ROTATION_SNAP_CHOICES_DEG,
  SCALE_SNAP_CHOICES,
  type CameraProjectionMode,
  type EditorTool,
  type GizmoMode,
  type GizmoPivot,
  type GizmoSpace,
  type PlacementTool,
  type EditorSnapMode,
} from "../uiStore";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { APP_BAR_HEIGHT, HEADER_HEIGHT, SCENE_BAR_HEIGHT, EditorRuneButton as ChromeButton } from "./runeChrome";

/** Volume placement entries offered by the Add menu. */
export const ADD_VOLUME_ENTRIES: readonly { label: string; tool: PlacementTool }[] = [
  { label: "Zone (sphere)", tool: { tool: "volume", kind: "zone", shape: "sphere" } },
  { label: "Zone (box)", tool: { tool: "volume", kind: "zone", shape: "box" } },
  { label: "Zone (cylinder)", tool: { tool: "volume", kind: "zone", shape: "cylinder" } },
  { label: "Aggro range", tool: { tool: "volume", kind: "aggro", shape: "sphere" } },
  { label: "Leash range", tool: { tool: "volume", kind: "leash", shape: "sphere" } },
  { label: "Discover area", tool: { tool: "volume", kind: "discover", shape: "sphere" } },
  { label: "Capture area", tool: { tool: "volume", kind: "capture", shape: "cylinder" } },
];

const GRID_SIZES: readonly number[] = [0.5, 1, 2, 4, 8];

function EditorRuneButton(props: Parameters<typeof ChromeButton>[0]) {
  return <ChromeButton height={26} padding={[0, 6, 0, 6]} {...props} />;
}
function Choices<T extends string | number | null>({ entries, active, pick, disabled = false }: {
  entries: readonly (readonly [T, string])[];
  active: T;
  pick: (value: T) => void;
  disabled?: boolean;
}) {
  return <RuneView layout="row" gap={4}>{entries.map(([id, label]) =>
    <EditorRuneButton key={label} label={label} active={id === active} disabled={disabled} run={() => pick(id)} />
  )}</RuneView>;
}

function ToolbarMenu({ title, onClose, bodyHeight, children }: { title: string; onClose: () => void; bodyHeight: number; children: ReactNode }) {
  const { width, height } = useRuneViewport();
  const panelWidth = Math.min(336, width - 24);
  return <RuneView pin={[0, 0, 0, 0]} modal role="dialog" label={title} onBack={onClose}>
    <RuneView pin={[0, 0, 0, 0]} fill="#06080c70" onDrag={({ phase, cancelled }) => {
      if (phase === "up" && !cancelled) onClose();
    }} />
    <RuneView pin={[(width - panelWidth) / 2, HEADER_HEIGHT + 6, null, null]} width={panelWidth}
      fill="#14171d" border={{ width: 1, color: "#343b47" }} radius={9} padding={10} gap={8} drag>
      <RuneView layout="row" items="center" justify="between">
        <RuneLabel value={title} size={14} weight={650} />
        <EditorRuneButton label="Close" run={onClose} />
      </RuneView>
      <RuneView scroll height={Math.min(bodyHeight, Math.max(42, height - 155))} gap={5}>{children}</RuneView>
    </RuneView>
  </RuneView>;
}

const PIVOT_LABEL: Record<GizmoPivot, string> = {
  origin: "Origin",
  center: "Center",
  median: "Median",
};

/**
 * Contextual scene toolbar under the app bar: tools, gizmo modes, gizmo space, pivot,
 * snapping, viewport overlays, framing, projection, and the Add menu.
 */
export function SceneToolbar({
  tool,
  gizmoMode,
  gizmoSpace,
  gizmoPivot,
  snapMode,
  gridSize,
  rotationSnapDeg,
  scaleSnap,
  cameraProjection,
  showGrid,
  showContours,
  showSurfaceGrid,
  showElevation,
  placementActive,
  onSetTool,
  onSetGizmoMode,
  onSetGizmoSpace,
  onSetGizmoPivot,
  onSetSnapMode,
  onSetGridSize,
  onSetRotationSnapDeg,
  onSetScaleSnap,
  onSetCameraProjection,
  onToggleGrid,
  onToggleContours,
  onToggleSurfaceGrid,
  onToggleElevation,
  onFrame,
  onStartPlacement,
  onOpenAssistant,
  assistantOpen,
  allowedKinds,
}: {
  tool: EditorTool;
  gizmoMode: GizmoMode;
  gizmoSpace: GizmoSpace;
  gizmoPivot: GizmoPivot;
  snapMode: EditorSnapMode;
  gridSize: number;
  rotationSnapDeg: number | null;
  scaleSnap: number | null;
  cameraProjection: CameraProjectionMode;
  showGrid: boolean;
  showContours: boolean;
  showSurfaceGrid: boolean;
  showElevation: boolean;
  placementActive: boolean;
  onSetTool: (tool: EditorTool) => void;
  onSetGizmoMode: (mode: GizmoMode) => void;
  onSetGizmoSpace: (space: GizmoSpace) => void;
  onSetGizmoPivot: (pivot: GizmoPivot) => void;
  onSetSnapMode: (mode: EditorSnapMode) => void;
  onSetGridSize: (size: number) => void;
  onSetRotationSnapDeg: (deg: number | null) => void;
  onSetScaleSnap: (snap: number | null) => void;
  onSetCameraProjection: (projection: CameraProjectionMode) => void;
  onToggleGrid: () => void;
  onToggleContours: () => void;
  onToggleSurfaceGrid: () => void;
  onToggleElevation: () => void;
  onFrame: () => void;
  onStartPlacement: (tool: PlacementTool) => void;
  onOpenAssistant: () => void;
  assistantOpen: boolean;
  allowedKinds?: readonly string[] | undefined;
}) {
  const [menu, setMenu] = useState<"add" | "snap" | "pivot" | "transform" | "guides" | null>(null);
  const close = () => setMenu(null);
  const lastSnapRef = useRef<Exclude<EditorSnapMode, "off">>("ground");
  if (snapMode !== "off") lastSnapRef.current = snapMode;
  const { width } = useRuneViewport();

  const allowed = (kind: string) => allowedKinds === undefined || allowedKinds.includes(kind);
  const studioGroups = new Map<string, ReturnType<typeof listSceneKinds>[number][]>();
  if (menu === "add") for (const definition of listSceneKinds()) {
    if (definition.addCategory === undefined || !allowed(definition.kind)) continue;
    const category = definition.addCategory;
    (studioGroups.get(category) ?? studioGroups.set(category, []).get(category)!).push(definition);
  }

  const pick = (placement: PlacementTool) => {
    close();
    onStartPlacement(placement);
  };
  const transform = <>
    <Choices entries={[["translate", "Move"], ["rotate", "Rotate"], ["scale", "Scale"]]} active={gizmoMode} pick={onSetGizmoMode} disabled={tool === "terrain"} />
    <Choices entries={[["world", "World"], ["local", "Local"]]} active={gizmoSpace} pick={onSetGizmoSpace} disabled={tool === "terrain"} />
    {menu === "transform" ? <Choices entries={Object.entries(PIVOT_LABEL) as [GizmoPivot, string][]}
      active={gizmoPivot} pick={onSetGizmoPivot} disabled={tool === "terrain"} />
      : <EditorRuneButton label={PIVOT_LABEL[gizmoPivot]} tooltip={`Gizmo pivot: ${PIVOT_LABEL[gizmoPivot]}`} disabled={tool === "terrain"} run={() => setMenu("pivot")} />}
  </>;
  const guides = <>
    <EditorRuneButton label="Grid" tooltip="Reference grid (G)" active={showGrid} run={onToggleGrid} />
    <EditorRuneButton label="Contours" tooltip="Elevation contours" active={showContours} run={onToggleContours} />
    <EditorRuneButton label="Surface grid" tooltip="Terrain-draped grid" active={showSurfaceGrid} run={onToggleSurfaceGrid} />
    <EditorRuneButton label="Elevation" tooltip="Elevation readout" active={showElevation} run={onToggleElevation} />
    <EditorRuneButton label="Frame" tooltip="Frame selection / scene (F)" run={onFrame} />
    <EditorRuneButton label={cameraProjection === "perspective" ? "Persp" : "Ortho"} tooltip={`Camera projection: ${cameraProjection}`}
      active={cameraProjection === "orthographic"} run={() => onSetCameraProjection(cameraProjection === "perspective" ? "orthographic" : "perspective")} />
  </>;
  const compact = width < 990;
  const snapLabel = snapMode === "off" ? "Snap off" : snapMode === "grid" ? `Grid ${gridSize}m` : "Ground";

  return <>
    <RuneView pin={[0, APP_BAR_HEIGHT, 0, null]} height={SCENE_BAR_HEIGHT} layout="row" padding={[3, 6, 3, 6]} gap={4} items="center" role="toolbar" label="Scene tools"
      fill="#0e1014" border={{ width: 1, color: "#242932" }}>
      <Choices entries={[["select", "Select"], ["terrain", "Terrain"]]} active={tool} pick={onSetTool} />
      {compact ? <EditorRuneButton label="Transform" run={() => setMenu("transform")} /> : transform}
      {!compact ? <EditorRuneButton label={snapMode === "off" ? "Enable snap" : "Snap on"} active={snapMode !== "off"}
        run={() => onSetSnapMode(snapMode === "off" ? lastSnapRef.current : "off")} /> : null}
      <EditorRuneButton label={compact ? "Snap" : snapLabel} tooltip="Snapping options" active={snapMode !== "off"} run={() => setMenu("snap")} />
      {compact ? <EditorRuneButton label="View" tooltip="Viewport guides" run={() => setMenu("guides")} /> : guides}
      <EditorRuneButton label="Add" active={placementActive} run={() => setMenu("add")} />
      <EditorRuneButton label="AI" tooltip="AI assistant" active={assistantOpen} run={onOpenAssistant} />
    </RuneView>
    {menu === "transform" ? <ToolbarMenu title="Transform" onClose={close} bodyHeight={90}>{transform}</ToolbarMenu> : null}
    {menu === "guides" ? <ToolbarMenu title="Viewport guides" onClose={close} bodyHeight={186}>{guides}</ToolbarMenu> : null}
    {menu === "pivot" ? <ToolbarMenu title="Gizmo pivot" onClose={close} bodyHeight={28}>
      <Choices entries={Object.entries(PIVOT_LABEL) as [GizmoPivot, string][]} active={gizmoPivot} pick={pivot => { onSetGizmoPivot(pivot); close(); }} />
    </ToolbarMenu> : null}
    {menu === "snap" ? <ToolbarMenu title="Snapping options" onClose={close} bodyHeight={snapMode === "grid" ? 170 : 140}>
      <RuneLabel value="Translation snap" />
      <Choices entries={[["ground", "Ground"], ["grid", "Grid"], ["off", "Off"]]} active={snapMode} pick={onSetSnapMode} />
      {snapMode === "grid" ? <Choices entries={GRID_SIZES.map(size => [size, `${size}m`] as const)} active={gridSize} pick={onSetGridSize} /> : null}
      <RuneLabel value="Rotation snap" />
      <Choices entries={[[null, "Off"], ...ROTATION_SNAP_CHOICES_DEG.map(deg => [deg, `${deg}°`] as const)]} active={rotationSnapDeg} pick={onSetRotationSnapDeg} />
      <RuneLabel value="Scale snap" />
      <Choices entries={[[null, "Off"], ...SCALE_SNAP_CHOICES.map(snap => [snap, String(snap)] as const)]} active={scaleSnap} pick={onSetScaleSnap} />
    </ToolbarMenu> : null}
    {menu === "add" ? <ToolbarMenu title="Add to scene" onClose={close} bodyHeight={400}>
      <RuneLabel value="Markers" weight={650} />
      {WELL_KNOWN_MARKER_KINDS.filter(allowed).map(kind =>
        <EditorRuneButton key={kind} label={kind} run={() => pick({ tool: "marker", kind })} />)}
      <RuneLabel value="Volumes" weight={650} />
      {ADD_VOLUME_ENTRIES.filter(entry => "kind" in entry.tool && allowed(entry.tool.kind)).map(entry =>
        <EditorRuneButton key={entry.label} label={entry.label} run={() => pick(entry.tool)} />)}
      {[...studioGroups].map(([category, definitions]) => <RuneView key={category} gap={5}>
        <RuneLabel value={category} weight={650} />
        {definitions.map(definition => <EditorRuneButton key={definition.kind}
          label={definition.label + (definition.target !== "path" ? "" : definition.pathShape === "line" ? " (draw line)" : " (lasso)")}
          run={() => pick(definition.target === "path" ? { tool: "path", kind: definition.kind }
            : definition.target === "volume" ? { tool: "volume", kind: definition.kind, shape: "box" }
            : { tool: "marker", kind: definition.kind })} />)}
      </RuneView>)}
      <RuneLabel value="Paths & notes" weight={650} />
      <EditorRuneButton label="Draw path (route)" disabled={!allowed("route")} run={() => pick({ tool: "path", kind: "route" })} />
      <EditorRuneButton label="Draw road" disabled={!allowed("road")} run={() => pick({ tool: "path", kind: "road" })} />
      <EditorRuneButton label="Note" run={() => pick({ tool: "note" })} />
    </ToolbarMenu> : null}
  </>;
}
