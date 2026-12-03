import { defineGame } from "@jgengine/core/shell/defineGame.draw";
import { createElement } from "@jgengine/core/ui/jsx";
import { hdriEnvironment } from "@jgengine/assets/catalogs/hdriLibrary";
import { lutGrade } from "@jgengine/assets/catalogs/lutGrades";
import { SceneCaptureBinding } from "@jgengine/core/scene/sceneCapture.draw";
import { editorLayers } from "./editorLayers";

import { DRIFT_SOUNDS } from "./game/audio";
import { assets } from "./game/assets";
import { content } from "./game/content";
import { DEFAULT_DRIVE_CODES } from "@jgengine/core/input/actionBindings";
import { splitSegments } from "@jgengine/core/game/race";
import { entityModels, flockModels, objectModels } from "./game/models";
import { GameUI } from "./game/ui/GameUI";
import { lifecycle, onInit, onNewPlayer, onTick } from "./loop";
import { physics, world } from "./world";
import { RUN_PHASES, runSessionStore } from "./game/run/session";
import { PLAYER_RACER_ID } from "./game/race/standings";
import { TRACKS } from "./game/tracks/catalog";

export const game = defineGame({
  name: "Drift Foundry",
  world,
  scene: {
    editorLayers,
    // Hands the live corridor frame to the card Continue opens.
    WorldOverlay: () => createElement(SceneCaptureBinding, {}),
    entityModels,
    objectModels,
    // The corridor's far stretch draws as one merged proxy per cell.
    visibility: { hlod: { distance: 300, hysteresis: 30, cluster: 1 } },
  },
  // The authored gull habitats circle the dumps; the species name is the document's, the model is the game's.
  sceneFlockModels: flockModels,
  physics,
  // The kart, rivals, compactor and run clock all integrate `dt` per tick; a fixed 60 Hz step keeps a
  // corridor run the same distance at 30 and 144 fps.
  simulation: { hz: 60 },
  input: {
    ...DEFAULT_DRIVE_CODES,
    handbrake: ["KeyX"],
    jumpHop: ["Space"],
    plowBrace: ["ShiftLeft", "ShiftRight"],
    salvageSwap: { hold: ["KeyE"] },
    restart: ["KeyR"],
    startRun: ["Enter"],
    pauseRun: ["KeyP"],
  },
  assets,
  content,
  loop: { onInit, onNewPlayer, onTick },
  lifecycle,
  // The pit wall is drawn natively by Rune: plates, the pit sheet, the dash and the notices are the game's own.
  GameUI,
  hudTheme: false,
  // Auto quality holds 60 fps; the reporter and telemetry sink stay unset until the host wires them.
  health: { autoQuality: { targetFrameMs: 1000 / 60 } },
  chrome: {
    settings: {
      variant: "sheet",
      hideBindings: ["restart", "startRun"],
      actions: [
        {
          id: "restart",
          label: "Restart run",
          kind: "danger",
          description: "Wreck the corridor run again from the start.",
          run: (ctx) => ctx.game.commands.run("restart", {}),
        },
      ],
    },
  },
  controls: {
    // This run uses its own held throttle/jump pad alongside the branded HUD.
    touch: false,
  },
  capture: {
    // The compactor catches a parked kart within seconds, and the capture keeps the sim running while
    // models stream, so a live shot hands the wheel to the course autopilot; otherwise it films the
    // result card of a run nobody drove.
    play: ["startRun", { name: "run.autopilot", input: {} }],
    // `mid-run` is the corridor driven quickly: 14 s of throttle with the pickups, gates, crusher
    // and rivals all live, then the autopilot keeps it driving. `result` keeps driving to the finish
    // the gauntlet actually gives (an escape in 42 s from the stock build), so the result card
    // carries a real line, not a number.
    states: {
      title: [],
      "mid-run": ["startRun", { name: "run.stage", input: { mode: "midrun" } }, { name: "run.autopilot", input: {} }],
      result: ["startRun", { name: "run.stage", input: { mode: "result" } }],
      // The plow drop dodged and the first plow wall in the kart's face: the sign says where the blade lies.
      walled: ["startRun", { name: "run.stage", input: { mode: "walled" } }],
    },
    views: {
      corridor: {
        description: "Raised three-quarter down the canyon at the canyons/flats seam — zone palettes, wall silhouettes, haul road.",
        look: "0,150",
        lookFrom: "74,34,0.55",
        run: ["startRun"],
      },
      gantry: {
        description: "The gantry run's crane legs and container stacks, framed from the corridor floor.",
        look: "0,360",
        lookFrom: "52,14,0.35",
        run: ["startRun"],
      },
    },
    // `car` is 0 before the car spawns, when the position reads as the origin.
    probe: (ctx) => {
      const car = ctx.scene.entity.get(ctx.player.userId);
      // What the dash shows a driver: the run's phase, its clock and metres down the track, which
      // track, and the kart's heading, speed and whether it is in the air.
      const snap = runSessionStore.peek(ctx)?.snapshot();
      const splits = snap?.race.splits ?? [];
      const run = {
        phase: snap === undefined ? -1 : RUN_PHASES.indexOf(snap.phase),
        track: snap === undefined ? -1 : TRACKS.findIndex((track) => track.id === snap.track.id),
        run: snap?.run ?? 0,
        runTime: snap?.runTime ?? 0,
        heading: snap?.pose.heading ?? 0,
        speedKmh: snap?.pose.speedKmh ?? 0,
        airborne: snap?.pose.airborne === true ? 1 : 0,
        salvage: snap?.salvageAtRisk ?? 0,
        parts: snap === undefined ? 0 : Object.values(snap.installed).filter((part) => part !== null).length,
        plow: snap?.installed.front?.id === "plow_blade" ? 1 : 0,
        collected: snap?.collectedIds.size ?? 0,
        checkpointTime: snap?.parkedRun?.runTime ?? 0,
        checkpointZ: snap?.parkedRun?.position[2] ?? 0,
        clearedGates: snap?.clearedGateIds.size ?? 0,
        lapTime: snap?.race.lapTime ?? 0,
        lapsCompleted: snap?.race.lapsCompleted ?? 0,
        lastLap: snap?.race.lastLap ?? 0,
        splitCount: splits.length,
        firstSplit: splits[0] ?? 0,
        rivalLead: Math.max(0, ...(snap?.rivals.map((rival) => rival.run) ?? [])),
        rivalsFinished: snap?.race.standings.filter((st) => st.id !== PLAYER_RACER_ID && st.finished).length ?? 0,
        finishPlace: snap?.outcome?.place ?? 0,
        shortestSegment: splits.length === 0 ? 0 : Math.min(...splitSegments(splits)),
        finishSplit: splits.at(-1) ?? 0,
        escapes: snap?.records.escapes ?? 0,
        banked: snap?.outcome?.banked ?? 0,
        credits: snap?.career.credits ?? 0,
      };
      if (car === null) return { car: 0, x: 0, y: 0, z: 0, ...run };
      return { car: 1, x: car.position[0], y: car.position[1], z: car.position[2], ...run };
    },
  },
  audio: { sounds: DRIFT_SOUNDS },
  rendering: {
    shadows: true,
    look: "cinematic",
    // Late golden hour behind the compactor: the sun sits low in the west, warm key, dusty horizon.
    mood: {
      preset: "golden",
      sun: { azimuth: 250, elevation: 14, color: "#ffb066" },
      horizonColor: "#ff9d3d",
      fog: { near: 60, far: 320 },
    },
    environmentSource: hdriEnvironment("industrial-sunset", { intensity: 0.9 }),
    lighting: {
      // Warm, not cool: shadows go brown, not blue, so shade stays a value step inside one hue family.
      ambient: { color: "#7a6455", intensity: 0.28 },
      hemisphere: { skyColor: "#a08a72", groundColor: "#6b4526", intensity: 0.68 },
      directional: [
        {
          color: "#ffb066",
          intensity: 2.6,
          // Azimuth 250, elevation 14 at 150 m: the mood's sun, kept here so the cascades below tune its shadow.
          position: [-137, 36, 50],
          castShadow: true,
          // A track runs up to 790 m, so a single ortho frustum drops contact shadows a few seconds in.
          cascades: 3,
          shadowMapSize: 1024,
          shadowCameraSize: 64,
          shadowMaxFar: 220,
          shadowNormalBias: 0.035,
        },
        { color: "#9a8478", intensity: 0.3, position: [82, 38, 96] },
      ],
    },
    postProcessing: {
      toneMapping: "aces",
      // Threshold under the hazard trim's luminance so compactor teeth, tail lights, and lamp heads
      // are what blooms — the accents the player has to read at speed.
      bloom: { strength: 0.34, radius: 0.6, threshold: 0.78 },
      // The warm bleach-bypass grade stands in for the hand lift/gain: the numeric stage is neutral and the cube does the colour.
      grade: {
        lut: lutGrade("bleach-bypass-warm"),
        lift: [0, 0, 0],
        gain: [1, 1, 1],
        gamma: 1,
        saturation: 1,
        vignette: 0.18,
        grain: 0.024,
        chromaticAberration: 0.0016,
      },
    },
  },
  camera: {
    rig: "chase",
    rigs: {
      chase: {
        distance: 7.6,
        height: 2.7,
        lookHeight: 1.25,
        springDamping: 6.5,
        fov: { base: 64, max: 94, speedForMax: 22 },
        shakePerSpeed: 0.022,
        lead: { time: 0.32, max: 5 },
        bank: { perYawRate: 0.32, max: 0.3, damping: 7 },
      },
    },
    lens: { frustum: { far: 900 } },
  },
});
