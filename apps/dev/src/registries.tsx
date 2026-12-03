/** @jsxImportSource @jgengine/core/ui/jsx */
/**
 * Runner registries: the `import.meta.glob` discovery that turns every
 * `games/*` folder into lazy game/preview/editor loaders, the built-in demo
 * registry, and the camera-preset overlay. All loaders are lazy — importing
 * this module scans no game code until something is actually requested.
 */
import type { ComponentType } from "@jgengine/core/ui/jsx";

import { devtools } from "@jgengine/core/devtools/devtools";
import { resolveTerrainField } from "@jgengine/core/terrain/terrain";
import type { CameraRigConfig } from "@jgengine/core/runtime/cameraDirector";
import type { GameCameraConfig } from "@jgengine/core/game/playableGame";
import { applyStoredDevtoolsOverrides } from "@jgengine/core/devtools/DevtoolsOverlay.draw";
import type { UiPreviewScenario } from "@jgengine/core/shell/GameUiPreview.draw";
import type { GamePlayerShell } from "@jgengine/core/shell/GamePlayerShell.draw";
import type { GameRegistry, PlayableGame } from "@jgengine/core/shell/registry.draw";

import { CAM, resolvedLook, resolvedLookFrom } from "./appEnv";
import { setCaptureStatus } from "./captureReady";
import { engineCopySources, servedGame, servedModule } from "./servedGame";
import { formatAppliedAim, resolveLookCamera, type LookMarkers } from "./lookCamera";
import { installCaptureCamera } from "@jgengine/core/world/captureCamera";
import { demosWithDomChrome } from "./demoChrome";
const CAMERA_PRESETS: Record<string, GameCameraConfig> = {
  orbit: { rig: "orbit" },
  first: { rig: "first" },
  topdown: { rig: "topDown", rigs: { topDown: { yaw: 0, pitch: 1.35, height: 20 } } },
  iso: { rig: "topDown", rigs: { topDown: { yaw: Math.PI / 4, pitch: 0.95, height: 18 } } },
  rts: { rig: "rts", rigs: { rts: { yaw: Math.PI / 5, pitch: 1.0, height: 22, panSpeed: 26 } } },
  shoulder: { rig: "shoulder", rigs: { shoulder: { shoulderOffset: 0.7, distance: 3.4, heightOffset: 1.6 } } },
  lockon: { rig: "lockOn", rigs: { lockOn: { distance: 5.5, height: 2.6, framingBias: 0.55 } } },
  chase: {
    rig: "chase",
    rigs: {
      chase: { distance: 6.5, height: 2.8, fov: { base: 55, max: 82, speedForMax: 12 } },
    },
  },
  cockpit: { rig: "chase", rigs: { chase: { view: "cockpit" } } },
  rear: { rig: "chase", rigs: { chase: { view: "rear" } } },
  observer: {
    rig: "observer",
    rigs: {
      observer: { bind: { kind: "entity", entityId: "sensor-showcase-culprit" }, distance: 7, height: 3.5, orbitSpeed: 0.3 },
    },
  },
  side2d: { rig: "sideScroll", lens: { projection: "orthographic" } },
};

/**
 * `?look=` → the shipped `observer` rig bound to that point with the orbit stopped. Without this a
 * capture can only be aimed by moving the player and hoping: the spawn override does not pin look
 * yaw, and anything that walks has walked by the time the frame settles. A rejected aim raises the
 * capture error status so the host fails with the reason instead of shooting the game's own camera.
 */
function lookCamera(game: PlayableGame, markers: LookMarkers | undefined): GameCameraConfig | undefined {
  const world = game.game.world;
  const terrain = resolveTerrainField(world?.kind === "environment" ? world.terrain : undefined);
  const resolution = resolveLookCamera({
    look: resolvedLook(),
    lookFrom: resolvedLookFrom(),
    terrain,
    ...(markers === undefined ? {} : { markers }),
  });
  if (resolution.kind === "none") return undefined;
  if (resolution.kind === "error") {
    // Fails the capture handshake rather than throwing: `setCaptureStatus("error")` is sticky, so
    // the host reports this reason instead of a load-error stack wrapped around it.
    const message = `look override rejected: ${resolution.message}`;
    setCaptureStatus("error", message);
    console.error(`[jgengine:capture] ${message}`);
    return undefined;
  }
  const summary = formatAppliedAim(resolution.applied);
  document.documentElement.dataset["jgLook"] = summary;
  console.debug("[jgengine:capture] look", summary);
  return resolution.camera;
}

