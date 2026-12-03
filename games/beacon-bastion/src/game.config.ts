import { hdriEnvironment } from "@jgengine/assets/catalogs/hdriLibrary";
import { lutGrade } from "@jgengine/assets/catalogs/lutGrades";
import { defineGame } from "@jgengine/core/shell/gameKit.draw";
import { withSceneSet } from "@jgengine/core/editor/sceneSet";

import { bindScene, editorLayers } from "./editorLayers";
import { activeMap, MAP_IDS, sceneSet, type MapId } from "./maps";
import { BUILD_PLOTS, rebindPath } from "./game/world/path";
import { assets } from "./game/assets";
import { BEACON_SOUNDS } from "./game/audio";
import { content } from "./game/content";
import { keep, runEnded, towerLevel, towersStanding } from "./game/keep";
import { distractedCount } from "./game/combat/distraction";
import { canSendWave } from "./game/waves/director";
import { MINIBOSS_ID } from "./game/waves/manifest";
import { openingStep, TIPS } from "./game/tips";
import { menuFocus } from "./game/ui/menu/menuFocus";
import { gamePhase, type GamePhase } from "@jgengine/core/game/gamePhase";
import { campaign, DIFFICULTY_IDS } from "./game/campaign";
import { hiredTrades } from "./game/union";
import { seasonProgress } from "./game/season";
import { currentWaveNumber, session } from "./game/session";
import { hotbarSlotBindings } from "@jgengine/core/input/actionBindings";
import { entityModels, scatterModels } from "./game/models";
import { renderEntity } from "./game/render/renderEntity";
import { TOWER_IDS } from "./game/entities/towers/catalog";
import { systems } from "./game/systems";
import { GameUI } from "./game/ui/GameUI";
import { BeaconBastionWorldOverlay } from "./game/world/WorldOverlay";
import { loop } from "./loop";
import { physics, rebindWorld, world } from "./world";

const PHASES: readonly GamePhase[] = ["menu", "playing", "paused", "ended"];
const MENU_PANES = ["settings", "credits", "new"];

/** The hiring board's first ten workers take the number keys; the rest are a click away. */
const HOTKEYED = Math.min(10, TOWER_IDS.length);

