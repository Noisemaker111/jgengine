/** @jsxImportSource @jgengine/core/ui/jsx */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "@jgengine/core/ui/jsx";
import { GridHelper } from "three";

import { disposeObjectTree, SceneObjectAttach } from "@jgengine/core/frame/useEngineDraw.draw";

import type { EditorCatalogDefinition, EditorDocument, EditorLayersInput } from "@jgengine/core/editor/index";
import { editorDocumentBounds, findEditorMarker } from "@jgengine/core/editor/index";
import { getSaveEndpoint } from "@jgengine/core/devtools/saveEndpoint";
import type { WorldOverlayProps } from "@jgengine/core/game/playableGame";
import type { WorldFeature } from "@jgengine/core/world/features";
import type { GuideRegion } from "@jgengine/core/terrain/terrainGuides";
import type { EditorUiPanelLayout } from "@jgengine/core/hud/hudDocument";
import { listActiveHudLayouts, subscribeActiveHudLayouts } from "@jgengine/core/hud/hudLayout";
import { HudLayoutPersistProvider } from "@jgengine/core/hud/hudLayoutPersist.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";
import { GamePlayerShell } from "@jgengine/core/shell/GamePlayerShell.draw";
import type { PlayableGame } from "@jgengine/core/shell/registry.draw";

import { assetsFromCatalog, type EditorAssetEntry } from "./AssetBrowser";
import { EditorCameraDriver } from "./EditorCameraDriver";
import { EditorChrome } from "./EditorChrome";
import { EditorLayerOverlays, PathDraftPreview } from "./DebugDraw";
import { AssetDropZone } from "./AssetDropZone";
import { createLibraryDropTarget, type LibraryDropTarget } from "./libraryDrag";
import { MaterialDropZone } from "./MaterialDropZone";
import { PerfProbe } from "./PerfProbe";
import { ScatterPreview } from "./ScatterPreview";
import { CityPreview } from "./CityPreview";
import { ClipPreviewLayer } from "./ClipPreviewLayer";
import { SelectionGizmo, ViewportSelect } from "./SelectionGizmo";
import { TerrainReadout } from "./TerrainReadout";
import { TerrainReadoutHud } from "./TerrainReadoutHud";
import { TerrainSculpt } from "./TerrainSculpt";
import { createTerrainReadoutStore, type TerrainReadoutStore } from "./terrainReadoutStore";
import { RuntimePlayInspectorChrome, RuntimePlayPublisher } from "./RuntimePlayBridge";
import {
  buildEditorNetworkSnapshot,
  type EditorNetworkPresenceInput,
} from "./networkSnapshot";
import { createEditorHost, type EditorHostApi, type EditorRunMode } from "./session";
import {
  createEditorUiStore,
  type CameraProjectionMode,
  type EditorUiStore,
  type GizmoPivot,
  type GizmoSpace,
  type EditorSnapMode,
} from "./uiStore";
import { useF2Chord } from "./useF2Chord";
import { shallowArrayEqual, useStoreSelector } from "./useStoreSelector";
import { EditorDocumentSaveContext, useDocumentSave } from "./useDocumentSave";
import { PlayModeBar } from "./shell/PlayModeBar";
import type { CreatorPolicy } from "@jgengine/core/editor/creatorStorage";