/**
 * Authored marker positions for `?look=@marker:<id>`, loaded only when an aim actually names
 * one — the editor document is a separate async load every other capture has no reason to pay.
 */
export async function loadLookMarkers(gameId: string): Promise<LookMarkers | undefined> {
  const look = resolvedLook();
  if (look === null || !look.startsWith("@marker:")) return undefined;
  const layers = await editorLayerRegistry[gameId]?.();
  const { normalizeEditorLayers } = await import("@jgengine/core/editor/index");
  const doc = normalizeEditorLayers(layers ?? null);
  return Object.fromEntries(doc.markers.map((marker) => [marker.id, { ...marker.position }]));
}

export function withCameraPreset(game: PlayableGame, markers?: LookMarkers): PlayableGame {
  const look = lookCamera(game, markers);
  if (look !== undefined) {
    // The game may still select its own rig at runtime (ctx.camera.setRig, a persisted settings
    // camera, a director cinematic), which would photograph its camera instead of this framing.
    // The installed capture camera is read above all of those by the shell.
    installCaptureCamera({ kind: look.rig ?? "observer", config: rigConfigOf(look) });
    return { ...game, camera: { ...game.camera, ...look } };
  }
  const preset = CAM === null ? undefined : CAMERA_PRESETS[CAM];
  if (preset === undefined) {
    installCaptureCamera(null);
    return game;
  }
  installCaptureCamera({ kind: preset.rig ?? "observer", config: rigConfigOf(preset) });
  return { ...game, camera: { ...game.camera, ...preset } };
}

/** The data half of a camera config, which is what an installed capture camera carries. */
function rigConfigOf(config: GameCameraConfig): CameraRigConfig {
  const { rig: _rig, lens: _lens, follow, ...rest } = config;
  if (follow === undefined) return rest;
  const { weapon: _weapon, onCameraFollow: _onCameraFollow, ...followData } = follow;
  return { ...rest, follow: followData };
}

// Vite rewrites every `import.meta.glob(...)` call below into a module map. Outside a browser
// (a test or a tool importing this registry) those calls cannot run, so the registry has no Games.
const hasViteGlob = typeof window !== "undefined";

export type GameEntry = ComponentType<Pick<Parameters<typeof GamePlayerShell>[0], "playable" | "onContextReady">>;

type GameModule = {
  game: PlayableGame;
  GameEntry?: GameEntry;
  uiScenario?: UiPreviewScenario;
  editorLayers?: import("@jgengine/core/editor/index").EditorLayersInput;
  editorCatalogs?: import("@jgengine/core/editor/index").EditorCatalogsInput;
};

const gameModules = (hasViteGlob ? import.meta.glob<GameModule>("../../../games/*/src/index.tsx") : {});

const gameStyleModules = (hasViteGlob ? import.meta.glob<Record<string, unknown>>("../../../games/*/src/style.css") : {});

const gameSourceModules = (hasViteGlob ? import.meta.glob<Record<string, unknown>>([
  "../../../games/*/src/**/*.{ts,tsx}",
  // Each exclusion spells out the same root as the pattern it trims. A bare `!**/main.tsx` held in the
  // dev server but not in a production build, which then bundled every game's tests and its standalone
  // `main.tsx`: opening a game ran its tests in the page and mounted a second React root on `#root`
  // that cleared the first one's nodes (`removeChild ... not a child of this node`).
  "!../../../games/*/src/**/main.tsx",
  "!../../../games/*/src/**/*.test.*",
  // A worker entry (`new Worker(new URL("./xWorker.ts", ...))`) runs its own message loop at the top
  // level: imported into the page it listens on window and outlives the game.
  "!../../../games/*/src/**/*Worker.ts",
]) : {});

export async function loadGameStyle(gameId: string): Promise<void> {
  if (servedGame?.id === gameId) {
    if (import.meta.env["VITE_JG_GAME_HAS_STYLE"] === true) await servedModule("src/style.css");
    return;
  }
  await gameStyleModules[`../../../games/${gameId}/src/style.css`]?.();
}

