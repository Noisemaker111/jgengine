import { hdriEnvironment } from "@jgengine/assets/catalogs/hdriLibrary";
import { lutGrade } from "@jgengine/assets/catalogs/lutGrades";
import { gamePhase } from "@jgengine/core/game/gamePhase";
import { defineGame } from "@jgengine/core/shell/defineGame.draw";
import { editorLayers } from "./editorLayers";
import { assets } from "./game/assets";
import { audio } from "./game/audio/catalog";
import { content } from "./game/content";
import { inventories } from "./game/inventories";
import { DEFAULT_WALK_CODES, hotbarSlotBindings } from "@jgengine/core/input/actionBindings";
import { prompts } from "./game/prompts";
import { entityModels, flockModels, objectModels } from "./game/world/models";
import { GameUI } from "./game/ui/GameUI";
import { SceneCaptureBinding } from "@jgengine/core/scene/sceneCapture.draw";
import { createElement } from "@jgengine/core/ui/jsx";
import { loop } from "./loop";
import { HARBOR_WORLD_SAVE } from "./game/saveCompatibility";
import { residentBoardStore } from "./game/world/residents";
import { physics, world } from "./world";
import { drivingStore, RIVAL_RACER_ID, raceStore } from "./game/streetPlay";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { wantedStore } from "./game/streetPlay";
import { convoySnapshot } from "./game/runState";
import { vehicleById } from "./game/entities/vehicles/catalog";
import { sessionStore } from "./game/session";
import { HARBOR_DECALS } from "./game/combat/impactLook";
import { courierPrompts, courierStore, THIEF } from "./game/jobs/courier";
import { continueStore } from "./game/commands";

/** The HUD's wanted mirror, read without creating the pursuit slice. */
function wantedSnapshotOf(ctx: GameContext): { heat: number; stars: number } | null {
  const value = wantedStore.peek(ctx) as { heat?: unknown; stars?: unknown } | null | undefined;
  if (value == null || typeof value.heat !== "number" || typeof value.stars !== "number") return null;
  return { heat: value.heat, stars: value.stars };
}