/** Props for mounting the scene editor over a playable game. */
export interface EditorAppProps {
  gameId: string;
  playable: PlayableGame;
  /** Layers to open. Defaults to `playable.editorLayers`, so a game shipping its document via `defineGame({ editorLayers })` needs no extra wiring. */
  layers?: EditorLayersInput | undefined;
  /** Game-exported gameplay catalog definitions (schemas + defaults) for the Data panel / catalog RPC. */
  catalogs?: readonly EditorCatalogDefinition[] | undefined;
  save?: EditorSaveFn | undefined;
  /** Skin for the play/walk escape chip. Omit for the default pill; pass `null` to hide it (F2+E still exits); pass a component to place the game's own. */
  modeChip?: ComponentType<{ mode: EditorRunMode; onExit: () => void }> | null | undefined;
  /**
   * Optional live multiplayer presence/session feed for the Network workspace.
   * Adapter config always comes from `playable.game.multiplayer`; this only supplies real
   * session identity and presence rows. Omit when the host has nothing live — the panel stays honest.
   */
  networkPresence?: EditorNetworkPresenceInput | undefined;
  /**
   * Called to close the editor and return to the game. Passed by `GameHost` when the editor was
   * summoned over a running game; when set, the chrome shows an "Exit to game" control. Omit for the
   * standalone editor, which has no game to return to.
   */
  onExitEditor?: (() => void) | undefined;
  /** Build a fresh playable from a captured document for each isolated playtest. */
  createPlaytest?: ((document: EditorDocument) => PlayableGame) | undefined;
  /** Reject document edits before they enter history, live sync, or saves. */
  validateDocument?: ((document: EditorDocument) => void) | undefined;
  /** Disable developer host publication and recovery drafts for a player creator. */
  playerCreator?: boolean | undefined;
  /** Catalog entries the player creator may place. */
  allowedAssets?: readonly string[] | undefined;
  allowedKinds?: readonly string[] | undefined;
  maxImportBytes?: number | undefined;
  creatorPolicy?: CreatorPolicy | undefined;
}

/** Persists an exported document JSON; resolves with where it landed or why it failed. */
export type EditorSaveFn = (json: string) => Promise<{ ok: boolean; path?: string; error?: string }>;

function endpointSaver(gameId: string): EditorSaveFn | undefined {
  const endpoint = getSaveEndpoint();
  if (endpoint === null) return undefined;
  return async (json) => {
    try {
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "editor-document", gameId, json }),
      });
      return (await response.json()) as { ok: boolean; path?: string; error?: string };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
}

interface StoredEditorPrefs {
  visibility?: Record<string, boolean>;
  gizmoSpace?: GizmoSpace;
  gizmoPivot?: GizmoPivot;
  snapMode?: EditorSnapMode;
  gridSize?: number;
  rotationSnapDeg?: number | null;
  scaleSnap?: number | null;
  cameraProjection?: CameraProjectionMode;
  showGrid?: boolean;
  showContours?: boolean;
  showSurfaceGrid?: boolean;
  showElevation?: boolean;
}

function prefsKey(gameId: string): string {
  return `jgeditor:prefs:${gameId}`;
}

function draftKey(gameId: string): string {
  return `jgeditor:draft:${gameId}`;
}

function readDraft(gameId: string): string | null {
  try {
    return localStorage.getItem(draftKey(gameId));
  } catch {
    return null;
  }
}

function writeDraft(gameId: string, json: string | null): void {
  try {
    if (json === null) localStorage.removeItem(draftKey(gameId));
    else localStorage.setItem(draftKey(gameId), json);
  } catch {
    return;
  }
}

const DRAFT_DEBOUNCE_MS = 800;

