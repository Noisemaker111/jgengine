import { hdriEnvironment } from "@jgengine/assets/catalogs/hdriLibrary";
import { DEFAULT_WALK_CODES } from "@jgengine/core/input/actionBindings";
import type { ModelConfig } from "@jgengine/core/game/playableGame";
import type { GameContextObjectEntry } from "@jgengine/core/runtime/gameContext";
import { ws } from "@jgengine/core/runtime/adapter";
import { defineGame } from "@jgengine/core/shell/defineGame.draw";
import { editorLayers } from "../editorLayers";
import { assets } from "../game/assets";
import { SFX_PATCHES } from "../game/audio/sfx";
import { objectById } from "../game/objects/catalog";
import { entityModels, flockModels, objectModels } from "../game/world/models";
import { physics, world } from "../world";
import { PizzaOverlay, PizzaUI } from "./PizzaUI";
import { createPizzaLoop, pizzaLoop, pizzaProbe } from "./runtime";

const fixtures: Record<string, ModelConfig> = {
  obj_pizza_counter: { url: new URL("../art/pizza-counter.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_prep: { url: new URL("../art/pizza-prep.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_oven: { url: new URL("../art/pizza-oven.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_pass: { url: new URL("../art/pizza-pass.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_rack: { url: new URL("../art/pizza-rack.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_canopy: { url: new URL("../art/pizza-canopy.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_drop_boardwalk: { url: new URL("../art/pizza-drop-boardwalk.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_drop_pier: { url: new URL("../art/pizza-drop-pier.glb", import.meta.url).href, anchor: "origin" },
  obj_pizza_drop_market: { url: new URL("../art/pizza-drop-market.glb", import.meta.url).href, anchor: "origin" },
};

const solids: Readonly<Record<string, readonly [number, number, number]>> = {
  obj_pizza_counter: [2.19, 1.15, 1.16],
  obj_pizza_prep: [2.19, 1.15, 1.16],
  obj_pizza_oven: [2.13, 1.9, 1.4],
  obj_pizza_pass: [2.19, 1.15, 1.16],
  obj_pizza_rack: [1.87, 1.72, 0.99],
};

const pizzaGame = {
  name: "Harbor Heat",
  assets,
  persist: false,
  world,
  physics,
  content: {
    objectById(id): GameContextObjectEntry | null {
      const object = objectById(id);
      const size = solids[id] ?? (object?.solid ? [object.footprint.w, object.footprint.h, object.footprint.d] as const : undefined);
      if (size === undefined) return object === undefined && fixtures[id] === undefined ? null : { scenery: true, colliders: {} };
      const [w, h, d] = size;
      return { scenery: true, colliders: { body: {
        name: "body", purpose: "physical", blocks: true, damageEligible: false,
        shape: { kind: "aabb", halfExtents: [w / 2, h / 2, d / 2], offset: [0, h / 2, 0] },
      } } };
    },
  },
  audio: {
    sounds: Object.fromEntries(
      (["parcel_take", "delivery_chime", "delivery_fail", "prop_thunk"] as const)
        .map((id) => [id, { id, synth: SFX_PATCHES[id]!, bus: "sfx", positional: false, loop: false }]),
    ),
    buses: { sfx: { id: "sfx", gain: 0.55 } },
  },
  simulation: { hz: 60 },
  scene: {
    editorLayers,
    entityModels: {
      ...entityModels,
      "pizza-bike": { url: new URL("../art/pizza-bike.glb", import.meta.url).href, anchor: "origin" },
      "pizza-scooter": { url: new URL("../art/pizza-scooter.glb", import.meta.url).href, anchor: "origin" },
    },
    objectModels: { ...objectModels, ...fixtures },
    WorldOverlay: PizzaOverlay,
    visibility: {
      hlod: { distance: 350, hysteresis: 40, cluster: 1.5 },
      meshLods: { screenSizes: [0.2, 0.07], hysteresis: 0.1, impostorDistance: 120 },
    },
  },
  scenePlacement: false,
  sceneFlockModels: flockModels,
  scenePathKinds: [],
  controls: {
    touch: { buttons: [{ action: "sprint", label: "Sprint" }] },
    movement: { collideObjects: true, turnSpeed: 9 },
  },
  input: {
    ...DEFAULT_WALK_CODES,
    sprint: ["ShiftLeft"],
    "pizza.use": ["KeyE"],
    "pizza.pause": ["KeyP"],
    "pizza.dismount": ["KeyF"],
  },
  hudTheme: false,
  GameUI: PizzaUI,
  capture: {
    play: ["game.start"],
    states: { title: [] },
    probe: pizzaProbe,
  },
  rendering: {
    look: "cinematic",
    mood: { preset: "golden", sun: { azimuth: 245, elevation: 25, color: "#ffce99" }, horizonColor: "#f0c8a0", fog: { near: 130, far: 630 } },
    environmentSource: hdriEnvironment("harbour-sunset", { intensity: 0.8 }),
    postProcessing: { toneMapping: "aces", exposure: 0.95 },
  },
} satisfies Parameters<typeof defineGame>[0];

const lens = { frustum: { far: 750 } };

export function makePizzaGame(mode: "offline" | "host" | "client" = "offline") {
  return mode === "offline" ? defineGame({
    ...pizzaGame,
    input: { ...pizzaGame.input, turnLeft: ["ArrowLeft"], turnRight: ["ArrowRight"] },
    controls: { ...pizzaGame.controls, touch: { ...pizzaGame.controls.touch, look: true } },
    loop: pizzaLoop,
    camera: {
      rig: "chase", lens,
      rigs: { chase: { headingSource: "input", distance: 5.7, height: 2.7, lookHeight: 1.25, springDamping: 8, fov: { base: 64, speedForMax: 0 } } },
    },
    time: { dayLength: 720, start: 460 },
  }) : defineGame({
    ...pizzaGame,
    multiplayer: ws({ authority: "server" }),
    features: { players: true },
    replication: { privatePerUser: true },
    loop: createPizzaLoop({ hosted: mode === "host" ? true : "client" }),
    camera: {
      rig: "topDown", lens,
      rigs: { topDown: { yaw: 0, pitch: 0.82, height: 9.5, targetOffset: { x: -2.25, z: 1.5 }, zoom: { min: 1, max: 1.35 } } },
    },
    time: { dayLength: 1800, start: 1100 },
  });
}

export const game = makePizzaGame();