export async function discoverGameTunables(gameId: string, gameName: string): Promise<void> {
  // A `--game-dir` game must not import the engine's own `games/<id>` copy: those modules pull in
  // that copy's style.css, whose stale rules then load after the served game's and win. Scan only
  // the served entry, which Vite cannot glob beyond.
  if (servedGame?.id === gameId) {
    try {
      devtools.discover.scanModule(await servedModule<Record<string, unknown>>("src/index.tsx"));
    } catch (error) {
      console.warn(`[jgengine:devtools] skipped the served ${gameId} during tunable discovery`, error);
    }
    applyStoredDevtoolsOverrides(gameName);
    return;
  }
  const wanted = new Set(engineCopySources(Object.keys(gameSourceModules), gameId, servedGame));
  const loaders = Object.entries(gameSourceModules).filter(([path]) => wanted.has(path));
  const loaded = await Promise.all(
    loaders.map(async ([path, loader]) => {
      try {
        return await loader();
      } catch (error) {
        console.warn(`[jgengine:devtools] skipped ${path} during tunable discovery`, error);
        return null;
      }
    }),
  );
  for (const moduleExports of loaded) {
    if (moduleExports !== null) devtools.discover.scanModule(moduleExports);
  }
  applyStoredDevtoolsOverrides(gameName);
}

export const gameLoaders = [
  ...Object.entries(gameModules).map(([path, loader]) => [path.split("/").at(-3)!, loader] as const),
  ...(servedGame === null
    ? []
    : [[servedGame.id, () => servedModule<GameModule>("src/index.tsx")] as const]),
];

const gameEntries = Object.fromEntries(
  gameLoaders.map(([id, loader]) => [id, () => loader().then((module) => module.game)]),
);

export const gameEntryRegistry: Partial<Record<string, () => Promise<GameEntry | undefined>>> = Object.fromEntries(
  gameLoaders.map(([id, load]) => [id, () => load().then((module) => module.GameEntry)]),
);

const editorSceneModules = (hasViteGlob ? import.meta.glob<{ default: unknown }>(
  "../../../games/*/src/editor.scene.json",
) : {});

const editorSceneRegistry: Partial<Record<string, () => Promise<unknown>>> = {
  ...Object.fromEntries(
    Object.entries(editorSceneModules).map(([path, loader]) => [
      path.split("/").at(-3)!,
      () => loader().then((module) => module.default),
    ]),
  ),
  ...(servedGame === null
    ? {}
    : {
        [servedGame.id]: () =>
          servedModule<{ default: unknown }>("src/editor.scene.json")
            .then((module) => module.default)
            .catch(() => undefined),
      }),
};

export const editorLayerRegistry: Partial<
  Record<string, () => Promise<import("@jgengine/core/editor/index").EditorLayersInput | undefined>>
> = Object.fromEntries(
  gameLoaders.map(([id, loader]) => [
    id,
    async () => {
      const [module, editorModule, savedScene] = await Promise.all([
        loader(),
        import("@jgengine/core/editor/index"),
        editorSceneRegistry[id]?.() ?? Promise.resolve(undefined),
      ]);
      if (savedScene === undefined) return module.editorLayers;
      const base = editorModule.normalizeEditorLayers(module.editorLayers ?? null);
      const overlay = editorModule.normalizeEditorLayers(
        savedScene as import("@jgengine/core/editor/index").EditorLayersInput,
      );
      return editorModule.applyEditorDocumentOverlay(base, overlay);
    },
  ]),
);

