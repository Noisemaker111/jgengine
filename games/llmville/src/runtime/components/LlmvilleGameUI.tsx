/** @jsxImportSource @jgengine/core/ui/jsx */
import { navigate } from "../../screens/screenRouter";
import { useEffect, useMemo } from "@jgengine/core/ui/jsx";

import { suspendPlayControls } from "@jgengine/core/game/controlGate";
import type { RuneProjection } from "@jgengine/core/ui/rune/primitives.view";
import { useDisplayProfile } from "@jgengine/core/ui/display.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";
import { useBuildSession } from "../../build/buildSession";
import { BankruptOverlay } from "../../economy/components/BankruptOverlay";
import { BillWarning } from "../../economy/components/BillWarning";
import { buildRackSlotGpuWorkloadMap } from "../../infrastructure/computeUnits";
import { useRackHardwareSession } from "../../infrastructure/rackHardwareSession";
import { RouteLoadingScreen } from "../../components/RouteLoadingScreen";
import { LlmRoot } from "../../ui/kit";
import { GameOverlay } from "./GameOverlay";
import { GameConnectionErrorScreen } from "./GameConnectionErrorScreen";
import { engineActions } from "../gameEngine";
import { useGameEngineInput } from "../input";
import { useInteractionPromptSync } from "../interactionPrompts";
import { useLlmvilleSession } from "../llmvilleSession";
import { spawnLocalPlayer, useLocalPlayerWalkSpeed } from "../localPlayerEntity";
import { readPlayerPosition, usePlayerPosition } from "../playerPosition";
import { useRackConfigureCommand } from "../promptCommands";
import { useSceneObjectSync } from "../sceneObjects";
import { useWorldState } from "../worldState";
import { isReadyWorldViewModel } from "../worldViewModel";
import { useAppSettings } from "../../settings/settings";
import { isTabletUiBlockingGameplay, TABLET_APP_ID } from "../../tablet/tablet";
import { useTutorialState } from "../../tutorial/tutorialRuntime";
import { localGameState } from "../../user/localGameState";

