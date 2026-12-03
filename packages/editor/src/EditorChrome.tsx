/** @jsxImportSource @jgengine/core/ui/jsx */
import { createContext, useContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "@jgengine/core/ui/jsx";

import {
  editorDocumentSize,
  editorParentOf,
  extractEditorFragment,
  type EditorDocument,
  type EditorSession,
} from "@jgengine/core/editor/index";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneLabel, RuneRoot, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { scatterRegionEstimate, SCATTER_PATH_KIND } from "@jgengine/core/scatter/scatterRegion";

import {
  editorAssetFromImport,
  mergeEditorAssets,
  type EditorAssetEntry,
} from "./AssetBrowser";
import { CatalogsPanel } from "./CatalogsPanel";
import { CollectionsPanel } from "./CollectionsPanel";
import { EditorContextMenu } from "./EditorContextMenu";
import { ParentPickerMenu } from "./ParentPickerMenu";
import { modelWithAuthoredMaterials } from "@jgengine/core/editor/materialAuthoring";
import { modelWithAuthoredNodeVisibility } from "@jgengine/core/editor/modelNodeVisibility";
import type { ModelMaterialSlotInfo } from "@jgengine/core/material/materialAsset.draw";
import { MaterialPreview } from "./MaterialPreview";
import { MaterialsWorkspacePanel } from "./MaterialsWorkspacePanel";
import { PrefabsPanel } from "./PrefabsPanel";
import { listParentCandidates } from "./parentCandidates";
import {
  buildEditorContextMenu,
  type EditorContextAction,
} from "./viewportContextMenu";
import { buildOutlinerGroups } from "./outlinerModel";
import type { EditorHostApi } from "./session";
import { placeLibraryDrop, registerLibraryAsset, type LibraryDragPayload, type LibraryDropTarget } from "./libraryDrag";
import {
  importAssetToHost,
  loadDroppedAssets,
  pullLibraryAssetToHost,
  type AssetImporter,
} from "./assetImport";
import { newPlacementId, type EditorUiStore, type PlacementTool } from "./uiStore";
import { useF2Chord } from "./useF2Chord";
import { useStoreVersion } from "./useStoreSelector";
import { TerrainPanel } from "./TerrainPanel";
import { TerrainReadoutHud } from "./TerrainReadoutHud";
import type { TerrainReadoutStore } from "./terrainReadoutStore";
import { LightingPanel } from "./LightingPanel";
import { InspectorPanel } from "./InspectorPanel";
import { BottomDock } from "./shell/BottomDock";
import { CommandPalette } from "./shell/CommandPalette";
import { HierarchyPanel } from "./shell/HierarchyPanel";
import { DOCK_RESIZER_WIDTH, RuneDockResizer } from "./shell/RuneDockResizer";
import { SceneToolbar } from "./shell/SceneToolbar";
import { StatusBar } from "./shell/StatusBar";
import { HEADER_HEIGHT, STATUS_BAR_HEIGHT, WORKSPACE_RAIL_WIDTH, editorRuneTheme, EditorRuneButton } from "./shell/runeChrome";
import { TopAppBar } from "./shell/TopAppBar";
import { OrientationWidget, PerformanceOverlay, ViewportUtilityPanel } from "./shell/ViewportOverlays";
import { NetworkWorkspacePanel } from "./shell/NetworkWorkspacePanel";
import { WorkspaceRail } from "./shell/WorkspaceRail";
import { buildPaletteCommands } from "./shell/commandRegistry";
import { createEditorConsoleStore } from "./shell/consoleStore";
import { installEditorConsoleSink } from "./shell/consoleSink";
import {
  createShellLayoutStore,
  LAYOUT_LIMITS,
  type BottomDockTab,
  type EditorWorkspace,
  type LeftDockPage,
} from "./shell/layoutStore";
import { createPerfHistoryStore } from "./shell/perfHistory";
import { BORDER } from "./shell/theme";
import { IconButton, PanelResizer } from "./shell/ui";
import type { EditorNetworkSnapshot } from "./networkSnapshot";
import { ScriptingPanel } from "./ScriptingPanel";
import { EditorDocumentSaveContext, useDocumentSave, type EditorDocumentSave } from "./useDocumentSave";
import type { CreatorPolicy } from "@jgengine/core/editor/creatorStorage";

let clipboardFragment: EditorDocument | null = null;
export const DraftRecoveryContext = createContext<{ restore: () => void; discard: () => void } | null>(null);

const COLLAPSED_DOCK_HEIGHT = 32;
const BOTTOM_TOOLS = [
  ["content", "Content Browser", "Content"],
  ["console", "Console", "Console"],
  ["profiler", "Profiler", "Profiler"],
  ["animation", "Animation", "Anim."],
  ["assistant", "AI Assistant", "AI"],
] as const;

function useChromeBounds() {
  const shell = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLElement>(null);
  const [bounds, setBounds] = useState<{
    pin: readonly [number, number, number, number];
    width: number;
    height: number;
    view: { left: number; top: number; right: number; bottom: number };
  } | null>(null);
  useLayoutEffect(() => {
    const shellNode = shell.current, viewNode = viewport.current;
    if (shellNode === null || viewNode === null) return;
    const measure = () => {
      const { left, top, right, bottom, width, height } = shellNode.getBoundingClientRect();
      const world = viewNode.getBoundingClientRect();
      const pin = [left, top, window.innerWidth - right, window.innerHeight - bottom] as const;
      const view = { left: world.left - left, top: world.top - top, right: right - world.right, bottom: bottom - world.bottom };
      setBounds(prior => prior?.width === width && prior.height === height &&
        pin.every((value, i) => prior.pin[i] === value) &&
        prior.view.left === view.left && prior.view.top === view.top && prior.view.right === view.right && prior.view.bottom === view.bottom
        ? prior : { pin, width, height, view });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(shellNode);
    observer?.observe(viewNode);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, []);
  return { shell, viewport, bounds };
}

const SHORTCUTS: readonly { keys: string; action: string }[] = [
  { keys: "W / E / R", action: "Move · rotate · scale gizmo" },
  { keys: "T", action: "Toggle terrain sculpt tool" },
  { keys: "F", action: "Frame selection (or whole scene)" },
  { keys: "G", action: "Toggle reference grid" },
  { keys: "N", action: "Cycle instances of selected row" },
  { keys: "Ctrl+K", action: "Command palette" },
  { keys: "Arrows", action: "Nudge selection on X/Z (Shift ×5)" },
  { keys: "PgUp / PgDn", action: "Nudge selection on Y (Shift ×5)" },
  { keys: "Ctrl+A", action: "Select all visible objects" },
  { keys: "Ctrl+C / X / V", action: "Copy · cut · paste selection" },
  { keys: "Ctrl+D", action: "Duplicate selection" },
  { keys: "Ctrl+Z / Y", action: "Undo · redo" },
  { keys: "Ctrl+B", action: "Content browser" },
  { keys: "Ctrl+S", action: "Save scene" },
  { keys: "Delete", action: "Remove selection" },
  { keys: "Enter / Esc", action: "Finish · cancel path drawing" },
  { keys: "Shift+click", action: "Multi-select · keep placing" },
  { keys: "RMB drag", action: "Orbit camera" },
  { keys: "MMB drag", action: "Pan camera" },
  { keys: "RMB click", action: "Context menu" },
  { keys: "F2+E", action: "Toggle editor ↔ play" },
  { keys: "F2+D", action: "Engine devtools" },
  { keys: "?", action: "This help" },
];

function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

const LEFT_PAGES: readonly { id: LeftDockPage; label: string }[] = [
  { id: "hierarchy", label: "Hierarchy" },
  { id: "collections", label: "Sets" },
  { id: "prefabs", label: "Prefabs" },
  { id: "catalogs", label: "Data" },
];

/** The Animation workspace needs room for a graph's layers, so it raises a shorter dock to this height. */
const ANIMATION_DOCK_HEIGHT = 400;

/**
 * The full editor UI shell — global app bar, contextual scene toolbar, workspace rail, resizable
 * hierarchy/inspector docks, tabbed bottom dock (content browser, console, profiler, AI
 * assistant), viewport overlays, and status bar — wired to the session, UI store, layout store,
 * and host RPC. Mounted by `EditorApp`; not a game-author entry point.
 */
export function EditorChrome({
  gameId,
  session,
  api,
  assets,
  ui,
  baselineDocument,
  save,
  networkSnapshot,
  importAsset = importAssetToHost,
  onRegisterAsset,
  onExitEditor,
  allowedKinds,
  exitLabel,
  maxImportBytes,
  documentSave,
  draftAutosave = true,
  creatorPolicy,
  libraryDropTarget,
  terrainReadout,
}: {
  gameId: string;
  session: EditorSession;
  api: EditorHostApi;
  assets: readonly EditorAssetEntry[];
  ui: EditorUiStore;
  /** The document as loaded — drives the header unsaved indicator by reference compare. */
  baselineDocument?: EditorDocument;
  save?: ((json: string) => Promise<{ ok: boolean; path?: string; error?: string }>) | undefined;
  /** Closes the editor and returns to the game; set only when summoned over a game. Shows "Exit to game". */
  onExitEditor?: (() => void) | undefined;
  allowedKinds?: readonly string[] | undefined;
  exitLabel?: string | undefined;
  maxImportBytes?: number | undefined;
  documentSave?: EditorDocumentSave;
  draftAutosave?: boolean;
  creatorPolicy?: CreatorPolicy | undefined;
  /**
   * Network workspace inspection payload (adapter config + optional host presence).
   * Built by `EditorApp` from the game definition; live presence rows only when the host injects them.
   */
  networkSnapshot: EditorNetworkSnapshot;
  /**
   * How dropped/imported models become durable. Default: the standalone host importer
   * (`POST /__jgengine/import-asset`); when no host answers, imports degrade to blob URLs.
   */
  importAsset?: AssetImporter;
  /**
   * Optional side-effect after a model import succeeds: register the id/url into the live game
   * asset catalog so AuthoredObjects can resolve the mesh without remounting the playable.
   */
  onRegisterAsset?: (id: string, url: string) => void;
  /** Receives shared-library cards dropped on the viewport; the chrome pulls and places them. */
  libraryDropTarget?: LibraryDropTarget | undefined;
  terrainReadout?: TerrainReadoutStore;
}) {
  const recovery = useContext(DraftRecoveryContext);
  const layoutRef = useRef<ReturnType<typeof createShellLayoutStore> | null>(null);
  layoutRef.current ??= createShellLayoutStore(gameId);
  const layout = layoutRef.current;
  useStoreVersion(session, ui, layout);
  const consoleRef = useRef<ReturnType<typeof createEditorConsoleStore> | null>(null);
  consoleRef.current ??= createEditorConsoleStore();
  const consoleStore = consoleRef.current;
  const perfHistoryRef = useRef<ReturnType<typeof createPerfHistoryStore> | null>(null);
  perfHistoryRef.current ??= createPerfHistoryStore();
  const perfHistory = perfHistoryRef.current;
  /** Models added this session via Content Browser Import / drop — merged over the game catalog. */
  const [importedAssets, setImportedAssets] = useState<readonly EditorAssetEntry[]>([]);
  const [importBusy, setImportBusy] = useState(false);
  const [materialInventory, setMaterialInventory] = useState<{ source: string; slots: ModelMaterialSlotInfo[] } | null>(null);
  const [materialPreviewFailure, setMaterialPreviewFailure] = useState<{ source: string; message: string | null } | null>(null);

  // Bridge global RPC/agent console emits into the dock console for this chrome instance.
  useEffect(
    () =>
      installEditorConsoleSink((severity, source, message) => {
        consoleStore.log(severity, source, message);
      }),
    [consoleStore],
  );

  const liveAssets = useMemo(
    () => mergeEditorAssets(assets, importedAssets),
    [assets, importedAssets],
  );

  // Keep the host asset list in step with the browser so place_asset / list_assets see imports.
  useEffect(() => {
    api.setAssets(liveAssets);
  }, [api, liveAssets]);

  const [helpOpen, setHelpOpen] = useState(false);
  const [compactDock, setCompactDock] = useState<"hierarchy" | "inspector" | null>(null);
  const [paletteQuery, setPaletteQuery] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback(
    (text: string, tone: "info" | "error" = "info") => {
      if (toastTimer.current !== null) clearTimeout(toastTimer.current);
      setToast({ text, tone });
      toastTimer.current = setTimeout(() => setToast(null), 2600);
      consoleStore.log(tone === "error" ? "error" : "info", "ui", text);
    },
    [consoleStore],
  );
  useEffect(
    () => () => {
      if (toastTimer.current !== null) clearTimeout(toastTimer.current);
    },
    [],
  );
  const importInputRef = useRef<HTMLInputElement>(null);
  const state = session.getState();
  const uiState = ui.getState();
  const layoutState = layout.getState();
  const materialMarker = state.document.markers.find((item) => state.selection.includes(item.id));
  const materialSourceUrl = liveAssets.find((item) => item.id === (materialMarker?.catalogId ?? materialMarker?.meta?.["catalogId"]))?.url;
  const materialPreviewConfig = useMemo(() => {
    try {
      return { model: materialSourceUrl && materialMarker ? modelWithAuthoredNodeVisibility(modelWithAuthoredMaterials({ url: materialSourceUrl, targetHeight: 1.8, animation: "none" }, state.document, materialMarker.id), materialMarker) : undefined, error: null };
    } catch (failure) {
      return { model: undefined, error: failure instanceof Error ? failure.message : String(failure) };
    }
  }, [materialSourceUrl, materialMarker, state.document]);
  const materialSourceKey = JSON.stringify([materialMarker?.id, materialSourceUrl, materialPreviewConfig]);
  const materialMarkerId = materialMarker?.id;
  useEffect(() => {
    if (layoutState.workspace !== "materials" || !materialMarkerId || !materialSourceUrl) return;
    if (api.getMaterialSlots(materialMarkerId).status === "ready") return;
    api.reportMaterialSlots(materialMarkerId, materialSourceUrl, materialPreviewConfig.error
      ? { status: "unavailable", reason: materialPreviewConfig.error }
      : { status: "loading" });
    return () => {
      const current = api.getMaterialSlots(materialMarkerId);
      if (current.sourceUrl === materialSourceUrl && current.status === "loading") api.reportMaterialSlots(materialMarkerId, materialSourceUrl, { status: "unavailable", reason: "The model preview closed before slot inspection completed." });
    };
  }, [api, materialMarkerId, materialSourceUrl, layoutState.workspace, materialPreviewConfig.error]);
  const reportMaterialSlots = useCallback((slots: ModelMaterialSlotInfo[]) => {
    if (materialMarkerId && materialSourceUrl && api.reportMaterialSlots(materialMarkerId, materialSourceUrl, { status: "ready", slots })) setMaterialInventory({ source: materialSourceKey, slots });
  }, [api, materialMarkerId, materialSourceUrl, materialSourceKey]);
  const reportMaterialError = useCallback((message: string | null) => {
    setMaterialPreviewFailure({ source: materialSourceKey, message });
    if (message && materialMarkerId && materialSourceUrl && api.getMaterialSlots(materialMarkerId).status !== "ready") api.reportMaterialSlots(materialMarkerId, materialSourceUrl, { status: "unavailable", reason: message });
  }, [api, materialMarkerId, materialSourceUrl, materialSourceKey]);
  const sharedSave = useContext(EditorDocumentSaveContext) ?? documentSave;
  const localSave = useDocumentSave(session, sharedSave === undefined ? save : undefined, (ok, detail) =>
    consoleStore.log(ok ? "info" : "error", "save", detail),
  );
  const docSave = sharedSave ?? localSave;
  const docSaveRef = useRef(docSave);
  docSaveRef.current = docSave;

  const outlinerGroups = useMemo(() => buildOutlinerGroups(state.document), [state.document]);
  const outlinerGroupsRef = useRef(outlinerGroups);
  outlinerGroupsRef.current = outlinerGroups;

  const sceneStats = useMemo(() => {
    const doc = state.document;
    const objects = doc.markers.length + doc.volumes.length + doc.paths.length + doc.annotations.length;
    let foliage = 0;
    for (const path of doc.paths) if (path.kind === SCATTER_PATH_KIND) foliage += scatterRegionEstimate(path).count;
    return { objects, foliage };
  }, [state.document]);

  useF2Chord("KeyE", () => api.setMode("play"));
  // F2+Q leaves the editor entirely (back to the game) — only meaningful when summoned over one.
  useF2Chord("KeyQ", useCallback(() => onExitEditor?.(), [onExitEditor]));

  const copySelection = useCallback((): number => {
    const current = session.getState();
    if (current.selection.length === 0) return 0;
    const fragment = extractEditorFragment(current.document, current.selection);
    const count = editorDocumentSize(fragment);
    if (count === 0) return 0;
    clipboardFragment = fragment;
    if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
      void navigator.clipboard.writeText(JSON.stringify(fragment, null, 2)).catch(() => {});
    }
    return count;
  }, [session]);

  const closeContextMenu = useCallback(() => {
    if (ui.getState().contextMenu !== null) ui.patch({ contextMenu: null });
  }, [ui]);

  const [parentPicker, setParentPicker] = useState<{
    clientX: number;
    clientY: number;
    ids: readonly string[];
  } | null>(null);

  const showPalette = useCallback((query: string) => {
    closeContextMenu();
    setParentPicker(null);
    setHelpOpen(false);
    setPaletteQuery(query);
  }, [closeContextMenu]);

  const toggleHelp = useCallback(() => {
    closeContextMenu();
    setParentPicker(null);
    setPaletteQuery(null);
    setHelpOpen(open => !open);
  }, [closeContextMenu]);

  const openBottomTab = useCallback(
    (tab: BottomDockTab) => {
      setCompactDock(null);
      layout.patch({ bottomOpen: true, bottomTab: tab });
    },
    [layout],
  );

  const runContextAction = useCallback(
    (action: EditorContextAction) => {
      const menu = ui.getState().contextMenu;
      closeContextMenu();
      const current = session.getState();
      const selection = current.selection;
      const ground = menu?.ground ?? null;
      switch (action.id) {
        case "frame": {
          const id = selection[0] ?? menu?.hitId;
          if (id !== undefined && id !== null) api.handle({ method: "camera_goto", id });
          else api.handle({ method: "camera_frame" });
          return;
        }
        case "frameAll":
          api.handle({ method: "camera_frame" });
          return;
        case "duplicate":
          if (selection.length > 0) session.dispatch({ type: "duplicate", ids: selection });
          return;
        case "delete":
          if (selection.length > 0) session.dispatch({ type: "removeMany", ids: selection });
          return;
        case "copy": {
          const count = copySelection();
          if (count > 0) notify(`Copied ${count} object${count === 1 ? "" : "s"}`);
          return;
        }
        case "paste":
          if (clipboardFragment === null) return;
          {
            const count = editorDocumentSize(clipboardFragment);
            session.dispatch({
              type: "addFragment",
              fragment: clipboardFragment,
              offset: { x: 2, y: 0, z: 2 },
            });
            notify(`Pasted ${count} object${count === 1 ? "" : "s"}`);
          }
          return;
        case "createPrefab":
          if (selection.length === 0) return;
          {
            const id = `prefab_${Date.now().toString(36)}`;
            const name = `Prefab ${current.document.prefabs.length + 1}`;
            api.handle({ method: "create_prefab", id, name, ids: [...selection] });
            layout.patch({ leftOpen: true, leftPage: "prefabs" });
            notify(`Created prefab “${name}”`);
          }
          return;
        case "parentTo": {
          const ids =
            selection.length > 0
              ? selection
              : menu?.hitId !== null && menu?.hitId !== undefined
                ? [menu.hitId]
                : [];
          if (ids.length === 0 || menu === null) return;
          setParentPicker({ clientX: menu.clientX, clientY: menu.clientY, ids: [...ids] });
          return;
        }
        case "unparent": {
          const ids = selection.length > 0 ? selection : menu?.hitId !== null && menu?.hitId !== undefined ? [menu.hitId] : [];
          if (ids.length === 0) return;
          api.handle({ method: "set_parent", ids: [...ids], parentId: null });
          notify(ids.length === 1 ? "Unparented object" : `Unparented ${ids.length} objects`);
          return;
        }
        case "addMarker":
          if (ground !== null) {
            session.dispatch({
              type: "addMarker",
              marker: {
                id: newPlacementId("player_spawn"),
                kind: "player_spawn",
                position: ground,
                label: "player_spawn",
              },
            });
          } else {
            ui.startPlacement({ tool: "marker", kind: "player_spawn" });
          }
          return;
        case "addVolume":
          if (ground !== null) {
            session.dispatch({
              type: "addVolume",
              volume: {
                id: newPlacementId("zone"),
                kind: "zone",
                shape: "sphere",
                center: ground,
                radius: 10,
                label: "zone",
              },
            });
          } else {
            ui.startPlacement({ tool: "volume", kind: "zone", shape: "sphere" });
          }
          return;
        case "addPath":
          ui.startPlacement({ tool: "path", kind: "route" });
          if (ground !== null) ui.pushDraftPoint(ground);
          return;
        case "addNote":
          if (ground !== null) {
            session.dispatch({
              type: "addNote",
              note: { id: newPlacementId("note"), text: "New note", position: ground },
            });
          } else {
            ui.startPlacement({ tool: "note" });
          }
          return;
        case "openAssets":
          openBottomTab("content");
          return;
      }
    },
    [api, closeContextMenu, copySelection, layout, notify, openBottomTab, session, ui],
  );

  const togglePaletteRef = useRef<() => void>(() => {});
  togglePaletteRef.current = () => {
    if (paletteQuery === null) showPalette("");
    else setPaletteQuery(null);
  };
  useLayoutEffect(() => {
    const editorShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
      if (event.code === "KeyS") {
        event.preventDefault();
        docSaveRef.current.doSave();
      } else if (event.code === "KeyK") {
        event.preventDefault();
        togglePaletteRef.current();
      }
    };
    window.addEventListener("keydown", editorShortcut, true);
    return () => window.removeEventListener("keydown", editorShortcut, true);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (isTyping) {
        if (event.key === "Escape" && target instanceof HTMLElement) target.blur();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        session.dispatch({ type: event.shiftKey ? "redo" : "undo" });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        session.dispatch({ type: "redo" });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        openBottomTab("content");
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        const current = session.getState();
        const visibility = api.getVisibility();
        const ids = [
          ...current.document.markers
            .filter((m) => visibility[m.kind] !== false && m.hidden !== true)
            .map((m) => m.id),
          ...current.document.volumes
            .filter((v) => visibility[v.kind] !== false && v.hidden !== true)
            .map((v) => v.id),
          ...current.document.paths
            .filter((p) => visibility[p.kind] !== false && p.hidden !== true)
            .map((p) => p.id),
          ...(visibility["note"] !== false
            ? current.document.annotations.filter((n) => n.hidden !== true).map((n) => n.id)
            : []),
        ];
        if (ids.length > 0) session.dispatch({ type: "select", ids });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
        const count = copySelection();
        if (count > 0) {
          event.preventDefault();
          notify(`Copied ${count} object${count === 1 ? "" : "s"}`);
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "x") {
        const count = copySelection();
        if (count > 0) {
          event.preventDefault();
          session.dispatch({ type: "removeMany", ids: session.getState().selection });
          notify(`Cut ${count} object${count === 1 ? "" : "s"}`);
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
        if (clipboardFragment === null) return;
        event.preventDefault();
        const count = editorDocumentSize(clipboardFragment);
        session.dispatch({ type: "addFragment", fragment: clipboardFragment, offset: { x: 2, y: 0, z: 2 } });
        notify(`Pasted ${count} object${count === 1 ? "" : "s"}`);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        const selection = session.getState().selection;
        if (selection.length > 0) session.dispatch({ type: "duplicate", ids: selection });
        return;
      }
      if (event.key === "Escape") {
        setHelpOpen(false);
        if (paletteQuery !== null) {
          setPaletteQuery(null);
          return;
        }
        const current = ui.getState();
        if (current.contextMenu !== null) {
          ui.patch({ contextMenu: null });
          return;
        }
        if (current.placement !== null || current.pathDraft.length > 0) {
          ui.cancelPlacement();
          return;
        }
        if (current.pathPoint !== null) {
          ui.patch({ pathPoint: null });
          return;
        }
        if (session.getState().selection.length > 0) session.dispatch({ type: "clearSelection" });
        return;
      }
      if (event.key === "Enter" && ui.getState().placement?.tool === "path") {
        event.preventDefault();
        ui.commitPathDraft(session);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        const selection = session.getState().selection;
        if (selection.length > 0) session.dispatch({ type: "removeMany", ids: selection });
        return;
      }
      if (event.key === "?" || event.key === "F1") {
        event.preventDefault();
        toggleHelp();
        return;
      }
      if (event.key === "f" || event.key === "F") {
        const selected = session.getState().selection[0];
        if (selected !== undefined) api.handle({ method: "camera_goto", id: selected });
        else api.handle({ method: "camera_frame" });
        return;
      }
      if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "PageUp" ||
        event.key === "PageDown"
      ) {
        const selection = session.getState().selection;
        if (selection.length === 0) return;
        event.preventDefault();
        const step = Math.max(0.5, ui.getState().gridSize) * (event.shiftKey ? 5 : 1);
        const delta =
          event.key === "ArrowUp"
            ? { x: 0, y: 0, z: -step }
            : event.key === "ArrowDown"
              ? { x: 0, y: 0, z: step }
              : event.key === "ArrowLeft"
                ? { x: -step, y: 0, z: 0 }
                : event.key === "ArrowRight"
                  ? { x: step, y: 0, z: 0 }
                  : event.key === "PageUp"
                    ? { x: 0, y: step, z: 0 }
                    : { x: 0, y: -step, z: 0 };
        session.dispatch({ type: "translate", ids: selection, delta }, { coalesce: `nudge:${selection.join(",")}` });
        return;
      }
      if (event.key === "w" || event.key === "W") ui.patch({ gizmoMode: "translate" });
      if (event.key === "e" || event.key === "E") ui.patch({ gizmoMode: "rotate" });
      if (event.key === "r" || event.key === "R") ui.patch({ gizmoMode: "scale" });
      if (event.key === "g" || event.key === "G") ui.patch({ showGrid: !ui.getState().showGrid });
      if (event.key === "t" || event.key === "T") ui.setTool(ui.getState().tool === "terrain" ? "select" : "terrain");
      if (event.key === "n" || event.key === "N") {
        const selected = session.getState().selection[0];
        if (selected === undefined) return;
        const row = outlinerGroupsRef.current
          .flatMap((group) => group.rows)
          .find((candidate) => candidate.ids.includes(selected));
        if (row === undefined || row.ids.length < 2) return;
        const next = row.ids[(row.ids.indexOf(selected) + 1) % row.ids.length]!;
        session.dispatch({ type: "select", ids: [next] });
        api.handle({ method: "camera_goto", id: next });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, ui, api, notify, copySelection, openBottomTab, paletteQuery, toggleHelp]);

  const placeAsset = (entry: EditorAssetEntry) => {
    const focus = api.getFocusTarget();
    const focused = session.getState();
    const focusedId = focused.selection[0];
    const selected =
      focused.document.markers.find((marker) => marker.id === focusedId)?.position ??
      focused.document.volumes.find((volume) => volume.id === focusedId)?.center;
    const position = focus ?? selected ?? { x: 0, y: 0, z: 0 };
    const response = api.handle({
      method: "place_asset",
      id: entry.id,
      kind: entry.kind === "model" ? "prop" : entry.kind,
      x: position.x,
      y: position.y,
      z: position.z,
    });
    if (response.ok) notify(`Placed ${entry.label}`);
    else notify(`Place failed: ${response.error ?? "unknown error"}`, "error");
  };

  const addLibraryAsset = useCallback(
    async (entry: LibraryDragPayload): Promise<string | null> => {
      const url = await pullLibraryAssetToHost(entry.key, gameId);
      if (url === null) {
        notify(`Could not add ${entry.title}: no dev server answered, or the pull failed`, "error");
        return null;
      }
      if (entry.kind === "model" || entry.kind === "character") {
        onRegisterAsset?.(entry.key, url);
        const asset = registerLibraryAsset(api, entry, url);
        setImportedAssets((current) => mergeEditorAssets(current, [asset]));
      }
      notify(`Added ${entry.title} (${entry.license}, ${entry.author}); quote "${entry.key}" in the game to keep it`);
      return url;
    },
    [api, gameId, notify, onRegisterAsset],
  );

  useEffect(() => {
    if (libraryDropTarget === undefined) return;
    libraryDropTarget.handler = (payload, point) => {
      notify(`Pulling ${payload.title}…`);
      void placeLibraryDrop(api, payload, point, addLibraryAsset).then((markerId) => {
        if (markerId === null) return;
        session.dispatch({ type: "select", ids: [markerId] });
        notify(`Placed ${payload.title}`);
      });
    };
    return () => {
      libraryDropTarget.handler = null;
    };
  }, [libraryDropTarget, api, session, notify, addLibraryAsset]);

  const importModels = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0 || importBusy) return;
      setImportBusy(true);
      try {
        const next = await loadDroppedAssets(files, importAsset);
        if (next.length === 0) {
          notify("No .glb / .gltf models found in the drop", "error");
          return;
        }
        const entries = next.map(editorAssetFromImport);
        for (const entry of entries) {
          if (entry.url !== undefined) onRegisterAsset?.(entry.id, entry.url);
        }
        setImportedAssets((current) => mergeEditorAssets(current, entries));
        layout.patch({ bottomOpen: true, bottomTab: "content" });
        const durable = entries.filter((entry) => entry.url !== undefined && !entry.url.startsWith("blob:")).length;
        const ephemeral = entries.length - durable;
        if (ephemeral === 0) {
          notify(entries.length === 1 ? `Imported ${entries[0]!.label}` : `Imported ${entries.length} models`);
        } else if (durable === 0) {
          notify(
            entries.length === 1
              ? `Imported ${entries[0]!.label} (session-only — no host importer)`
              : `Imported ${entries.length} models (session-only — no host importer)`,
          );
        } else {
          notify(`Imported ${entries.length} models (${ephemeral} session-only)`);
        }
      } catch (error) {
        notify(`Import failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      } finally {
        setImportBusy(false);
      }
    },
    [importAsset, importBusy, layout, notify, onRegisterAsset],
  );

  const importFile = (file: File) => {
    if (maxImportBytes !== undefined && file.size > maxImportBytes) {
      notify("Import failed: scene exceeds byte budget", "error");
      return;
    }
    void file.text().then((text) => {
      try {
        session.dispatch({ type: "importJson", json: text });
        const doc = session.getState().document;
        notify(`Imported ${editorDocumentSize(doc)} objects from ${file.name}`);
        consoleStore.log("info", "import", `Imported ${editorDocumentSize(doc)} objects from ${file.name}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "invalid JSON";
        notify(`Import failed: ${message}`, "error");
        consoleStore.log("error", "import", `Import failed: ${message}`);
      }
    });
  };

  const copyExportJson = () => {
    const json = session.exportJson(true);
    if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
      navigator.clipboard.writeText(json).then(
        () => notify("Document JSON copied to clipboard"),
        () => notify("Clipboard unavailable — use Export instead", "error"),
      );
    } else {
      notify("Clipboard unavailable — use Export instead", "error");
    }
  };

  const exportJson = () => {
    downloadText(`${gameId}-editor.json`, session.exportJson(true));
    notify(`Exported ${gameId}-editor.json`);
  };

  // Reference compare, not a serialize: stringifying the whole document per edit dispatch burned
  // milliseconds on every nudge/stroke. Undoing back to pristine may leave the dot on (history
  // restores clones), which is the cheap side of wrong for an unsaved-edits hint.
  const baselineDirty = baselineDocument !== undefined && state.document !== baselineDocument;
  const dirty = docSave.available ? docSave.dirty : baselineDirty;

  const { shell, viewport, bounds } = useChromeBounds();

  const startPlacement = (tool: PlacementTool) => {
    ui.startPlacement(tool);
    viewport.current?.closest<HTMLElement>("[data-jg-play-surface]")?.focus({ preventScroll: true });
  };

  const selectWorkspace = (workspace: EditorWorkspace) => {
    layout.setWorkspace(workspace);
    if (workspace === "animation") {
      openBottomTab("animation");
      if (layout.getState().bottomHeight < ANIMATION_DOCK_HEIGHT) layout.patch({ bottomHeight: ANIMATION_DOCK_HEIGHT });
    }
    if (workspace === "terrain") ui.setTool("terrain");
    else if (ui.getState().tool === "terrain") ui.setTool("select");
  };

  const paletteObjects = useMemo(() => {
    const doc = state.document;
    const objects: { id: string; label: string; kind: string }[] = [];
    for (const marker of doc.markers) objects.push({ id: marker.id, label: marker.label ?? marker.id, kind: marker.kind });
    for (const volume of doc.volumes) objects.push({ id: volume.id, label: volume.label ?? volume.id, kind: volume.kind });
    for (const path of doc.paths) objects.push({ id: path.id, label: path.label ?? path.id, kind: path.kind });
    for (const note of doc.annotations) objects.push({ id: note.id, label: note.text.slice(0, 48) || note.id, kind: "note" });
    return objects;
  }, [state.document]);

  const compact = bounds !== null && bounds.width < 768;
  const paletteCommands = useMemo(
    () =>
      buildPaletteCommands({
        setGizmoMode: (mode) => ui.patch({ gizmoMode: mode }),
        setTool: (tool) => ui.setTool(tool),
        toggleGrid: () => ui.patch({ showGrid: !ui.getState().showGrid }),
        toggleContours: () => ui.patch({ showContours: !ui.getState().showContours }),
        toggleSurfaceGrid: () => ui.patch({ showSurfaceGrid: !ui.getState().showSurfaceGrid }),
        toggleElevation: () => ui.patch({ showElevation: !ui.getState().showElevation }),
        setSnapMode: (mode) => ui.patch({ snapMode: mode }),
        frameAll: () => api.handle({ method: "camera_frame" }),
        frameSelection: () => {
          const selected = session.getState().selection[0];
          if (selected !== undefined) api.handle({ method: "camera_goto", id: selected });
          else api.handle({ method: "camera_frame" });
        },
        undo: () => session.dispatch({ type: "undo" }),
        redo: () => session.dispatch({ type: "redo" }),
        save: () => docSaveRef.current.doSave(),
        exportJson,
        importJson: () => importInputRef.current?.click(),
        copyJson: copyExportJson,
        setMode: (mode) => api.setMode(mode),
        startPlacement,
        openBottomTab,
        toggleLeftDock: () => {
          if (compact) setCompactDock(dock => dock === "hierarchy" ? null : "hierarchy");
          else layout.patch({ leftOpen: !layout.getState().leftOpen });
        },
        toggleRightDock: () => {
          if (compact) setCompactDock(dock => dock === "inspector" ? null : "inspector");
          else layout.patch({ rightOpen: !layout.getState().rightOpen });
        },
        toggleHelp,
        resetLayout: () => layout.reset(),
        objects: paletteObjects,
        gotoObject: (id) => {
          session.dispatch({ type: "select", ids: [id] });
          api.handle({ method: "camera_goto", id });
        },
      }),
    [api, compact, layout, openBottomTab, paletteObjects, session, toggleHelp, ui],
  );

  const placement = uiState.placement;
  const placementHint =
    placement === null
      ? null
      : placement.tool === "path"
        ? `Drawing ${placement.kind}: click to add points (${uiState.pathDraft.length}) · Enter finish · Esc cancel`
        : `Placing ${placement.tool === "note" ? "note" : placement.kind}: click the world · Shift-click places more · Esc cancel`;

  const railActive: EditorWorkspace = uiState.tool === "terrain" ? "terrain" : layoutState.workspace;

  // Only advertise the exit chord when there is a game to return to.
  const shortcuts = onExitEditor !== undefined ? [...SHORTCUTS, { keys: "F2+Q", action: "Exit editor to game" }] : SHORTCUTS;

  const overlayDockStyle = { position: "absolute", top: HEADER_HEIGHT, bottom: STATUS_BAR_HEIGHT, zIndex: 40 } as const;
  const closeDock = (dock: "hierarchy" | "inspector") => {
    if (compact) setCompactDock(null);
    else layout.patch(dock === "hierarchy" ? { leftOpen: false } : { rightOpen: false });
  };
  const showLeft = compact ? compactDock === "hierarchy" : layoutState.leftOpen;
  const showRight = compact ? compactDock === "inspector" : layoutState.rightOpen;
  const legacyLeft = layoutState.workspace === "multiplayer" || layoutState.workspace === "materials";
  const runeSceneDock = showLeft && !legacyLeft;
  const compactWidth = Math.max(0, (bounds?.width ?? 0) - WORKSPACE_RAIL_WIDTH);
  const leftMin = showLeft ? LAYOUT_LIMITS.leftWidth.min : 0;
  const rightMin = showRight ? LAYOUT_LIMITS.rightWidth.min : 0;
  const leftExtra = showLeft ? layoutState.leftWidth - leftMin : 0;
  const rightExtra = showRight ? layoutState.rightWidth - rightMin : 0;
  const worldTool = uiState.tool === "terrain" ? "terrain" : layoutState.workspace === "lighting" ? "lighting" : null;
  const showWorldTool = worldTool !== null && (!compact || compactDock === null);
  const dockRoom = compactWidth - leftMin - rightMin - 2 * DOCK_RESIZER_WIDTH - (showWorldTool ? 300 : 112);
  const dockScale = bounds === null ? 1 : Math.min(1, Math.max(0, dockRoom) / Math.max(1, leftExtra + rightExtra));
  const leftWidth = compact ? compactWidth : leftMin + Math.floor(leftExtra * dockScale);
  const rightWidth = compact ? compactWidth : rightMin + Math.floor(rightExtra * dockScale);
  const dockHeight = Math.max(32, (bounds?.height ?? 0) - HEADER_HEIGHT - STATUS_BAR_HEIGHT);
  const worldWidth = bounds === null ? 0 : bounds.width - bounds.view.left - bounds.view.right;
  const worldToolWidth = Math.min(282, Math.max(160, Math.floor(worldWidth * 0.58)));
  const worldToolHeight = bounds === null ? 0 : Math.max(0, bounds.height - bounds.view.top - bounds.view.bottom - (compact ? 54 : 16));
  const leftOverlayWidth = showWorldTool && worldToolHeight >= 40 ? worldWidth - worldToolWidth - 8 : Infinity;

  return (
    <div ref={shell} data-jg-editor-chrome="" className="pointer-events-none absolute inset-0 z-50 flex flex-col text-xs text-neutral-100">
      <div className="pointer-events-auto shrink-0" style={{ height: HEADER_HEIGHT }} aria-hidden="true" />
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) importFile(file);
          event.target.value = "";
        }}
      />

      <div className="flex min-h-0 flex-1">
        <div className="pointer-events-auto shrink-0" style={{ width: WORKSPACE_RAIL_WIDTH }} aria-hidden="true" />

        {showLeft ? (
          <>
            {runeSceneDock ? (
              <div style={compact ? { ...overlayDockStyle, left: WORKSPACE_RAIL_WIDTH, right: 0 }
                : { width: leftWidth + DOCK_RESIZER_WIDTH }} className="pointer-events-auto shrink-0" aria-hidden="true" />
            ) : (
              <aside
                className={`pointer-events-auto min-h-0 flex-col overflow-hidden border-r ${BORDER} bg-[#111318] ${compact ? "flex" : "hidden sm:flex"}`}
                style={compact ? { ...overlayDockStyle, left: WORKSPACE_RAIL_WIDTH, right: 0 } : { width: leftWidth }}
                aria-label={
                  layoutState.workspace === "multiplayer"
                    ? "Network workspace dock"
                    : "Materials workspace dock"
                }
              >
                <div className={`flex h-8 shrink-0 items-center gap-1 border-b ${BORDER} px-1.5`}>
                  {layoutState.workspace === "multiplayer" ? (
                    <span className="px-2 text-[11px] font-medium text-neutral-200">Network</span>
                  ) : (
                    <span className="px-2 text-[11px] text-neutral-100">Materials</span>
                  )}
                  <IconButton
                    icon="close"
                    label="Collapse left panel"
                    size={11}
                    tone="ghost"
                    className="ml-auto"
                    onClick={() => closeDock("hierarchy")}
                  />
                </div>
                {layoutState.workspace === "multiplayer" ? (
                  <NetworkWorkspacePanel snapshot={networkSnapshot} />
                ) : (
                  <MaterialsWorkspacePanel session={session} api={api} materialSlots={materialInventory?.source === materialSourceKey ? materialInventory.slots : []} previewError={materialPreviewConfig.error ?? (materialPreviewFailure?.source === materialSourceKey ? materialPreviewFailure.message : null)} onSave={docSave.available ? docSave.doSave : undefined} preview={(asset, mode) => materialPreviewConfig.error || (!materialPreviewConfig.model && !asset) ? null : <MaterialPreview asset={asset} mode={mode} model={materialPreviewConfig.model} onSlots={reportMaterialSlots} onError={reportMaterialError} environment={state.document.environment} />} />
                )}
              </aside>
            )}
            {compact || runeSceneDock ? null : <PanelResizer orientation="vertical" label="Resize hierarchy panel" onResize={(delta) => layout.resize("leftWidth", delta)} />}
          </>
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <main ref={viewport} className="pointer-events-none relative min-h-0 min-w-0 flex-1" />

          {layoutState.bottomOpen ? (
            <>
              <PanelResizer orientation="horizontal" label="Resize bottom dock" sign={-1} onResize={(delta) => layout.resize("bottomHeight", delta)} />
              <div className="flex shrink-0 flex-col" style={{ height: layoutState.bottomHeight }}>
                <BottomDock
                  tab={layoutState.bottomTab}
                  onSelectTab={(tab) => layout.patch({ bottomTab: tab })}
                  onClose={() => layout.patch({ bottomOpen: false })}
                  assets={liveAssets}
                  session={session}
                  api={api}
                  ui={ui}
                  consoleStore={consoleStore}
                  perfHistory={perfHistory}
                  browserView={layoutState.browserView}
                  onSetBrowserView={(view) => layout.patch({ browserView: view })}
                  onPlaceAsset={placeAsset}
                  onImportModels={importModels}
                  onAddLibraryAsset={addLibraryAsset}
                  importBusy={importBusy}
                />
              </div>
            </>
          ) : (
            <div className="pointer-events-auto shrink-0" style={{ height: COLLAPSED_DOCK_HEIGHT }} aria-hidden="true" />
          )}
        </div>

        {showRight ? (
          <div style={compact ? { ...overlayDockStyle, left: WORKSPACE_RAIL_WIDTH, right: 0 }
            : { width: rightWidth + DOCK_RESIZER_WIDTH }} className="pointer-events-auto shrink-0" aria-hidden="true" />
        ) : null}
      </div>

      <div className="pointer-events-auto shrink-0" style={{ height: STATUS_BAR_HEIGHT }} aria-hidden="true" />
      {bounds !== null ? (
        <RuneViewport width={bounds.width} height={bounds.height}>
          <RuneRoot theme={editorRuneTheme} layer={60} tabNavigation>
            <RuneView pin={bounds.pin}>
              <WorkspaceRail active={railActive} onSelect={(workspace) => {
                selectWorkspace(workspace);
                if (compact) setCompactDock(
                  workspace === "scene" || workspace === "materials" || workspace === "scripting" || workspace === "multiplayer" ? "hierarchy" : null,
                );
              }} />
              {runeSceneDock ? (
                <RuneView pin={[WORKSPACE_RAIL_WIDTH, HEADER_HEIGHT, null, null]} width={leftWidth} height={dockHeight} clip fill={editorRuneTheme.colors.bar}>
                  <RuneView role="tablist" label="Scene panels" layout="row" items="center" gap={2} padding={[0, 4, 0, 4]} height={32} shrink={false}>
                    {layoutState.workspace === "scripting" ? (
                      <RuneLabel value="Scripting" size={12} padding={[0, 6, 0, 6]} />
                    ) : LEFT_PAGES.map(page => {
                      const badge = page.id === "collections" ? state.document.collections.length
                        : page.id === "prefabs" ? state.document.prefabs.length
                        : page.id === "catalogs" ? api.getCatalogDefinitions().length : 0;
                      return <EditorRuneButton key={page.id} label={badge === 0 ? page.label : `${page.label} ${badge}`}
                        accessibleLabel={page.label} role="tab" active={layoutState.leftPage === page.id}
                        height={26} size={11} minWidth={0} padding={[0, 5, 0, 5]} run={() => layout.patch({ leftPage: page.id })} />;
                    })}
                    <RuneView grow={1} />
                    <EditorRuneButton icon="close" tooltip="Collapse left panel" height={26} minWidth={24} run={() => closeDock("hierarchy")} />
                  </RuneView>
                  {layoutState.workspace === "scripting" ? <ScriptingPanel session={session} api={api} />
                    : layoutState.leftPage === "collections" ? <CollectionsPanel session={session} />
                    : layoutState.leftPage === "prefabs" ? <PrefabsPanel session={session} api={api} />
                    : layoutState.leftPage === "catalogs" ? <CatalogsPanel session={session} definitions={api.getCatalogDefinitions()} />
                    : (
                    <HierarchyPanel
                      width={leftWidth}
                      height={dockHeight - 32}
                      session={session}
                      api={api}
                      onAdd={() => showPalette("add ")}
                      onRowContextMenu={(point, id) => {
                        const current = session.getState().selection;
                        if (!current.includes(id)) session.dispatch({ type: "select", ids: [id] });
                        ui.patch({
                          contextMenu: {
                            clientX: point.clientX,
                            clientY: point.clientY,
                            hitId: id,
                            ground: null,
                          },
                        });
                      }}
                    />
                  )}
                </RuneView>
              ) : null}
              {showRight ? (
                <RuneView pin={[null, HEADER_HEIGHT, 0, null]} width={rightWidth} height={dockHeight} clip fill={editorRuneTheme.colors.bar}>
                  <InspectorPanel
                    width={rightWidth}
                    height={dockHeight}
                    creatorPolicy={creatorPolicy}
                    session={session}
                    ui={ui}
                    api={api}
                    assets={liveAssets}
                    tab={layoutState.inspectorTab}
                    onSelectTab={(tab) => layout.patch({ inspectorTab: tab })}
                    collapsed={layoutState.collapsed}
                    onToggleSection={(id) => layout.toggleSection(id)}
                    onClose={() => closeDock("inspector")}
                  />
                </RuneView>
              ) : null}
              {!compact && runeSceneDock ? <RuneDockResizer label="Resize hierarchy panel" left={WORKSPACE_RAIL_WIDTH + leftWidth}
                top={HEADER_HEIGHT} height={dockHeight} sign={1} onResize={delta => layout.resize("leftWidth", delta)} /> : null}
              {!compact && showRight ? <RuneDockResizer label="Resize inspector panel" left={bounds.width - rightWidth - DOCK_RESIZER_WIDTH}
                top={HEADER_HEIGHT} height={dockHeight} sign={-1} onResize={delta => layout.resize("rightWidth", delta)} /> : null}
              {compact && compactDock !== null ? null : <PerformanceOverlay api={api} insets={bounds.view} availableWidth={leftOverlayWidth} />}
              {showWorldTool && worldToolHeight >= 40 ? (
                <RuneView pin={[null, bounds.view.top + 8, bounds.view.right + 8, null]} width={worldToolWidth} height={worldToolHeight}>
                  {worldTool === "terrain"
                    ? <TerrainPanel session={session} ui={ui} api={api} width={worldToolWidth} height={worldToolHeight} />
                    : <LightingPanel session={session} width={worldToolWidth} height={worldToolHeight} />}
                </RuneView>
              ) : null}
              {uiState.tool !== "terrain" && layoutState.workspace !== "lighting" && (!compact || compactDock === null) ? (
                <ViewportUtilityPanel document={state.document} api={api} selectionCount={state.selection.length} insets={bounds.view} />
              ) : null}
              {compact && compactDock !== null ? null : <OrientationWidget insets={bounds.view} availableWidth={leftOverlayWidth} />}
              {uiState.showElevation && terrainReadout !== undefined && (!compact || compactDock === null) ? <TerrainReadoutHud readout={terrainReadout} insets={bounds.view} /> : null}
              {compact ? compactDock === null ? (
                <RuneView pin={[bounds.view.left + 6, null, bounds.view.right + 6, bounds.view.bottom + 6]} layout="row" gap={4} justify="between">
                  <EditorRuneButton label="Hierarchy" variant="button" padding={[0, 6, 0, 6]} run={() => {
                    selectWorkspace("scene");
                    setCompactDock("hierarchy");
                  }} />
                  <EditorRuneButton label="Inspector" variant="button" padding={[0, 6, 0, 6]} run={() => setCompactDock("inspector")} />
                </RuneView>
              ) : null : !layoutState.leftOpen || !layoutState.rightOpen ? (
                <RuneView pin={[bounds.view.left + 8, bounds.view.top, bounds.view.right + 8, bounds.view.bottom]}
                  layout="row" justify="between" items="center">
                  {!layoutState.leftOpen ? <EditorRuneButton label="Hierarchy" tooltip="Open hierarchy panel" run={() => layout.patch({ leftOpen: true })} /> : <RuneView />}
                  {!layoutState.rightOpen ? <EditorRuneButton label="Inspector" tooltip="Open inspector panel" run={() => layout.patch({ rightOpen: true })} /> : null}
                </RuneView>
              ) : null}
              {placementHint !== null || toast !== null ? (
                <RuneView pin={[bounds.view.left + 8, bounds.view.top + 7, bounds.view.right + 8, null]} gap={4} items="center">
                  {placementHint === null ? null : <RuneLabel value={placementHint} fill="#103241ed" color="#caeffb" radius={8} padding={[5, 9, 5, 9]} />}
                  {toast === null ? null : <RuneLabel value={toast.text} fill={toast.tone === "error" ? "#521e2bee" : "#10402fee"}
                    color={toast.tone === "error" ? "#ffb5c2" : "#b7f4d6"} radius={8} padding={[5, 9, 5, 9]} />}
                </RuneView>
              ) : null}
              {!layoutState.bottomOpen && (!compact || compactDock === null) ? (
                <RuneView pin={[bounds.view.left, null, bounds.view.right, STATUS_BAR_HEIGHT]} height={COLLAPSED_DOCK_HEIGHT}
                  layout="row" padding={[3, 5, 3, 5]} gap={3} fill="#0e1014" items="center">
                  {BOTTOM_TOOLS.map(([id, label, short]) => <EditorRuneButton key={id}
                    label={bounds.width < 900 ? short : label} tooltip={label} run={() => openBottomTab(id)} />)}
                </RuneView>
              ) : null}
              <StatusBar api={api} history={perfHistory} objects={sceneStats.objects} foliage={sceneStats.foliage}
                selectionCount={state.selection.length} autosave={draftAutosave} />
              {recovery === null ? null : (
                <RuneView pin={[0, HEADER_HEIGHT + 10, 0, null]} items="center">
                  <RuneView width={Math.min(350, bounds.width - 24)} padding={9} gap={6} fill="#402b17f5" radius={8}
                    border={{ width: 1, color: "#a47736" }}>
                    <RuneLabel value="Unsaved edits from a previous session found." color="#fde7ba" />
                    <RuneView layout="row" gap={5} justify="end">
                      <EditorRuneButton label="Restore" variant="button" padding={[0, 8, 0, 8]} run={recovery.restore} />
                      <EditorRuneButton label="Discard" variant="button" padding={[0, 8, 0, 8]} run={recovery.discard} />
                    </RuneView>
                  </RuneView>
                </RuneView>
              )}
                <SceneToolbar
                  allowedKinds={allowedKinds}
                  tool={uiState.tool}
                  gizmoMode={uiState.gizmoMode}
                  gizmoSpace={uiState.gizmoSpace}
                  gizmoPivot={uiState.gizmoPivot}
                  snapMode={uiState.snapMode}
                  gridSize={uiState.gridSize}
                  rotationSnapDeg={uiState.rotationSnapDeg}
                  scaleSnap={uiState.scaleSnap}
                  cameraProjection={uiState.cameraProjection}
                  showGrid={uiState.showGrid}
                  showContours={uiState.showContours}
                  showSurfaceGrid={uiState.showSurfaceGrid}
                  showElevation={uiState.showElevation}
                  placementActive={placement !== null}
                  onSetTool={(tool) => ui.setTool(tool)}
                  onSetGizmoMode={(mode) => ui.patch({ gizmoMode: mode })}
                  onSetGizmoSpace={(space) => ui.patch({ gizmoSpace: space })}
                  onSetGizmoPivot={(pivot) => ui.patch({ gizmoPivot: pivot })}
                  onSetSnapMode={(mode) => ui.patch({ snapMode: mode })}
                  onSetGridSize={(size) => ui.patch({ gridSize: size })}
                  onSetRotationSnapDeg={(deg) => ui.patch({ rotationSnapDeg: deg })}
                  onSetScaleSnap={(snap) => ui.patch({ scaleSnap: snap })}
                  onSetCameraProjection={(projection) => ui.patch({ cameraProjection: projection })}
                  onToggleGrid={() => ui.patch({ showGrid: !uiState.showGrid })}
                  onToggleContours={() => ui.patch({ showContours: !uiState.showContours })}
                  onToggleSurfaceGrid={() => ui.patch({ showSurfaceGrid: !uiState.showSurfaceGrid })}
                  onToggleElevation={() => ui.patch({ showElevation: !uiState.showElevation })}
                  onFrame={() => {
                    const selected = session.getState().selection[0];
                    if (selected !== undefined) api.handle({ method: "camera_goto", id: selected });
                    else api.handle({ method: "camera_frame" });
                  }}
                  onStartPlacement={startPlacement}
                  onOpenAssistant={() => openBottomTab("assistant")}
                  assistantOpen={layoutState.bottomOpen && layoutState.bottomTab === "assistant"}
                />
                <TopAppBar
                  exitLabel={exitLabel}
                  gameId={gameId}
                  onExitToGame={onExitEditor}
                  dirty={dirty}
                  saveState={docSave.saveState}
                  lastSavedAt={docSave.lastSavedAt}
                  saveAvailable={docSave.available}
                  saveError={docSave.saveError}
                  canUndo={session.canUndo()}
                  canRedo={session.canRedo()}
                  onUndo={() => session.dispatch({ type: "undo" })}
                  onRedo={() => session.dispatch({ type: "redo" })}
                  onSave={docSave.doSave}
                  onPlay={() => api.setMode("play")}
                  onWalk={() => api.setMode("walk")}
                  onHud={() => api.setMode("hud")}
                  onImport={() => importInputRef.current?.click()}
                  onExport={exportJson}
                  onCopyJson={copyExportJson}
                  onOpenPalette={() => showPalette("")}
                  onToggleHelp={toggleHelp}
                  onResetLayout={() => layout.reset()}
                />
              {uiState.contextMenu !== null ? (
                <EditorContextMenu
                  x={uiState.contextMenu.clientX - bounds.pin[0]}
                  y={uiState.contextMenu.clientY - bounds.pin[1]}
                  actions={buildEditorContextMenu({
                    hitId: uiState.contextMenu.hitId,
                    selection: state.selection,
                    canPaste: clipboardFragment !== null,
                    canUnparent: (() => {
                      const ids =
                        state.selection.length > 0
                          ? state.selection
                          : uiState.contextMenu.hitId !== null
                            ? [uiState.contextMenu.hitId]
                            : [];
                      return ids.some((id) => editorParentOf(state.document, id) !== undefined);
                    })(),
                  })}
                  onPick={runContextAction}
                  onClose={closeContextMenu}
                />
              ) : null}
              {parentPicker !== null ? (
                <ParentPickerMenu
                  x={parentPicker.clientX - bounds.pin[0]}
                  y={parentPicker.clientY - bounds.pin[1]}
                  candidates={listParentCandidates(state.document, parentPicker.ids)}
                  onPick={(parentId) => {
                    const ids = [...parentPicker.ids];
                    setParentPicker(null);
                    const result = api.handle({ method: "set_parent", ids, parentId });
                    if (!result.ok) {
                      notify(result.error ?? "Parent to failed", "error");
                      return;
                    }
                    if (parentId === null) {
                      notify(ids.length === 1 ? "Unparented object" : `Unparented ${ids.length} objects`);
                    } else {
                      notify(
                        ids.length === 1
                          ? `Parented to ${parentId}`
                          : `Parented ${ids.length} objects to ${parentId}`,
                      );
                    }
                  }}
                  onClose={() => setParentPicker(null)}
                />
              ) : null}
              {paletteQuery !== null ? <CommandPalette commands={paletteCommands} initialQuery={paletteQuery} onClose={() => setPaletteQuery(null)} /> : null}
              {helpOpen ? (
                <RuneView pin={[0, 0, 0, 0]} modal role="dialog" label="Keyboard shortcuts" onBack={() => setHelpOpen(false)}>
                  <RuneView pin={[0, 0, 0, 0]} fill="#00000080" onDrag={({ phase, cancelled }) => {
                    if (phase === "up" && !cancelled) setHelpOpen(false);
                  }} />
                  <RuneView anchor="center" width={Math.min(448, bounds.width - 32)} maxHeight={bounds.height - 36}
                    padding={14} gap={8} fill="#14171d" radius={10} border={{ width: 1, color: "#343b47" }}>
                    <RuneView layout="row" items="center" justify="between">
                      <RuneLabel value="Keyboard shortcuts" size={15} weight={650} />
                      <EditorRuneButton label="Close" tooltip="Close shortcuts" run={() => setHelpOpen(false)} />
                    </RuneView>
                    <RuneView scroll height={Math.min(480, bounds.height - 120)} gap={5}>
                      {shortcuts.map(entry => <RuneView key={entry.keys} layout="row" gap={8}>
                        <RuneLabel value={entry.keys} width={112} shrink={false} mono color="#b3dae8" />
                        <RuneLabel value={entry.action} grow={1} />
                      </RuneView>)}
                    </RuneView>
                  </RuneView>
                </RuneView>
              ) : null}
            </RuneView>
          </RuneRoot>
        </RuneViewport>
      ) : null}
    </div>
  );
}