function loadPrefs(gameId: string): StoredEditorPrefs {
  try {
    const raw = localStorage.getItem(prefsKey(gameId));
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as StoredEditorPrefs;
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function savePrefs(gameId: string, prefs: StoredEditorPrefs): void {
  try {
    localStorage.setItem(prefsKey(gameId), JSON.stringify(prefs));
  } catch {
    return;
  }
}

/** Default readout region half-extent when a world declares no terrain bounds. */
const DEFAULT_READOUT_HALF = 64;

/**
 * Derives the XZ region the terrain-readability overlay samples: the sculpt snapshot's rect if the
 * world carries one, else the terrain descriptor's centered bounds, else a default square. Guides are
 * editor visualization, not authored content — the region is inferred, never stored in the scene.
 */
function readoutRegionFor(world: WorldFeature | undefined): GuideRegion {
  if (world !== undefined && world.kind === "environment") {
    const sculpt = world.sculpt;
    if (sculpt !== undefined) {
      return { minX: sculpt.bounds.minX, minZ: sculpt.bounds.minZ, maxX: sculpt.bounds.maxX, maxZ: sculpt.bounds.maxZ };
    }
    const bounds = world.terrain?.bounds;
    if (bounds !== undefined) {
      return { minX: -bounds.w / 2, minZ: -bounds.d / 2, maxX: bounds.w / 2, maxZ: bounds.d / 2 };
    }
  }
  return { minX: -DEFAULT_READOUT_HALF, minZ: -DEFAULT_READOUT_HALF, maxX: DEFAULT_READOUT_HALF, maxZ: DEFAULT_READOUT_HALF };
}

/** Idle window before the terrain overlay rebuilds off the edited field — bounds rebuild frequency during sculpting. */
const READOUT_REBUILD_MS = 250;

/** The editor's reference ground grid: 400 m across in 5 m cells, just above y=0. */
function EditorGrid() {
  const grid = useMemo(() => {
    const helper = new GridHelper(400, 80, "#3b4252", "#20242e");
    helper.position.set(0, 0.05, 0);
    return helper;
  }, []);
  useEffect(() => () => disposeObjectTree(grid), [grid]);
  return <SceneObjectAttach object={grid} />;
}

function EditorWorldOverlay({
  api,
  ui,
  world,
  readout,
  library,
}: {
  api: EditorHostApi;
  ui: EditorUiStore;
  world?: WorldFeature | undefined;
  readout: TerrainReadoutStore;
  library?: LibraryDropTarget | undefined;
}) {
  const session = api.getSession();
  const ctx = useGameContext();
  const visibilityStore = useMemo(
    () => ({ getState: api.getVisibility, subscribe: api.subscribeVisibility }),
    [api],
  );

  const document = useStoreSelector(session, (s) => s.document);
  const selection = useStoreSelector(session, (s) => s.selection, shallowArrayEqual);
  const visibility = useStoreSelector(visibilityStore, (v) => v);
  const showGrid = useStoreSelector(ui, (s) => s.showGrid);
  const showContours = useStoreSelector(ui, (s) => s.showContours);
  const showSurfaceGrid = useStoreSelector(ui, (s) => s.showSurfaceGrid);
  const showElevation = useStoreSelector(ui, (s) => s.showElevation);
  const pathPoint = useStoreSelector(ui, (s) => s.pathPoint);
  const pathDraft = useStoreSelector(ui, (s) => s.pathDraft);
  const hoverId = useStoreSelector(ui, (s) => s.hoverId);
  const groundHeightAt = useCallback((x: number, z: number) => ctx.world.groundHeightAt(x, z), [ctx.world]);

  // Publish the live composed ground field so the `bake_minimap` RPC can rasterize authored terrain.
  // Only available while the viewport is mounted; the cleanup nulls it so headless callers get null.
  useEffect(() => {
    api.setTerrainSampler(ctx.world.ground);
    return () => api.setTerrainSampler(null);
  }, [api, ctx.world]);

  const readoutRegion = useMemo(() => readoutRegionFor(world), [world]);
  const readoutActive = showContours || showSurfaceGrid || showElevation;
  // Debounced terrain version: rebuilds the overlay after sculpt edits settle, not every stroke frame.
  const [terrainVersion, setTerrainVersion] = useState(0);
  useEffect(() => {
    if (!readoutActive) return;
    setTerrainVersion((value) => value + 1);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = session.subscribe(() => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => setTerrainVersion((value) => value + 1), READOUT_REBUILD_MS);
    });
    return () => {
      if (timer !== null) clearTimeout(timer);
      unsubscribe();
    };
  }, [session, readoutActive]);

  return (
    <>
      <PerfProbe api={api} />
      <EditorCameraDriver api={api} />
      <ViewportSelect api={api} ui={ui} />
      <MaterialDropZone api={api} />
      <AssetDropZone api={api} library={library} />
      <TerrainSculpt api={api} ui={ui} world={world} />
      <ScatterPreview api={api} />
      <CityPreview api={api} />
      <ClipPreviewLayer api={api} ui={ui} />
      {showGrid ? <EditorGrid /> : null}
      {readoutActive ? (
        <TerrainReadout
          groundHeightAt={groundHeightAt}
          region={readoutRegion}
          showContours={showContours}
          showSurfaceGrid={showSurfaceGrid}
          version={terrainVersion}
          readout={readout}
        />
      ) : null}
      <EditorLayerOverlays
        document={document}
        visibility={visibility}
        selection={selection}
        hoverId={hoverId}
        activePathPoint={pathPoint}
        groundHeightAt={groundHeightAt}
      />
      {pathDraft.length > 0 ? <PathDraftPreview points={pathDraft} /> : null}
      <SelectionGizmo session={session} ui={ui} groundSnap={groundHeightAt} />
    </>
  );
}