export const gameRegistry: GameRegistry = demosWithDomChrome({
  "hosted-authority": () => new URLSearchParams(window.location.search).get("presentation") === "recovery"
    ? import("./demo/presentationRecoveryDemo").then((module) => module.presentationRecoveryDemoGame)
    : import("./demo/hostedAuthorityDemo").then((module) => module.hostedAuthorityDemoGame),
  "material-showcase": () => import("./demo/materialShowcase").then((module) => module.materialShowcaseGame),
  "material-library": () => import("./demo/materialLibrary").then((module) => module.materialLibraryGame),
  "vfx-library": () => import("./demo/vfxLibrary").then((module) => module.vfxLibraryGame),
  "foliage-wind": () => import("./demo/foliageWindDemo").then((module) => module.foliageWindGame),
  fire: () => import("./demo/fireDemo").then((module) => module.fireDemoGame),
  "grass-field": () => import("./demo/grassFieldDemo").then((module) => module.grassFieldGame),
  "grass-looks": () => import("./demo/grassLooksDemo").then((module) => module.grassLooksGame),
  "grass-reference": () => import("./demo/grassReferenceDemo").then((module) => module.grassReferenceGame),
  "generator-variants": () => import("./demo/generatorVariantsDemo").then((module) => module.generatorVariantsGame),
  "nature-variants": () => import("./demo/natureVariantsDemo").then((module) => module.natureVariantsGame),
  "plant-styles": () => import("./demo/plantStylesDemo").then((module) => module.plantStylesGame),
  "plant-library": () => import("./demo/plantLibraryDemo").then((module) => module.plantLibraryGame),
  "plant-life-cycle": () => import("./demo/plantLifeCycleDemo").then((module) => module.plantLifeCycleGame),
  "forest-stand": () => import("./demo/forestStandDemo").then((module) => module.forestStandGame),
  "material-variants": () => import("./demo/materialVariantsDemo").then((module) => module.materialVariantsGame),
  decals: () => import("./demo/decalShowcase").then((module) => module.decalShowcaseGame),
  "terrain-layers": () => import("./demo/terrainLayersDemo").then((module) => module.terrainLayersGame),
  "terrain-macro": () => import("./demo/terrainMacroDemo").then((module) => module.terrainMacroGame),
  "menu-framework": () => import("./demo/menuFrameworkDemo").then((module) => module.menuFrameworkDemoGame),
  "game-menu": () => import("./demo/gameMenuDemo").then((module) => module.gameMenuDemoGame),
  demo: () => import("./demo/demoGame").then((module) => module.demoGame),
  "physics-probe": () => import("./demo/physicsProbeDemo").then((module) => module.physicsProbeGame),
  "guard-probe": () => import("./demo/guardProbeDemo").then((module) => module.guardProbeGame),
  handling: () => import("./demo/handlingDemo").then((module) => module.handlingDemoGame),
  "handling-bike": () => import("./demo/handlingDemo").then((module) => module.handlingBikeDemoGame),
  couch: () => import("./demo/couchDemo").then((module) => module.couchDemoGame),
  "walk-floaty": () => import("./demo/walkFeelDemo").then((module) => module.walkFloatyDemoGame),
  "walk-weighty": () => import("./demo/walkFeelDemo").then((module) => module.walkWeightyDemoGame),
  flight: () => import("./demo/flightDemo").then((module) => module.flightDemoGame),
  "flight-heli": () => import("./demo/flightDemo").then((module) => module.flightHelicopterDemoGame),
  "flight-rocket": () => import("./demo/flightDemo").then((module) => module.flightRocketDemoGame),
  "skinned-crowd": () => import("./demo/crowdDemo").then((module) => module.crowdDemoGame),
  "skinned-crowd-mixers": () => import("./demo/crowdDemo").then((module) => module.crowdMixerDemoGame),
  "pointer-commander": () =>
    import("./demo/pointerDemo").then((module) => module.pointerDemoGame),
  "environment-showcase": () =>
    import("./demo/environmentShowcase").then((module) => module.environmentShowcaseGame),
  "survival-demo": () =>
    import("./demo/survivalDemo").then((module) => module.survivalDemoGame),
  "builder-sandbox": () =>
    import("./demo/builderDemo").then((module) => module.builderDemoGame),
  "hud-showcase": () =>
    import("./demo/hudDemo").then((module) => module.hudShowcaseGame),
  "bookcase-stage": () =>
    import("./demo/bookcaseStageDemo").then((module) => module.bookcaseStageGame),
  "extraction-map": () => import("./demo/mapDemo").then((module) => module.mapDemoGame),
  "codex": () => import("./demo/codexDemo").then((module) => module.codexDemoGame),
  "notification-center": () => import("./demo/notificationDemo").then((module) => module.notificationDemoGame),
  "ui-feedback": () => import("./demo/uiFeedbackDemo").then((module) => module.uiFeedbackDemoGame),
  "feel-audio": () => import("./demo/feelAudioDemo").then((module) => module.feelAudioDemoGame),
  "ambience": () => import("./demo/ambienceDemo").then((module) => module.ambienceDemoGame),
  "floating-text": () => import("./demo/floatingTextDemo").then((module) => module.floatingTextDemoGame),
  "coach-marks": () => import("./demo/coachMarksDemo").then((module) => module.coachMarksDemoGame),
  "objective-banner": () => import("./demo/objectiveBannerDemo").then((module) => module.objectiveBannerDemoGame),
  "key-rebinding": () => import("./demo/keyRebindingDemo").then((module) => module.keyRebindingDemoGame),
  "shop-grid": () => import("./demo/shopGridDemo").then((module) => module.shopGridDemoGame),
  "save-slots": () => import("./demo/saveSlotsDemo").then((module) => module.saveSlotsDemoGame),
  "kill-feed": () => import("./demo/killFeedDemo").then((module) => module.killFeedDemoGame),
  "interaction-prompt": () => import("./demo/interactionPromptDemo").then((module) => module.interactionPromptDemoGame),
  "camera-shake": () => import("./demo/cameraShakeDemo").then((module) => module.cameraShakeDemoGame),
  "weapon-handling": () => import("./demo/weaponDemo").then((module) => module.weaponDemoGame),
  "weapon-handling-shoulder": () => import("./demo/weaponDemo").then((module) => module.weaponShoulderDemoGame),
  "wave-director": () => import("./demo/waveDirectorDemo").then((module) => module.waveDirectorDemoGame),
  "combo-meter": () => import("./demo/comboMeterDemo").then((module) => module.comboMeterDemoGame),
  "waypoint-markers": () => import("./demo/waypointMarkersDemo").then((module) => module.waypointMarkersDemoGame),
  "scoreboard": () => import("./demo/scoreboardDemo").then((module) => module.scoreboardDemoGame),
  "talent-tree": () => import("./demo/talentTreeDemo").then((module) => module.talentTreeDemoGame),
  "countdown-timer": () => import("./demo/countdownTimerDemo").then((module) => module.countdownTimerDemoGame),
  "dialogue": () => import("./demo/dialogueDemo").then((module) => module.dialogueDemoGame),
  "damage-direction": () => import("./demo/damageDirectionDemo").then((module) => module.damageDirectionDemoGame),
  "day-night": () => import("./demo/dayNightDemo").then((module) => module.dayNightDemoGame),
  "color-pipeline": () => import("./demo/colorPipelineDemo").then((module) => module.colorPipelineDemoGame),
  "status-effects": () => import("./demo/statusEffectDemo").then((module) => module.statusEffectDemoGame),
  "cutscene": () => import("./demo/cutsceneDemo").then((module) => module.cutsceneDemoGame),
  "pause-menu": () => import("./demo/pauseMenuDemo").then((module) => module.pauseMenuDemoGame),
  "screen-effects": () => import("./demo/screenEffectsDemo").then((module) => module.screenEffectsDemoGame),
  "fast-travel": () => import("./demo/fastTravelDemo").then((module) => module.fastTravelDemoGame),
  "particle-vfx": () => import("./demo/particleDemo").then((module) => module.particleDemoGame),
  "photo-mode": () => import("./demo/photoModeDemo").then((module) => module.photoModeDemoGame),
  "radial-menu": () => import("./demo/radialDemo").then((module) => module.radialDemoGame),
  "accessibility": () => import("./demo/accessibilityDemo").then((module) => module.accessibilityDemoGame),
  "quest-tracker": () => import("./demo/questDemo").then((module) => module.questDemoGame),
  "localization": () => import("./demo/localizationDemo").then((module) => module.localizationDemoGame),
  "world-pings": () => import("./demo/worldPingDemo").then((module) => module.worldPingDemoGame),
  "sensor-showcase": () =>
    import("./demo/sensorShowcase").then((module) => module.sensorShowcaseGame),
  "social-hub": () =>
    import("./demo/socialHubDemo").then((module) => module.socialHubGame),
  ...gameEntries,
});

export const uiScenarioRegistry: Partial<Record<string, () => Promise<UiPreviewScenario | undefined>>> =
  Object.fromEntries(
    gameLoaders.map(([id, loader]) => [id, () => loader().then((module) => module.uiScenario)]),
  );

export type PreviewComponent = ComponentType<{ className?: string }>;

const previewModules = (hasViteGlob ? import.meta.glob<{
  default: PreviewComponent;
  states?: Record<string, PreviewComponent>;
}>("../../../games/*/src/preview.tsx") : {});

export const previewLoaders = {
  ...Object.fromEntries(
    Object.entries(previewModules).map(([path, loader]) => [path.split("/").at(-3)!, loader] as const),
  ),
  ...(servedGame === null
    ? {}
    : { [servedGame.id]: () => servedModule<{ default: PreviewComponent; states?: Record<string, PreviewComponent> }>("src/preview.tsx") }),
};

