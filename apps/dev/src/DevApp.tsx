/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useState } from "@jgengine/core/ui/jsx";

import { parseEffectsPreview, PREVIEW_EFFECTS, withEffectsPreview } from "./effectsPreview";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { GamePlayerShell } from "@jgengine/core/shell/GamePlayerShell.draw";
import { GameUiPreview, type UiPreviewScenario } from "@jgengine/core/shell/GameUiPreview.draw";
import { resolveConvexMultiplayer } from "@jgengine/convex/resolveConvexMultiplayer";
import {
  resolvePeerShellMultiplayer,
  resolveShellMultiplayer,
  type ShellMultiplayer,
} from "@jgengine/core/multiplayer/multiplayer.draw";
import type { PlayableGame } from "@jgengine/core/shell/registry.draw";
import { LOOK_PRESETS, type LookPreset } from "@jgengine/core/render/lookPreset";
import { BootLoading } from "@jgengine/core/boot/bootScreen.view";

import {
  CONVEX_URL,
  LOOK,
  LOOK_FROM,
  MODE,
  P2P_ROLE,
  RUN,
  VIEW,
  SPAWN,
  STAGE,
  STATE_PARAM,
  STYLE,
  EFFECTS,
  WS_URL,
  applyCaptureView,
  resolvedRun,
  resolvedSettleMs,
  resolvedState,
} from "./appEnv";
import { describeViews, resolveCaptureView } from "./captureView";
import { describeDeclaredSettings } from "./settingsDeclaration";
import { ErrorPanel, LoadingPanel, formatLoadError } from "./appShared";
import {
  armCaptureReady,
  captureArmed,
  createCaptureContextReady,
  resolveCaptureRun,
  setCaptureStatus,
} from "./captureReady";
import { EditorModeApp } from "./EditorModeApp";
import { installGameAssets } from "./gameAssets";
import { loadAfterAssets } from "./loadAfterAssets";
import { useEditorSummon, useRuntimeError } from "./hooks";
import {
  discoverGameTunables,
  type GameEntry,
  gameEntryRegistry,
  gameRegistry,
  loadGameStyle,
  loadLookMarkers,
  uiScenarioRegistry,
  withCameraPreset,
} from "./registries";