export const game = defineGame({
  name: "Harbor Heat",
  features: { trade: true, dialogue: true },
  assets,
  audio,
  world,
  scene: {
    editorLayers,
    WorldOverlay: () => createElement(SceneCaptureBinding),
    entityModels,
    objectModels,
    // Blocks past 350 m read as massing: their props draw as one merged proxy per cell. Closer in,
    // props step down to the levels `games:provision build` wrote once they span a fifth and then
    // a fourteenth of the screen, and the shade trees turn to baked impostors past 120 m.
    visibility: {
      hlod: { distance: 350, hysteresis: 40, cluster: 1.5 },
      meshLods: { screenSizes: [0.2, 0.07], hysteresis: 0.1, impostorDistance: 120 },
    },
    worldHealthBars: { roles: ["enemy", "hostile"] },
    // Direct-fire weapons want the muzzle→impact tracer; ballistic/exploding shots skip it
  // automatically so a lobbed round never draws a straight fake beam. Shots mark the street through
  // the shared decal pool, and the HUD's hit marker replaces the engine's world-space tick.
    presentationEffects: { tracers: true, hitMarkers: false, impacts: { decals: HARBOR_DECALS } },
    worldItem: {
      pickupRadius: 2.4,
      rarityStyle: {
        common: { color: "#cfd6de" },
        rare: { color: "#4fa5e8", beam: true },
        legendary: { color: "#ffb020", beam: true, label: "LEDGER" },
      },
    },
  },
  sceneFlockModels: flockModels,
  scenePlacement: false,
  scenePathKinds: [],
  physics,
  // One 1/60 step per tick whatever the display runs at, so travel, jump apex, traffic and the
  // wanted/search clocks advance identically on a 30 Hz and a 144 Hz machine.
  simulation: { hz: 60 },
  inventories,
  input: {
    ...DEFAULT_WALK_CODES,
    sprint: ["ShiftLeft"],
    flightThrottleUp: ["ArrowUp"],
    flightThrottleDown: ["ArrowDown"],
    flightYawLeft: ["KeyZ"],
    flightYawRight: ["KeyC"],
    flightAirbrake: ["KeyX"],
    flightVectorToggle: ["KeyV"],
    interact: ["KeyE"],
    fire: { hold: ["mouse0"], repeatMs: 60 },
    throwGrenade: ["KeyG"],
    useMedkit: ["KeyQ"],
    exitVehicle: ["KeyF"],
    phone: ["KeyT"],
    taxiDuty: ["KeyY"],
    radio: ["KeyR"],
    ...hotbarSlotBindings(4, { action: (slot) => `selectSlot${slot}` }),
  },
  server: { mode: "openworld" },
  controls: {
    // Touch controls are context-curated (#1370): each mode shows only the verbs that context uses.
  // On foot the joystick walks (analog) and the cluster is the five gameplay verbs; flight and
  // vehicle actions never appear until a vehicle is boarded (game/driving/driving.ts switches
  // modes via setTouchControlsMode). Slot switching on touch is the tappable hotbar cards.
    touch: {
      buttons: [
        { action: "fire", label: "Fire" },
        { action: "jump", label: "Jump" },
        { action: "interact", label: "Use" },
        { action: "throwGrenade", label: "Grenade", icon: "bomb" },
        { action: "useMedkit", label: "Medkit", icon: "heart" },
        { action: "sprint", label: "Sprint" },
      ],
      modes: {
        // A counter, a conversation or a receipt owns the screen: no stick or verbs over its buttons.
        screen: { movement: false, buttons: [], look: false },
        car: {
          buttons: [
            { action: "jump", label: "Handbrake", shape: "lever" },
            { action: "taxiDuty", label: "Taxi", kind: "utility" },
            { action: "radio", label: "Radio", kind: "utility" },
            { action: "exitVehicle", label: "Exit", kind: "utility" },
          ],
        },
        aircraft: {
          buttons: [
            { action: "flightThrottleUp", label: "Throttle +", shape: "lever" },
            { action: "flightThrottleDown", label: "Throttle −", shape: "lever" },
            { action: "jump", label: "Boost" },
            { action: "flightAirbrake", label: "Airbrake" },
            { action: "flightYawLeft", label: "Yaw L", icon: false },
            { action: "flightYawRight", label: "Yaw R", icon: false },
            { action: "flightVectorToggle", label: "VTOL", kind: "utility" },
            { action: "exitVehicle", label: "Exit", kind: "utility" },
          ],
        },
      },
    },
    prompts,
    pointer: { grabWorldItems: true },
    // turnSpeed rate-limits body facing so the chase camera arcs behind the runner
  // instead of snap-whipping 90° on every strafe tap.
    movement: { collideObjects: true, turnSpeed: 8 },
    orientation: "landscape",
  },
  // Offline whole-world save: autosaves cash, cred, quests, inventory, safehouse, best lap,
  // and the player's position to localStorage; restored behind the title's Continue.
  persist: HARBOR_WORLD_SAVE,
  content,
  loop,
  GameUI,
  hudTheme: false,
  capture: {
    play: ["game.start"],
    // The dispatch poster is the first thing a player sees; a capture state keeps it reproducible.
    // `chase` (dev-only `chase.stage`) puts the player in a car with a witnessed crime, four stars
    // and HHPD cruisers already on the scene - the state a pursuit proof needs, without committing
    // crimes in front of a pedestrian and waiting for the response.
    states: {
      title: [],
      menu: ["game.start", { name: "menu.driver", input: { driver: "Mara Vell" } }, "menu.saveDoc", "menu.title"],
      "menu-bays": ["game.start", { name: "menu.driver", input: { driver: "Mara Vell" } }, "menu.saveDoc", "menu.bays"],
      "menu-new": ["menu.title"],
      chase: ["game.start", { name: "chase.stage", input: { mode: "chase" } }],
      // `taxi` (dev-only `gigs.stage`): in the nearest car, taxi light on, a fare hailing at the closest kerb.
      taxi: ["game.start", { name: "gigs.stage", input: { mode: "taxi" } }],
      // Presentation states: the courier behind the wheel, at the gun counter, the garage, talking
      // to Marco, and holding a paid or missed receipt.
      drive: ["game.start", { name: "drive.stage", input: { vehicle: "car_sport" } }],
      "drive-cop": ["game.start", { name: "drive.stage", input: { vehicle: "car_cop" } }],
      "drive-bus": ["game.start", { name: "drive.stage", input: { vehicle: "car_bus" } }],
      "fly-heli": ["game.start", { name: "drive.stage", input: { vehicle: "air_helicopter" } }],
      // On the Palm Heights Climb's start line with the race just started against the circuit's own rival.
      "race-heights": ["game.start", { name: "drive.stage", input: { vehicle: "car_sport" } }, { name: "race.stage", input: { route: "race-heights" } }],
      noon: ["game.start", { name: "time.stage", input: { at: 360 } }],
      night: ["game.start", { name: "time.stage", input: { at: 700 } }],
      shop: ["game.start", "shop.open"],
      garage: ["game.start", "garage.open"],
      dialogue: ["game.start", { name: "dialogue.open", input: { id: "person:marco" } }],
      result: ["game.start", { name: "result.stage", input: { won: true } }],
      "result-missed": ["game.start", { name: "result.stage", input: { won: false } }],
    },
    views: {
      boulevard: {
        description: "Mainsail Boulevard looking down the palm boulevard — beach and Gulf on the left, deco blocks on the right.",
        look: "@marker:player_spawn",
        lookFrom: "34,9,0.5",
      },
      downtown: {
        description: "Mainsail plaza street level: tower blocks, neon, traffic.",
        look: "@marker:bounty_plaza",
        lookFrom: "46,14,2.4",
      },
      bus: {
        description: "The Islander shuttle parked at the docks, from the kerb.",
        look: "180,150",
        lookFrom: "11,3.2,0.9",
      },
      palms: {
        description: "A palm on the boulevard, close enough to read its trunk and fronds.",
        look: "@marker:player_spawn",
        lookFrom: "16,4,1.9",
      },
      beach: {
        description: "The boardwalk from the water line — dunes, palms, and the city behind them.",
        look: "-198,60",
        lookFrom: "30,8,4.5",
      },
    },
    probe: (ctx) => {
      const vehicleId = drivingStore.read(ctx);
      const entity = ctx.scene.entity.get(vehicleId ?? ctx.player.userId);
      const nearest = residentBoardStore.read(ctx)[0];
      const wanted = wantedSnapshotOf(ctx);
      const race = raceStore.read(ctx);
      const courier = courierStore.read(ctx);
      // The nearest parked car (police cruisers excluded), so a flow can walk up to one and press E.
      let car: { x: number; z: number; distance: number } | null = null;
      if (vehicleId == null && entity !== null) {
        for (const other of ctx.scene.entity.list()) {
          if (vehicleById(other.name) === undefined || other.id.startsWith("cruiser_")) continue;
          const distance = Math.hypot(other.position[0] - entity.position[0], other.position[2] - entity.position[2]);
          if (car === null || distance < car.distance) car = { x: other.position[0], z: other.position[2], distance };
        }
      }
      return {
        driving: vehicleId == null ? 0 : 1,
        carX: car?.x ?? 0,
        carZ: car?.z ?? 0,
        carDistance: car?.distance ?? -1,
        // A circuit race in progress, and one that ended because the player left the car.
        racing: race?.active === true ? 1 : 0,
        raceForfeit: race?.forfeit != null ? 1 : 0,
        rivalOnScene: ctx.scene.entity.get(RIVAL_RACER_ID) === null ? 0 : 1,
        x: entity?.position[0] ?? 0,
        y: entity?.position[1] ?? 0,
        z: entity?.position[2] ?? 0,
        // The nearest resident's mood, so a drive can prove the cast is alive: -1 when nobody is near.
        residentMood: nearest === undefined ? -1 : Math.round(nearest.mood),
        // Heat, its tier and the convoy's wave: a save/reload proof compares these before and after.
        heat: wanted?.heat ?? 0,
        stars: wanted?.stars ?? 0,
        wave: convoySnapshot(ctx)?.wave ?? 0,
        // The run is stopped behind the pause phone: a flow tells "never paused" from "paused then resumed".
        paused: sessionStore.read(ctx).paused ? 1 : 0,
        // The courier job: where its prompt stands (the dispatch booth, or the drop while a parcel
        // is carried; -1 while the job points nowhere), and parcels delivered so far.
        courierX: courierPrompts(ctx)[0]?.position.x ?? 0,
        courierZ: courierPrompts(ctx)[0]?.position.z ?? 0,
        courierDistance: (() => {
          const prompt = courierPrompts(ctx)[0];
          return prompt === undefined || entity === null ? -1 : Math.hypot(prompt.position.x - entity.position[0], prompt.position.z - entity.position[2]);
        })(),
        delivered: courier.delivered,
        atTitle: gamePhase(ctx) === "menu" ? 1 : 0,
        canContinue: continueStore.read(ctx) === true ? 1 : 0,
        courierRunning: courier.phase === "running" ? 1 : 0,
        courierWon: courier.phase === "won" ? 1 : 0,
        courierRoute: courier.route,
        courierRemaining: courier.remaining,
        courierReward: courier.receipt?.reward ?? 0,
        cash: ctx.game.economy.balance(ctx.player.userId, "cash"),
        // The runner who grabs the parcel at the drop, while the chase is on (-1 with none).
        runnerX: ctx.scene.entity.get(THIEF)?.position[0] ?? 0,
        runnerZ: ctx.scene.entity.get(THIEF)?.position[2] ?? 0,
        runnerDistance: (() => {
          const runner = ctx.scene.entity.get(THIEF);
          return runner === null || entity === null ? -1 : Math.hypot(runner.position[0] - entity.position[0], runner.position[2] - entity.position[2]);
        })(),
      };
    },
  },
  rendering: {
    // Golden hour is the hero time and the cycle runs on into a neon night. The mood owns the sun,
    // sky fill and haze; the sunset HDRI lights the surfaces and the neon sunset grade ties them.
    look: "cinematic",
    mood: { preset: "golden", sun: { azimuth: 260, elevation: 12, color: "#ffb27a" }, horizonColor: "#f0b8a0", fog: { near: 150, far: 700 } },
    environmentSource: hdriEnvironment("harbour-sunset", { intensity: 1 }),
    postProcessing: {
      toneMapping: "aces",
      exposure: 0.85,
      bloom: { strength: 0.3, threshold: 0.85 },
      grade: { lut: lutGrade("neon-sunset") },
    },
    shadows: true,
  },
  camera: {
    rig: "chase",
    rigs: {
      // The static chase block is the ON-FOOT baseline: flat FOV (speedForMax 0 pins it at base so
    // sprinting never pumps the lens), no bank roll, no velocity lead, no speed shake — every
    // driving-feel extra lives in DRIVE_CAMERA_TUNING (game/driving/driving.ts), overlaid via
    // ctx.camera.setChaseTuning while a vehicle is piloted and cleared on exit (#1299).
      chase: {
        distance: 7.5,
        height: 3,
        lookHeight: 1.15,
        springDamping: 7.5,
        fov: { base: 60, speedForMax: 0 },
      },
    },
    shake: { maxOffset: 0.24, maxRoll: 0.045, decayPerSecond: 2.8, exponent: 2, frequency: 21 },
    lens: { frustum: { far: 900 } },
  },
  // The city opens at golden hour, the art direction's hero time; the day curve runs on into night
  // and round through a bright noon (the `noon` capture state jumps there).
  time: { dayLength: 720, start: 500 },
});