/** The game for the live map: everything read from the scene document is read fresh each build. */
function createGame() {
  return defineGame({
  name: "Do Not Disturb",
  assets,
  world,
  physics,
  input: {
    ...hotbarSlotBindings(HOTKEYED, { action: (slot) => `buildTower${slot}` }),
    upgradeTower: ["KeyU"],
    sellTower: ["KeyX"],
    cycleAim: ["KeyT"],
    abilityBlackout: ["KeyQ"],
    abilityQuiet: ["KeyE"],
    mendWalls: ["KeyR"],
  },
  server: { mode: "defense" },
  content,
  // A refused hire/promotion reaches the player as a deny notice; its cue is the town's own "denied" buzz.
  audio: { sounds: BEACON_SOUNDS, uiCues: { deny: BEACON_SOUNDS.denied } },
  chrome: {
    notices: { cap: 3 },
    settings: {
      variant: "panel",
    },
  },
  // The town's signage, menus and end-of-day card draw natively through Rune from the game's own theme.
  hudTheme: false,
  controls: {
    // Every action already has a control on the HUD itself (the hiring board, the worker card), so the
    // derived touch buttons would only repeat them over the street.
    touch: { hidden: [...Array.from({ length: HOTKEYED }, (_, index) => `buildTower${index + 1}`), "upgradeTower", "sellTower", "cycleAim", "abilityBlackout", "abilityQuiet", "mendWalls"] },
    pointer: { moveCommand: "tower.build" },
  },
  systems,
  loop,
  GameUI,
  scene: {
    entityModels,
    // Tech has no catalog model: each piece draws its own procedural body.
    renderEntity,
    // Draped creep path + instanced foliage render from the document; towers/creeps/props spawn as
  // entities in the loop, so object placement stays off — no double render.
    editorLayers,
    WorldOverlay: BeaconBastionWorldOverlay,
    worldHealthBars: { statId: "health" },
  },
  scenePlacement: false,
  sceneScatterModels: scatterModels,
  capture: {
    play: ["run.begin"],
    // Every state starts from the boot title, so each one opens the run first - without that the builds
    // land behind the title and the shot is the menu, not the state.
    //
    // States a lane can jump to instead of playing there (all compose `run.stage`, dev-only):
    //   mid-wave  a staffed street with a wave of tech mid-route and workers distracted
    //   boss      the server rack on the street, driven through its second phase by real damage
    //   finale    the Data Center rolling in on mains power, with its escort, on a staffed street
    //   result    a day played to its own ending, with the end-of-day card up
    //   breached  wave 1 rolled into an empty town, the street clear and the Coffee Break sign up
    states: {
      title: [],
      menu: ["run.begin", { name: "menu.commander", input: { commander: "Dot Moreno" } }, "menu.save", "menu.title"],
      "menu-keeps": ["run.begin", { name: "menu.commander", input: { commander: "Dot Moreno" } }, "menu.save", "menu.keeps"],
      "menu-new": ["menu.new"],
      "menu-keeps-empty": ["menu.keeps"],
      pause: ["run.begin", "run.pause"],
      "mid-wave": ["run.begin", { name: "run.stage", input: { mode: "midwave" } }],
      boss: ["run.begin", { name: "run.stage", input: { mode: "boss" } }],
      finale: ["run.begin", { name: "run.stage", input: { mode: "finale" } }],
      result: ["run.begin", { name: "run.stage", input: { mode: "result" } }],
      overtime: ["run.begin", { name: "run.stage", input: { mode: "overtime" } }],
      recess: ["run.begin", { name: "run.stage", input: { mode: "recess" } }],
      // The first wave rolled into an empty town: focus lost, the street clear, the wave's pay in.
      breached: ["run.begin", { name: "run.stage", input: { mode: "breached" } }],
      "two-towers": [
        "run.begin",
        "buildTower1",
        { name: "tower.build", input: { point: [-12, 0, -3.2] } },
        "buildTower1",
        "buildTower2",
        { name: "tower.build", input: { point: [0, 0, 4] } },
      ],
      "cannon-plot-1": ["run.begin", "buildTower2", { name: "tower.build", input: { point: [-36, 0, -15.2] } }, "buildTower2"],
      "inspect-tower": [
        "run.begin",
        "buildTower2",
        { name: "tower.build", input: { point: [0, 0, 4] } },
        "buildTower2",
        { name: "tower.build", input: { point: [0, 0, 4] } },
      ],
    },
    views: {
      menu: { description: "Title menu over the town, Continue highlighted", state: "menu", settleMs: 1800 },
      menuKeeps: { description: "Slot grid with the street just saved", state: "menu-keeps", settleMs: 1800 },
      menuNew: { description: "New day pane", state: "menu-new", settleMs: 1200 },
      menuKeepsEmpty: { description: "Slot grid with no save", state: "menu-keeps-empty", settleMs: 1200 },
      pause: { description: "Pause menu over live play", state: "pause", settleMs: 900 },
    },
    probe: (ctx) => ({
      // Screen: 0 title, 1 on the street, 2 paused, 3 day over; and the menu screen a verb opened (1 settings, 2 credits, 3 new day).
      phase: PHASES.indexOf(gamePhase(ctx)),
      menu: gamePhase(ctx) === "menu" || gamePhase(ctx) === "paused" ? MENU_PANES.indexOf(menuFocus.id ?? "") + 1 : 0,
      // The opening goal on the wave card ("Hire workers on the open plots, then open for business") is up.
      opening: canSendWave(ctx) && keep.of(ctx).fact("keep.wave_started") !== true ? 1 : 0,
      // Which step of that goal the card shows: 1 hire a worker, 2 open for business, 0 once the street is open.
      goal: openingStep(ctx),
      started: keep.of(ctx).fact("keep.wave_started") === true ? 1 : 0,
      bounty: keep.of(ctx).num("keep.bounty_earned"),
      // The worker card that is open, and the most promoted worker on the street.
      level: session.inspectedTowerId === null ? 0 : towerLevel(keep.of(ctx), session.inspectedTowerId),
      topLevel: Math.max(0, ...keep.of(ctx).instances().map((tower) => towerLevel(keep.of(ctx), tower.id))),
      teachers: keep.of(ctx).instances().filter((tower) => tower.kind === "worker_teacher").length,
      distracted: distractedCount(ctx),
      // The phone tip (it names Teachers) is on screen, and how many workers a Teacher has snapped back to work.
      phoneTip: ctx.game.notices.list().some((notice) => notice.text === TIPS.distracted) ? 1 : 0,
      snapped: session.snappedOut,
      // Town buttons cooling down after use.
      cooling: session.abilities.snapshot().filter((slot) => slot.cooldownRemainingMs > 0).length,
      // Tech on the street: how many are hurt, and the sturdiest one's full health.
      hurt: [...session.creeps.keys()].filter((id) => { const health = ctx.scene.entity.stats.get(id, "health"); return health !== null && health.current < health.max; }).length,
      toughest: Math.max(0, ...[...session.creeps.keys()].map((id) => ctx.scene.entity.stats.get(id, "health")?.max ?? 0)),
      // Server racks (the day's miniboss) on the street.
      servers: [...session.creeps.values()].filter((creep) => creep.catalogId === MINIBOSS_ID).length,
      gold: keep.of(ctx).num("keep.gold"),
      // The last wave the town paid its workers for holding: cash that is not kill pay.
      wavePay: keep.of(ctx).num("keep.paid_wave"),
      towers: towersStanding(keep.of(ctx)),
      creeps: session.creeps.size,
      wave: currentWaveNumber(),
      hired: hiredTrades(campaign.read(ctx)).length,
      dues: campaign.read(ctx).union.dues,
      // The career's shift: 0 Part-Time, 1 Full-Time, 2 Overtime.
      difficulty: DIFFICULTY_IDS.indexOf(campaign.read(ctx).difficulty),
      districts: seasonProgress(campaign.read(ctx)).held,
      ended: runEnded(keep.of(ctx)) ? 1 : 0,
      held: keep.of(ctx).fact("keep.held") === true ? 1 : 0,
      fallen: keep.of(ctx).fact("keep.fallen") === true ? 1 : 0,
      lives: keep.of(ctx).num("keep.lives"),
      waveReady: keep.of(ctx).fact("keep.wave_ready") === true ? 1 : 0,
      map: MAP_IDS.indexOf(activeMap()),
      // How many plots the live street binds: each district authors its own.
      plots: BUILD_PLOTS.length,
      selected: session.selectedTowerId === null ? 0 : 1,
    }),
  },
  rendering: {
    // A bright small-town morning: a high sun, saturated cartoon colours and a postcard grade, so
    // the street reads like a Saturday-morning cartoon and the glowing gadgets pop against it.
    look: "cinematic",
    shadows: true,
    mood: { preset: "bright", sun: { azimuth: 210, elevation: 52, color: "#fff2d8" }, horizonColor: "#cfe6f2", fog: { near: 130, far: 280 } },
    environmentSource: hdriEnvironment("partly-cloudy", { intensity: 0.9 }),
    postProcessing: {
      toneMapping: "aces",
      exposure: 1,
      bloom: { strength: 0.22, radius: 0.5, threshold: 0.9 },
      ao: { intensity: 1.1, radius: 1.2 },
      grade: { lut: lutGrade("sunny-postcard"), vignette: 0.14, saturation: 1.08, gamma: 1, lift: [0, 0, 0], gain: [1, 1, 1] },
    },
  },
  camera: {
    // A tower-defense camera that frames the street, not the county: it starts over the middle of
    // Main Street close enough that a barista reads as a barista, pans with the arrow keys or the
    // screen edge (WASD), and scroll-zooms out to see both ends of the road. Q/E stay the town's
    // two buttons, so rotation steps aside.
    rig: "rts",
    follow: { followEntityId: null },
    rigs: {
      rts: {
        height: 40,
        pitch: 1.0,
        yaw: Math.PI / 4,
        start: { x: 2, z: 2 },
        bounds: { minX: -34, maxX: 40, minZ: -30, maxZ: 30 },
        zoom: { min: 0.55, max: 1.7 },
        panSpeed: 28,
        edgeScroll: { margin: 0.02 },
      },
    },
  },
});
}

/** Point every live binding at one map: its document, then its ground, then its roads and plots. */
function applyScene(id: MapId): void {
  bindScene(id);
  rebindWorld();
  rebindPath();
}

/**
 * The game on the engine scene set: the shell mounts the live map's build and, when the title's map
 * button switches maps, rebuilds on the new one (scene, terrain, roads, plots) without a page reload.
 */
export const game = withSceneSet(sceneSet, (id) => {
  applyScene(id as MapId);
  return createGame();
});