/** Default skin for the play/walk escape chip; swap via `EditorAppProps.modeChip`, or pass `null` to hide it (F2+E still exits). */
function EditorModeChip({ mode, onExit }: { mode: EditorRunMode; onExit: () => void }) {
  return (
    <div data-jg-editor-chrome="" className="pointer-events-none absolute inset-x-0 top-2 z-50 flex justify-center">
      <button
        type="button"
        className="pointer-events-auto rounded-full border border-white/10 bg-black/70 px-4 py-1.5 text-[11px] text-neutral-100 shadow-lg shadow-black/40 backdrop-blur-md transition-colors hover:bg-black/90"
        onClick={onExit}
      >
        {mode === "play" ? "▶ Playing" : "🚶 Walking"} — back to editor (F2+E)
      </button>
    </div>
  );
}

/** Headless placement: wires the F2+E exit chord and renders `chip` (the default skin, a
 * game-supplied override, or nothing when `chip` is `null`) — the chord always works either way. */
function EditorModeChipHost({
  api,
  mode,
  chip,
}: {
  api: EditorHostApi;
  mode: EditorRunMode;
  chip: ComponentType<{ mode: EditorRunMode; onExit: () => void }> | null;
}) {
  const onExit = useCallback(() => api.setMode("edit"), [api]);
  useF2Chord("KeyE", onExit);
  if (chip === null) return null;
  const Chip = chip;
  return <Chip mode={mode} onExit={onExit} />;
}

/**
 * HUD-layout authoring surface, mounted in `hud` run mode over the game's real `HudCanvas`.
 * Enables drag/resize editing on every mounted HUD layout (including ones that mount after this
 * opens), so panel placement is reachable straight from the editor — no separate F2+C chord. Layout
 * edits flow through the injected `HudLayoutPersistProvider` (`onPanelCommit` → undoable
 * `setUiPanel`). When the author finishes (the canvas "Done" button, Esc, or F2+C toggles editing
 * off), HUD mode exits back to edit. F2+E also exits. Editing is turned back off for every layout on
 * unmount.
 */
function HudLayoutEditingHost({ api }: { api: EditorHostApi }) {
  const exit = useCallback(() => api.setMode("edit"), [api]);
  useF2Chord("KeyE", exit);
  useEffect(() => {
    const tracked = new Map<ReturnType<typeof listActiveHudLayouts>[number], () => void>();
    let disposed = false;
    const arm = (layout: ReturnType<typeof listActiveHudLayouts>[number]) => {
      if (tracked.has(layout)) return;
      // Force editing on first, then watch: a later transition back to `editing: false`
      // (author pressed Done/Esc/F2+C) is the signal to leave HUD mode.
      layout.setEditing(true);
      const unsubscribe = layout.subscribe((state) => {
        if (!disposed && !state.editing) exit();
      });
      tracked.set(layout, unsubscribe);
    };
    const sync = () => {
      for (const layout of listActiveHudLayouts()) arm(layout);
    };
    sync();
    const unsubscribeRegistry = subscribeActiveHudLayouts(sync);
    return () => {
      disposed = true;
      unsubscribeRegistry();
      for (const [layout, unsubscribe] of tracked) {
        unsubscribe();
        layout.setEditing(false);
      }
    };
  }, [exit]);
  const hasPanels = listActiveHudLayouts().length > 0;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-[60] flex justify-center">
      <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-white/10 bg-black/80 px-4 py-1.5 text-[11px] text-neutral-100 shadow-lg shadow-black/40 backdrop-blur-md">
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.8)]" />
          {hasPanels ? "HUD layout — drag panels to place; edits save to the scene" : "This game mounts no HUD panels to lay out"}
        </span>
        <button
          type="button"
          className="rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/15"
          onClick={exit}
        >
          Done (F2+E)
        </button>
      </div>
    </div>
  );
}