export function DevApp({ gameId }: { gameId: string }) {
  const [playable, setPlayable] = useState<PlayableGame | null>(null);
  const [GameEntry, setGameEntry] = useState<GameEntry | undefined>(undefined);
  const [multiplayer, setMultiplayer] = useState<ShellMultiplayer | null>(null);
  const [scenario, setScenario] = useState<UiPreviewScenario | undefined>(undefined);
  const [scenarioPending, setScenarioPending] = useState(STAGE && MODE !== "ui" && MODE !== "editor");
  const [loadError, setLoadError] = useState<string | null>(null);
  const { editorOpen, exitEditor } = useEditorSummon(MODE);
  const runtimeError = useRuntimeError();
  useEffect(() => {
    if (MODE === "play" && playable === null && captureArmed()) {
      setCaptureStatus("preparing");
      return;
    }
    const start = playable === null ? null : resolveCaptureRun({
      capture: playable.capture,
      stateParam: resolvedState(),
      run: resolvedRun(),
      mode: MODE,
      gameId,
    });
    return armCaptureReady(MODE, resolvedSettleMs() ?? playable?.capture?.settleMs, {
      expectRun: MODE === "play" && start !== null && start.error === null && start.captureRun.length > 0,
      explicitStart: start !== null && start.source !== null && start.captureRun.length > 0,
    });
  }, [playable]);
  useEffect(() => {
    if (!captureArmed()) return;
    if (loadError !== null) setCaptureStatus("error", loadError);
    else if (runtimeError !== null) setCaptureStatus("error", runtimeError);
  }, [loadError, runtimeError]);
  useEffect(() => {
    const load = gameRegistry[gameId];
    if (load === undefined) {
      setLoadError(`Unknown game "${gameId}" — known ids: ${Object.keys(gameRegistry).sort().join(", ")}`);
      return;
    }
    void loadAfterAssets(() => installGameAssets(gameId), load)
      .then(async (loaded) => {
        const entry = await gameEntryRegistry[gameId]?.();
        setGameEntry(() => entry);
        await loadGameStyle(gameId);
        await discoverGameTunables(gameId, loaded.game.name);
        if (MODE === "poster" || MODE === "editor") {
          setMultiplayer(null);
        } else if (P2P_ROLE === "host" || P2P_ROLE === "join") {
          void resolvePeerShellMultiplayer({ gameId, role: P2P_ROLE }).then(setMultiplayer);
        } else {
          setMultiplayer(
            resolveConvexMultiplayer({
              game: loaded.game,
              gameId,
              url: CONVEX_URL,
              force: CONVEX_URL !== undefined,
            }) ??
              resolveShellMultiplayer({
                game: loaded.game,
                gameId,
                userId: gameId === "hosted-authority" ? new URLSearchParams(window.location.search).get("actor") ?? undefined : undefined,
                url: WS_URL,
                force: WS_URL !== undefined,
              }),
          );
        }
        // Publish the declared shots before anything can fail, so `--list-views` works on a game
        // whose `?shot=` is wrong — discovery must survive the error it exists to resolve.
        document.documentElement.dataset["jgViews"] = JSON.stringify(describeViews(loaded.capture?.views));
        // The game's own settings rows, so a harness can name and check an id it did not declare.
        document.documentElement.dataset["jgSettings"] = JSON.stringify(describeDeclaredSettings(loaded.chrome?.settings));

        const view = resolveCaptureView({
          views: loaded.capture?.views,
          viewName: VIEW,
          explicit: {
            ...(LOOK === null ? {} : { look: LOOK }),
            ...(LOOK_FROM === null ? {} : { lookFrom: LOOK_FROM }),
            ...(SPAWN === null ? {} : { spawn: SPAWN }),
            ...(STATE_PARAM === null ? {} : { state: STATE_PARAM }),
            ...(RUN.length === 0 ? {} : { run: RUN }),
          },
        });
        if (view.kind === "error") {
          setCaptureStatus("error", view.message);
          setLoadError(view.message);
          return;
        }
        if (view.kind === "view") {
          applyCaptureView(view.overrides);
          document.documentElement.dataset["jgView"] = view.name;
        }
        if (STYLE !== null && !LOOK_PRESETS.includes(STYLE as LookPreset)) {
          const message = `Unknown ?style="${STYLE}" — known looks: ${LOOK_PRESETS.join(", ")}`;
          setCaptureStatus("error", message);
          setLoadError(message);
          return;
        }
        const styled = STYLE === null ? loaded : { ...loaded, look: STYLE as LookPreset, postProcessing: undefined };
        const effects = parseEffectsPreview(EFFECTS);
        if (effects.unknown.length > 0) {
          const message = `Unknown ?effects= entries "${effects.unknown.join(", ")}" — known: ${PREVIEW_EFFECTS.join(", ")}`;
          setCaptureStatus("error", message);
          setLoadError(message);
          return;
        }
        setPlayable(withCameraPreset(withEffectsPreview(styled, effects.toggles), await loadLookMarkers(gameId)));
      })
      .catch((error: unknown) => {
        const message = formatLoadError(error);
        console.error(`[jgengine/play] failed to load ${gameId}`, error);
        setLoadError(message);
      });
    const loadScenario = uiScenarioRegistry[gameId];
    if ((MODE === "ui" || STAGE) && loadScenario !== undefined) {
      void loadScenario()
        .then((resolved) => {
          setScenario(() => resolved);
          setScenarioPending(false);
        })
        .catch((error: unknown) => {
          console.error(`[jgengine/play] failed to load ui scenario ${gameId}`, error);
          setScenarioPending(false);
        });
    } else {
      setScenarioPending(false);
    }
  }, [gameId]);
  if (loadError !== null) {
    return <ErrorPanel title={`Failed to load ${gameId}`} detail={loadError} />;
  }
  if (runtimeError !== null) {
    return <ErrorPanel title={`Runtime error in ${gameId}`} detail={runtimeError} />;
  }
  if (playable === null) return <div className="relative h-full w-full"><BootLoading reason="game code" /></div>;
  if (MODE === "ui") return <GameUiPreview playable={playable} scenario={scenario} />;
  if (MODE === "poster") return <GamePlayerShell playable={playable} poster />;
  if (editorOpen) return <EditorModeApp gameId={gameId} playable={playable} onExitEditor={exitEditor} />;
  if (scenarioPending) return <LoadingPanel label="Staging scenario…" />;
  const stageScenario =
    STAGE && scenario !== undefined ? (ctx: GameContext) => scenario(ctx, playable) : undefined;
  const { captureRun, error: captureRunError, source: captureRunSource } = resolveCaptureRun({
    capture: playable.capture,
    stateParam: resolvedState(),
    run: resolvedRun(),
    mode: MODE,
    gameId,
  });
  if (captureRunError !== null && captureArmed()) setCaptureStatus("error", captureRunError);
  const onContextReady = createCaptureContextReady({
    captureRun,
    stageScenario,
    gameId,
    strict: captureRunSource === "state" || captureRunSource === "run",
  });
  if (GameEntry !== undefined && multiplayer === null) return <GameEntry playable={playable} onContextReady={onContextReady} />;
  return <GamePlayerShell playable={playable} multiplayer={multiplayer} onContextReady={onContextReady} />;
}