/** The shell's `GameUI`: LLMville's world state, its HUD and tablet, and the scene props the canvas draws. */
export function LlmvilleGameUI() {
  const ctx = useGameContext();
  const session = useLlmvilleSession();
  const { tabletNav, containerRef, gameId } = session;
  const isTouch = useDisplayProfile().coarsePointer;
  const { keybinds } = useAppSettings();
  const world = useWorldState({
    user: session.user,
    gameId,
    touchControlsEnabled: isTouch,
    onExitToMenu: () => {
      void navigate({ to: "/" });
    },
  });
  const isStorageOpenOnTablet = tabletNav.tabletOpen && tabletNav.activeTabletApp === "storage";
  const build = useBuildSession({ world, isStorageOpenOnTablet, onToggleTablet: tabletNav.toggleTablet });
  const rackHardware = useRackHardwareSession({ canEditGame: world.canEditGame, gameId: world.game?._id ?? null });
  const tutorial = useTutorialState({ world, isTouch });
  const playerPosition = usePlayerPosition(world.engine);
  const menuOpen =
    isTabletUiBlockingGameplay(tabletNav.tabletOpen, world.isPointerLocked, isTouch)
    || tabletNav.rackMenuOverlayRackId !== null;

  const enteredWorld = world.isWorldReady;
  useEffect(() => {
    if (!enteredWorld) return;
    spawnLocalPlayer(ctx, readPlayerPosition(world.engine), localGameState().readCameraLook(0, gameId));
    return () => {
      ctx.scene.entity.despawn(ctx.player.userId);
    };
  }, [ctx, enteredWorld, gameId, world.engine]);
  useLocalPlayerWalkSpeed(world.playerProfile?.walkSpeedLevel ?? 1);
  useSceneObjectSync(world.worldRacks, world.worldPlacedBuildItems);
  useInteractionPromptSync(world.engine);
  useRackConfigureCommand(tabletNav.openMenu);
  useGameEngineInput({
    engine: world.engine,
    buildItemCount: build.buildItemCount,
    onBuildPrimaryAction: build.onBuildPrimaryAction,
    onBuildTrashAction: build.onBuildTrashAction,
    onConfirmPlacement: build.onConfirmPlacement,
    isMenuOpen: menuOpen,
    isStorageOpenOnTablet,
    keybinds,
    onToggleTablet: tabletNav.toggleTablet,
  });

  useEffect(() => {
    world.engine.dispatch(engineActions.setPlaying(!menuOpen, Date.now()));
    return menuOpen ? suspendPlayControls(ctx) : undefined;
  }, [ctx, menuOpen, world.engine]);

  useEffect(() => {
    const onPointerLockChange = () => {
      world.engine.dispatch(engineActions.setPointerLock(document.pointerLockElement !== null));
    };
    document.addEventListener("pointerlockchange", onPointerLockChange);
    return () => document.removeEventListener("pointerlockchange", onPointerLockChange);
  }, [world.engine]);

  useEffect(() => {
    const { rackMenuOverlayRackId, closeMenu } = tabletNav;
    if (rackMenuOverlayRackId === null) return;
    if (world.racks.some((rack) => rack.id === rackMenuOverlayRackId)) return;
    closeMenu();
  }, [tabletNav, world.racks]);

  useEffect(() => {
    if (build.buildPlacementModeActive) tabletNav.closeMenu();
  }, [build.buildPlacementModeActive, tabletNav]);

  useEffect(() => {
    if (!world.isPointerLocked) return;
    containerRef.current?.querySelector<HTMLCanvasElement>("canvas")?.focus({ preventScroll: true });
  }, [containerRef, world.isPointerLocked]);

  const rackSlotWorkloadMap = useMemo(
    () =>
      buildRackSlotGpuWorkloadMap({
        racks: world.racks,
        computeAssignments: world.computeAssignments,
        isTraining: world.isTraining,
      }),
    [world.computeAssignments, world.racks, world.isTraining],
  );

  // The HUD's world prompts project through the camera the scene shares back on the session feed.
  const project = useMemo<RuneProjection>(() => (target) => {
    const reader = session.scene.projection.current;
    if (reader === null || target.position === undefined) return { x: 0, y: 0, visible: false };
    const [dx, dy, dz] = target.offset ?? [0, 0, 0];
    const point = reader([target.position[0] + dx, target.position[1] + dy, target.position[2] + dz]);
    return point === null || point.behind ? { x: 0, y: 0, visible: false } : { x: point.x, y: point.y, visible: true };
  }, [session.scene]);

  const ready = isReadyWorldViewModel(world);
  const sceneProps = useMemo(
    () =>
      ready
        ? {
          gameId: world.routeGameId,
          engine: world.engine,
          racks: world.racks,
          rackSlotWorkloadMap,
          placedBuildItems: world.placedBuildItems,
          worldRacks: world.worldRacks,
          worldPlacedBuildItems: world.worldPlacedBuildItems,
          claims: world.claims ?? [],
          placementCellPolicy: world.placementCellPolicy,
          playerId: world.playerId,
          playerPosition,
          buildPlacementModeActive: build.buildPlacementModeActive,
          placementDraftItemId: build.placementDraftItemId,
          placementDraftDirection: build.placementDraftDirection,
          placementPreview: build.placementPreview,
          interactionHint: world.interactionHint,
          interactionTarget: world.interactionTarget,
          interactionPrompt: world.interactionPrompt,
          tutorialRack: world.racks[0] ?? null,
          showTutorialRackArrow:
            tutorial.tutorialStarted
            && !tutorial.tutorialCompleted
            && tutorial.tutorialStage === "install_gpus"
            && (world.isPointerLocked || isTouch),
          powerDrawKw: world.siteHealth.powerDrawKw,
          powerCapacityKw: world.siteHealth.powerCapacityKw,
          onPlacementPreviewChange: build.onPlacementPreviewChange,
        }
        : null,
    [ready, world, rackSlotWorkloadMap, playerPosition, build, tutorial, isTouch],
  );
  useEffect(() => session.scene.publish(sceneProps), [session.scene, sceneProps]);
  useEffect(() => () => session.scene.publish(null), [session.scene]);

  if (world.connectionError !== null) {
    return <LlmRoot context={ctx}><GameConnectionErrorScreen message={world.connectionError} kind="connection" /></LlmRoot>;
  }
  if (!isReadyWorldViewModel(world)) {
    return <LlmRoot context={ctx}><RouteLoadingScreen label="Loading world" detail={world.worldBootLabel} progress={world.worldBootProgress} /></LlmRoot>;
  }
  return (
    <>
      <GameOverlay world={world} build={build} rackHardware={rackHardware} tutorial={tutorial} isTouch={isTouch} project={project}
        billWarning={world.canEditGame ? <BillWarning gameId={world.routeGameId} onOpen={() => tabletNav.openTabletApp(TABLET_APP_ID.bills)} /> : null}
        bankrupt={<BankruptOverlay />} />
    </>
  );
}