/** Prefer a grounded spawn for the first shot — full-world framing clips past default far=300. */
function resolveEditorCamera(document: EditorDocument): {
  target: { x: number; y: number; z: number };
  span: number;
  far: number;
} {
  const spawn =
    findEditorMarker(document, "player_spawn") ??
    findEditorMarker(document, "car_start") ??
    document.markers[0];
  const bounds = editorDocumentBounds(document);
  const worldSpan =
    bounds === null
      ? 200
      : Math.max(80, Math.hypot(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) * 0.55);

  if (spawn !== undefined) {
    return {
      target: { x: spawn.position.x, y: spawn.position.y + 8, z: spawn.position.z },
      span: Math.min(180, Math.max(60, worldSpan * 0.12)),
      far: Math.max(4000, worldSpan * 4),
    };
  }
  if (bounds === null) {
    return { target: { x: 0, y: 12, z: 0 }, span: 80, far: 4000 };
  }
  return {
    target: {
      x: (bounds.min.x + bounds.max.x) / 2,
      y: (bounds.min.y + bounds.max.y) / 2 + 12,
      z: (bounds.min.z + bounds.max.z) / 2,
    },
    span: Math.min(220, worldSpan),
    far: Math.max(4000, worldSpan * 4),
  };
}

/** Top-level scene editor: author spawns/zones/paths/notes visually over edit, walk, or play modes. */
export function EditorApp({ gameId, playable, layers, catalogs, save, modeChip, networkPresence, onExitEditor, createPlaytest, validateDocument, playerCreator, allowedAssets, allowedKinds, maxImportBytes, creatorPolicy }: EditorAppProps) {
  const resolvedModeChip = modeChip === undefined ? EditorModeChip : modeChip;
  const saveFn = useMemo(() => save ?? endpointSaver(gameId), [save, gameId]);
  const networkSnapshot = useMemo(
    () =>
      buildEditorNetworkSnapshot({
        gameId,
        multiplayer: playable.game.multiplayer,
        presence: networkPresence,
      }),
    [gameId, playable, networkPresence],
  );
  const uiStoreRef = useRef<EditorUiStore | null>(null);
  if (uiStoreRef.current === null) uiStoreRef.current = createEditorUiStore();
  const ui = uiStoreRef.current;
  const readoutStoreRef = useRef<TerrainReadoutStore | null>(null);
  if (readoutStoreRef.current === null) readoutStoreRef.current = createTerrainReadoutStore();
  const readout = readoutStoreRef.current;
  const libraryDropRef = useRef<LibraryDropTarget | null>(null);
  libraryDropRef.current ??= createLibraryDropTarget();
  const libraryDrop = playerCreator === true ? undefined : libraryDropRef.current;

  const catalogAssets = useMemo(() => {
    try {
      const ids = playable.game.assets.ids().filter((id) => allowedAssets === undefined || allowedAssets.includes(id));
      return assetsFromCatalog(ids, (id) => playable.game.assets.resolve(id));
    } catch {
      return [] as EditorAssetEntry[];
    }
  }, [playable, allowedAssets]);

  const resolvedLayers = layers ?? playable.scene?.editorLayers;
  const host = useMemo(() => {
    const created = createEditorHost({
      gameId,
      layers: resolvedLayers,
      catalogs,
      assets: catalogAssets,
      validateDocument,
      isolatedPlaytest: createPlaytest !== undefined,
      publishGlobal: playerCreator !== true,
      persistAssetUrls: playerCreator !== true,
    });
    return {
      ...created,
      baselineJson: created.session.exportJson(true),
      baselineDocument: created.session.getState().document,
    };
  }, [gameId, resolvedLayers, catalogs, catalogAssets, createPlaytest, validateDocument, playerCreator]);

  useEffect(() => host.dispose, [host]);
  const documentSave = useDocumentSave(host.session, saveFn);

  const modeStore = useMemo(
    () => ({ getState: host.api.getMode, subscribe: host.api.subscribeMode }),
    [host],
  );
  const mode = useStoreSelector(modeStore, (m) => m);

  const [pendingDraft, setPendingDraft] = useState<string | null>(null);

  useEffect(() => {
    if (playerCreator) return;
    const draft = readDraft(gameId);
    if (draft !== null && draft !== host.baselineJson) setPendingDraft(draft);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = host.session.subscribe(() => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        const json = host.session.exportJson(true);
        writeDraft(gameId, json === host.baselineJson ? null : json);
      }, DRAFT_DEBOUNCE_MS);
    });
    return () => {
      if (timer !== null) clearTimeout(timer);
      unsubscribe();
    };
  }, [gameId, host, playerCreator]);

  const restoreDraft = () => {
    if (pendingDraft === null) return;
    // A draft that will not import stays stored, so the error is not also the end of the work.
    host.session.dispatch({ type: "importJson", json: pendingDraft });
    setPendingDraft(null);
  };
  const discardDraft = () => {
    writeDraft(gameId, null);
    setPendingDraft(null);
  };

  useEffect(() => {
    const prefs = loadPrefs(gameId);
    if (prefs.visibility !== undefined) {
      host.api.setVisibility({ ...host.api.getVisibility(), ...prefs.visibility });
    }
    ui.patch({
      ...(prefs.gizmoSpace === undefined ? {} : { gizmoSpace: prefs.gizmoSpace }),
      ...(prefs.gizmoPivot === undefined ? {} : { gizmoPivot: prefs.gizmoPivot }),
      ...(prefs.snapMode === undefined ? {} : { snapMode: prefs.snapMode }),
      ...(prefs.gridSize === undefined ? {} : { gridSize: prefs.gridSize }),
      ...(prefs.rotationSnapDeg === undefined ? {} : { rotationSnapDeg: prefs.rotationSnapDeg }),
      ...(prefs.scaleSnap === undefined ? {} : { scaleSnap: prefs.scaleSnap }),
      ...(prefs.cameraProjection === undefined ? {} : { cameraProjection: prefs.cameraProjection }),
      ...(prefs.showGrid === undefined ? {} : { showGrid: prefs.showGrid }),
      ...(prefs.showContours === undefined ? {} : { showContours: prefs.showContours }),
      ...(prefs.showSurfaceGrid === undefined ? {} : { showSurfaceGrid: prefs.showSurfaceGrid }),
      ...(prefs.showElevation === undefined ? {} : { showElevation: prefs.showElevation }),
    });
    const persist = () => {
      const state = ui.getState();
      savePrefs(gameId, {
        visibility: host.api.getVisibility(),
        gizmoSpace: state.gizmoSpace,
        gizmoPivot: state.gizmoPivot,
        snapMode: state.snapMode,
        gridSize: state.gridSize,
        rotationSnapDeg: state.rotationSnapDeg,
        scaleSnap: state.scaleSnap,
        cameraProjection: state.cameraProjection,
        showGrid: state.showGrid,
        showContours: state.showContours,
        showSurfaceGrid: state.showSurfaceGrid,
        showElevation: state.showElevation,
      });
    };
    const unsubscribeVisibility = host.api.subscribeVisibility(persist);
    const unsubscribeUi = ui.subscribe(persist);
    return () => {
      unsubscribeVisibility();
      unsubscribeUi();
    };
  }, [gameId, host, ui]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset["jgEditor"] = "1";
    document.documentElement.dataset["jgEditorGame"] = gameId;
    let active = true;
    let frame = 0;
    const signalReady = async () => {
      try {
        await import("./editor.css");
      } catch (error) {
        if (active) console.error("Failed to load the editor stylesheet:", error);
        return;
      }
      if (!active) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          document.documentElement.dataset["jgFrameReady"] = "1";
          if (document.documentElement.dataset["jgCapture"] === "preparing") {
            document.documentElement.dataset["jgCapture"] = "ready";
          }
        });
      });
    };
    void signalReady();
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      delete document.documentElement.dataset["jgEditor"];
      delete document.documentElement.dataset["jgEditorGame"];
    };
  }, [gameId]);

  const initialCamera = useMemo(
    () => resolveEditorCamera(host.session.getState().document),
    [host],
  );
  const cameraProjection = useStoreSelector(ui, (state) => state.cameraProjection);
  const playtestPlayable = useMemo(() => {
    const snapshot = host.api.getPlayDocument();
    return mode === "play" && createPlaytest !== undefined && snapshot !== null ? createPlaytest(snapshot) : playable;
  }, [mode, host, createPlaytest, playable]);

  const editorPlayable: PlayableGame = useMemo(() => {
    const frozenLoop = {
      onInit: playable.loop.onInit,
      onNewPlayer: playable.loop.onNewPlayer,
      onTick: () => {
        // Placement/walk views freeze combat/AI so the frame isn't burned on sim.
      },
      ...(playable.loop.onPlayerLeave === undefined ? {} : { onPlayerLeave: playable.loop.onPlayerLeave }),
      onReset: playable.loop.onReset,
      onDispose: playable.loop.onDispose,
    };

    const { target, span, far } = initialCamera;
    // Free-orbit inspection camera shared by edit and HUD-layout modes: no pointer lock, so the HUD
    // panels stay draggable while the authored world renders behind them. Orthographic projection
    // remounts the engine canvas (orthographic mode is chosen at mount); zoom scales with scene span so
    // large worlds stay framed without a hand-tuned default.
    const orthoZoom = Math.max(4, Math.min(80, 420 / Math.max(span, 1)));
    const inspectionCamera = {
      rig: "inspection" as const,
      projection: cameraProjection,
      frustum: {
        fov: 55,
        near: 0.5,
        far,
        ...(cameraProjection === "orthographic" ? { zoom: orthoZoom } : {}),
      },
      inspection: {
        target,
        initialDistance: span,
        initialPosition: {
          x: target.x + span * 0.35,
          y: target.y + span * 0.55,
          z: target.z + span * 0.75,
        },
        minDistance: 4,
        maxDistance: Math.max(far * 0.9, span * 8),
        pan: true,
        rotateSpeed: 0.7,
        zoomSpeed: 1.1,
        minPolarAngle: 0.15,
        maxPolarAngle: Math.PI * 0.48,
      },
    };

    if (mode === "hud") {
      const BaseUI = playable.GameUI;
      return {
        ...playable,
        GameUI: function EditorHudUi() {
          return (
            <>
              {BaseUI !== undefined ? <BaseUI /> : null}
              <HudLayoutEditingHost api={host.api} />
            </>
          );
        },
        scene: {
          ...playable.scene,
          WorldOverlay: function EditorHudOverlay() {
            return <PerfProbe api={host.api} />;
          },
        },
        rendering: { ...playable.rendering, shadows: false },
        loop: frozenLoop,
        camera: inspectionCamera,
      };
    }

    if (mode === "play") {
      const playtest = playtestPlayable;
      const BaseUI = playtest.GameUI;
      const BaseOverlay = playtest.scene?.WorldOverlay;
      const useBuiltinPlayChrome = resolvedModeChip === EditorModeChip;
      return {
        ...playtest,
        GameUI: function EditorPlayUi() {
          const onExit = useCallback(() => host.api.setMode("edit"), []);
          useF2Chord("KeyE", onExit);
          return (
            <>
              {BaseUI !== undefined ? <BaseUI /> : null}
              {playerCreator ? (
                <PlayModeBar gameId={gameId} api={host.api} onExit={onExit} exitLabel="Return to editor" />
              ) : useBuiltinPlayChrome ? (
                <RuntimePlayInspectorChrome gameId={gameId} api={host.api} onExit={onExit} />
              ) : (
                <EditorModeChipHost api={host.api} mode="play" chip={resolvedModeChip} />
              )}
            </>
          );
        },
        scene: {
          ...playtest.scene,
          WorldOverlay: function EditorPlayOverlay({ ctx }: WorldOverlayProps) {
            return (
              <>
                {BaseOverlay !== undefined ? <BaseOverlay ctx={ctx} /> : null}
                <PerfProbe api={host.api} />
                <RuntimePlayPublisher api={host.api} />
              </>
            );
          },
        },
      };
    }

    if (mode === "walk") {
      return {
        ...playable,
        GameUI: function EditorWalkUi() {
          return <EditorModeChipHost api={host.api} mode="walk" chip={resolvedModeChip} />;
        },
        scene: {
          ...playable.scene,
          WorldOverlay: function EditorWalkOverlay() {
            const ctx = useGameContext();
            return (
              <>
                <PerfProbe api={host.api} />
                <EditorLayerOverlays
                  document={host.api.getSession().getState().document}
                  visibility={host.api.getVisibility()}
                  selection={host.api.getSession().getState().selection}
                  groundHeightAt={(x, z) => ctx.world.groundHeightAt(x, z)}
                />
              </>
            );
          },
        },
        loop: frozenLoop,
      };
    }

    const BaseOverlay = playable.scene?.WorldOverlay;
    const WorldOverlay: ComponentType<WorldOverlayProps> = function EditorOverlay({ ctx }) {
      return <>
        {BaseOverlay !== undefined ? <BaseOverlay ctx={ctx} /> : null}
        <EditorWorldOverlay api={host.api} ui={ui} world={playable.game.world} readout={readout} library={libraryDrop} />
      </>;
    };
    const registerImportedAsset = (id: string, url: string) => {
      try {
        playable.game.assets.register(id, { url });
      } catch {
        // Catalog may reject late registration in some hosts; place_asset still keeps meta.url.
      }
    };
    const GameUI: ComponentType = function EditorUi() {
      return (
        <EditorChrome
          gameId={gameId}
          session={host.api.getSession()}
          api={host.api}
          assets={catalogAssets}
          ui={ui}
          baselineDocument={host.baselineDocument}
          save={saveFn}
          networkSnapshot={networkSnapshot}
          onRegisterAsset={registerImportedAsset}
          libraryDropTarget={libraryDrop}
          onExitEditor={onExitEditor}
          allowedKinds={allowedKinds}
          exitLabel={playerCreator ? "Return to saved scenes" : undefined}
          maxImportBytes={maxImportBytes}
          draftAutosave={playerCreator !== true}
          creatorPolicy={creatorPolicy}
          {...(playerCreator ? { importAsset: async () => { throw new Error("Choose an asset from the approved catalog"); } } : {})}
        />
      );
    };
    return {
      ...playable,
      GameUI,
      scene: { ...playable.scene, WorldOverlay },
      rendering: { ...playable.rendering, shadows: false },
      loop: frozenLoop,
      // Drop FPS gun chrome; keep world only.
      // WorldOverlay above is the editor layers, not PandoraViewmodel.
      camera: inspectionCamera,
    };
  }, [playable, host, gameId, initialCamera, cameraProjection, catalogAssets, ui, readout, mode, saveFn, resolvedModeChip, networkSnapshot, onExitEditor, playtestPlayable, allowedKinds, playerCreator, maxImportBytes, creatorPolicy, libraryDrop]);

  const showElevation = useStoreSelector(ui, (s) => s.showElevation);

  const onPanelCommit = useCallback(
    (id: string, panel: EditorUiPanelLayout) => {
      host.session.dispatch({ type: "setUiPanel", id, patch: panel });
    },
    [host],
  );

  return (
    <div className="relative h-full w-full bg-neutral-950" data-jg-editor-surface="embedded" data-jg-editor="1" data-jg-editor-game={gameId}>
      <HudLayoutPersistProvider onPanelCommit={onPanelCommit}>
        <EditorDocumentSaveContext.Provider value={documentSave}>
          <GamePlayerShell key={mode} playable={editorPlayable} />
        </EditorDocumentSaveContext.Provider>
      </HudLayoutPersistProvider>
      {mode === "edit" && showElevation ? <TerrainReadoutHud readout={readout} /> : null}
      {pendingDraft !== null && mode === "edit" ? (
        <div data-jg-editor-chrome="" className="absolute left-1/2 top-14 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-xl border border-amber-400/30 bg-amber-950/90 px-4 py-2 text-xs text-amber-100 shadow-2xl shadow-black/50 backdrop-blur-md">
          <span>Unsaved edits from a previous session found.</span>
          <button type="button" className="rounded-md bg-gradient-to-b from-amber-500 to-amber-600 px-2.5 py-1 font-semibold text-white shadow-md shadow-amber-950/50 transition-colors hover:from-amber-400 hover:to-amber-500" onClick={restoreDraft}>Restore</button>
          <button type="button" className="rounded-md bg-white/[0.07] px-2.5 py-1 ring-1 ring-inset ring-white/[0.06] transition-colors hover:bg-white/15" onClick={discardDraft}>Discard</button>
        </div>
      ) : null}
    </div>
  );
}
