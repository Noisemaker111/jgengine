import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JsxEmit, transpileModule } from "typescript";

import { defaultStagingDir } from "./desktop";
import { browserLibMjs, driveMjs, shootMjs } from "./templates/harnessScripts";
import { DEV_WATCH_IGNORE } from "./templates/gameFiles";
import { isAllowedGameSrcEntry } from "./gameShape";
import {
  displayNameFromId,
  editorScaffold,
  folderNameFromTitle,
  gameTemplate,
  packageIdFromFolder,
  parseCreateName,
  type TemplateFile,
  type TemplateOptions,
} from "./templates";

function render(
  variant: "standalone" | "in-repo",
  options?: Partial<Pick<TemplateOptions, "world" | "editor" | "player" | "ground" | "sceneMode" | "scene" | "dimension" | "landform">>,
): TemplateFile[] {
  return gameTemplate({ id: "probe-game", name: "Probe Game", variant, engineVersion: "0.8.0", ...options });
}

function fileOf(files: TemplateFile[], path: string): string {
  const file = files.find((entry) => entry.path === path);
  if (file === undefined) throw new Error(`template missing ${path}`);
  return file.contents;
}

/** A standalone project carries its own .gitignore and AGENTS.md; an in-repo game has the monorepo's. */
const PROJECT_FILES = [".gitignore", "AGENTS.md"];

const IN_REPO_THIN_FILES = [
  "index.html",
  "jgengine/AGENTS.md",
  "vite.config.ts",
  "package.json",
  "tsconfig.json",
  "src/art-direction.md",
  "src/main.tsx",
  "src/index.tsx",
  "src/editor.scene.json",
  "src/editorLayers.ts",
  "src/editorLayers.test.ts",
  "src/game.config.ts",
  "src/loop.ts",
  "src/game/ui/GameUI.tsx",
];

/** Every scaffold carries its plan, perf budget, probe, kit and credits. */
const PLAN_FILES = ["PLAN.md", "perf-budget.json", "src/game/probe.ts", "src/game/credits.ts", "src/game/ui/theme.ts"];

const thinFiles = (variant: "standalone" | "in-repo") => [...(variant === "in-repo" ? IN_REPO_THIN_FILES : [...IN_REPO_THIN_FILES, ...PROJECT_FILES, "README.md"]), ...PLAN_FILES];

/** The default set: the thin skeleton plus the world scaffold and the starter loop with its proof. */
const worldFiles = (variant: "standalone" | "in-repo") => [
  ...thinFiles(variant),
  "src/world.ts",
  "src/game/assets.ts",
  "src/game/models.ts",
  "src/game/rules.ts",
  "src/game/rules.test.ts",
  "proofs/flows/from-zero.flow.ts",
  ...(variant === "in-repo" ? ["README.md"] : []),
];

describe("gameTemplate canonical shape (mirrors gameShape.ts)", () => {
  test("every standalone game documents live sharing and snapshot previews", () => {
    const options = { id: "probe-game", name: "Probe Game", variant: "standalone", engineVersion: "0.8.0" } satisfies TemplateOptions;
    for (const extra of [{}, { dimension: "2d" }, { shape: "shared-world-builder" }, { world: false }] as const) {
      const readme = fileOf(gameTemplate({ ...options, ...extra }), "README.md");
      expect(readme).toContain("jgengine dev --share");
      expect(readme).toContain("jgengine deploy --preview");
    }
  });

  test("scaffolded UI uses the engine runtime even when the host defaults to React", () => {
    const options = { id: "probe-game", name: "Probe Game", variant: "standalone", engineVersion: "0.8.0" } satisfies TemplateOptions;
    const sets = [gameTemplate(options), gameTemplate({ ...options, dimension: "2d" }), gameTemplate({ ...options, shape: "shared-world-builder" }), editorScaffold("0.8.0")];
    for (const files of sets) {
      for (const file of files) {
        if (!file.path.endsWith(".tsx")) continue;
        const compiled = transpileModule(file.contents, { fileName: file.path, compilerOptions: { jsx: JsxEmit.ReactJSX } }).outputText;
        expect(compiled).not.toContain('from "react/jsx');
        if (file.path.endsWith("main.tsx") || file.path.endsWith("GameUI.tsx")) expect(compiled).toContain("@jgengine/core/ui/jsx/jsx");
      }
    }
  });

  for (const variant of ["standalone", "in-repo"] as const) {
    test(`${variant}: default is the editor-first file set plus the world scaffold`, () => {
      expect(render(variant).map((file) => file.path).sort()).toEqual(worldFiles(variant).sort());
    });


    test(`${variant}: --no-world drops back to exactly the thin editor-first file set`, () => {
      expect(render(variant, { world: false }).map((file) => file.path).sort()).toEqual(thinFiles(variant).sort());
    });

    test(`${variant}: src/ holds only the skeleton, everything else under src/game/`, () => {
      const srcEntries = render(variant)
        .map((file) => file.path)
        .filter((path) => path.startsWith("src/"))
        .map((path) => path.slice("src/".length));
      for (const entry of srcEntries) {
        const top = entry.split("/")[0]!;
        const nested = entry.includes("/");
        expect(top === "art-direction.md" || isAllowedGameSrcEntry(top, nested)).toBe(true);
      }
    });

    test(`${variant}: game.config.ts uses defineGame from gameKit and index.tsx re-exports game`, () => {
      const files = render(variant);
      expect(fileOf(files, "src/game.config.ts")).toContain("simulation: { hz: 60 }");
      expect(/from\s+["']@jgengine\/core\/shell\/gameKit\.draw["']/.test(fileOf(files, "src/game.config.ts"))).toBe(true);
      expect(/\bgame\b/.test(fileOf(files, "src/index.tsx").match(/export\s*\{[^}]*\}/g)?.join(" ") ?? "")).toBe(true);
    });

    test(`${variant}: game.config.ts omits server/multiplayer/save/camera knobs (shell defaults)`, () => {
      const config = fileOf(render(variant), "src/game.config.ts");
      expect(config).not.toContain("server:");
      expect(config).not.toContain("multiplayer:");
      expect(config).not.toContain("save:");
      expect(config).not.toContain("camera:");
    });

    test(`${variant}: main.tsx is a bare GameHost mount — GameHost owns F2+E and the save endpoint`, () => {
      const main = fileOf(render(variant), "src/main.tsx");
      expect(main).toContain('editor={() => import("@jgengine/editor")}');
      expect(main).not.toContain("installSaveEndpoint");
      expect(main).not.toContain("summonEditor");
    });

    test(`${variant}: package.json has a dev script and is ESM`, () => {
      const pkg = JSON.parse(fileOf(render(variant), "package.json")) as {
        type?: string;
        scripts?: Record<string, string>;
      };
      expect(pkg.type).toBe("module");
      expect(pkg.scripts?.dev).toBe("vite");
    });

    test(`${variant}: package.json ships desktop next to dev/build`, () => {
      const pkg = JSON.parse(fileOf(render(variant), "package.json")) as {
        scripts?: Record<string, string>;
      };
      expect(pkg.scripts?.desktop).toBe(variant === "standalone" ? "npx jgengine desktop" : "jgengine desktop");
      expect(pkg.scripts?.build).toBe("vite build");
    });

    test(`${variant}: every bare script binary is a declared dependency`, () => {
      const pkg = JSON.parse(fileOf(render(variant), "package.json")) as {
        scripts: Record<string, string>;
        dependencies: Record<string, string>;
        devDependencies: Record<string, string>;
      };
      const declared = new Set([...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)]);
      const ambient = new Set(["node", "npx", "bun", "tsc", "tsgo"]);
      for (const script of Object.values(pkg.scripts)) {
        const bin = script.split(" ")[0]!;
        if (ambient.has(bin) || (variant === "in-repo" && bin === "jgengine")) continue;
        expect(declared.has(bin)).toBe(true);
      }
    });

    test(`${variant}: shoot and drive run the jgengine CLI's own harness; the game carries no copy`, () => {
      const files = render(variant);
      const pkg = JSON.parse(fileOf(files, "package.json")) as { scripts?: Record<string, string> };
      expect(pkg.scripts?.shoot).toBe("jgengine shoot");
      expect(pkg.scripts?.drive).toBe("jgengine drive");
      expect(files.some((file) => file.path.startsWith("scripts/"))).toBe(false);
      // shots/ output is ignored so generated screenshots are never committed (in-repo, by the monorepo's .gitignore).
      const ignore = variant === "in-repo" ? readFileSync(join(import.meta.dir, "../../../.gitignore"), "utf8") : fileOf(files, ".gitignore");
      expect(ignore).toContain("shots/");
    });

    test(`${variant}: the dev server ignores the desktop build folder .jgengine/`, () => {
      const vite = fileOf(render(variant), "vite.config.ts");
      expect(vite).toContain(`ignored: ${JSON.stringify(DEV_WATCH_IGNORE)}`);
      const [pattern] = DEV_WATCH_IGNORE;
      const staged = join(defaultStagingDir("project", "/work/probe-game", "/work/probe-game"), "index.html").replaceAll("\\", "/");
      expect(new Bun.Glob(pattern).match(staged)).toBe(true);
      expect(new Bun.Glob(pattern).match("/work/probe-game/src/main.tsx")).toBe(false);
    });
  }

  describe("the shoot/drive harness", () => {
    test("a dependency-free WebGL screenshot harness", () => {
      const lib = browserLibMjs;
      // No npm deps — only node: builtins and web globals.
      expect(lib).not.toContain("playwright");
      expect(lib).not.toContain("puppeteer");
      // The two things that make WebGL capture reliable: a forced viewport and an honest-frame wait.
      expect(shootMjs).toContain("await emulateDevice(session, profile, width, height)");
      expect(lib).toContain("Emulation.setDeviceMetricsOverride");
      expect(lib).toContain("Emulation.setTouchEmulationEnabled");
      expect(lib).toContain("Page.captureScreenshot");
      // Windows refuses to spawn vite's .cmd shim without a shell; the harness runs vite's JS entry with node.
      expect(lib).toContain('"bin", "vite.js"');
      expect(lib).not.toContain("vite.cmd");
    });

    test("a dependency-free drive harness", () => {
      const script = driveMjs;
      // No npm deps — clicks/keys via raw CDP, RPC via the page's agent bridge.
      expect(script).not.toContain("playwright");
      expect(script).not.toContain("puppeteer");
      expect(script).toContain("Input.dispatchMouseEvent");
      expect(script).toContain("Input.dispatchKeyEvent");
      expect(script).toContain("__jg?.agent");
      // The playtest rung travels: probe sampling + softlock verdict.
      expect(script).toContain("__jg?.probe");
      expect(script).toContain("--playtest");
      expect(script).toContain("softlock");
    });
  });

  test("standalone: the game's .gitignore keeps the desktop build folder out of git", () => {
    const [pattern] = DEV_WATCH_IGNORE;
    const ignore = fileOf(render("standalone"), ".gitignore");
    expect(ignore).toContain(".jgengine/");
    expect(new Bun.Glob(pattern).match(".jgengine/desktop/index.html")).toBe(true);
  });

  test("standalone: AGENTS.md tells the agent how to restore models if the pull was skipped", () => {
    // Models are pulled, not shipped in the package — a scaffold that skipped the pull otherwise
    // renders placeholder primitives with nothing on the page explaining why.
    const agents = fileOf(render("standalone"), "jgengine/AGENTS.md");
    expect(agents).toContain("npx @jgengine/assets pull starter");
    expect(agents).toContain("public/models");
  });

  test("every game carries a minimal engine-owned jgengine/AGENTS.md pointer", () => {
    const standalone = fileOf(render("standalone"), "jgengine/AGENTS.md");
    expect(standalone).toContain("npx jgengine find");
    expect(standalone).not.toContain("Probe Game");
    const root = fileOf(render("standalone"), "AGENTS.md");
    expect(root).toContain("README.md");
    expect(root).toContain("jgengine/AGENTS.md");
    expect(root.split("\n").length).toBeLessThan(15);
    const inRepo = fileOf(render("in-repo"), "jgengine/AGENTS.md");
    expect(inRepo).toContain("not React");
    expect(inRepo).toContain("bun run find");
    expect(inRepo).toContain("monorepo's root");
    expect(inRepo.split("\n").length).toBeLessThan(20);
  });

  test("in-repo: wiring is the games' shared wiring, named by the game's id", () => {
    const files = render("in-repo");
    const tsconfig = JSON.parse(fileOf(files, "tsconfig.json")) as { extends?: string; compilerOptions: { paths?: unknown } };
    expect(tsconfig.extends).toBe("../tsconfig.base.json");
    expect(tsconfig.compilerOptions.paths).toBeUndefined();
    const vite = fileOf(files, "vite.config.ts");
    expect(vite).toContain('from "../shared/viteEngineSource"');
    expect(vite).toContain("resolve: engineSource(");
    expect(fileOf(files, "src/main.tsx")).toContain('gameId="probe-game"');
    expect(fileOf(render("standalone"), "src/main.tsx")).not.toContain("gameId");
  });

  test("in-repo: engine deps use workspace protocol", () => {
    const files = render("in-repo");
    const pkg = JSON.parse(fileOf(files, "package.json")) as { name: string; dependencies: Record<string, string> };
    expect(pkg.name).toBe("@games/probe-game");
    expect(pkg.dependencies["@jgengine/core"]).toBe("workspace:*");
  });

  test("standalone: no workspace protocol and no monorepo paths", () => {
    const files = render("standalone");
    const raw = fileOf(files, "package.json");
    const pkg = JSON.parse(raw) as { name: string; dependencies: Record<string, string> };
    expect(pkg.name).toBe("probe-game");
    expect(raw).not.toContain("workspace:*");
    expect(pkg.dependencies["@jgengine/core"]).toBe("^0.8.0");
    expect(fileOf(files, "tsconfig.json")).not.toContain("../../packages");
  });

  for (const variant of ["standalone", "in-repo"] as const) {
    test(`${variant}: scaffold ships no Tailwind, index.css or style.css`, () => {
      for (const options of [{}, { dimension: "2d" as const }, { editor: false }]) {
        const files = render(variant, options);
        const paths = files.map((file) => file.path);
        expect(paths).not.toContain("src/index.css");
        expect(paths).not.toContain("src/style.css");
        for (const file of files) {
          expect(file.contents.toLowerCase()).not.toContain("tailwind");
          expect(file.contents).not.toContain("index.css");
          expect(file.contents).not.toContain("style.css");
        }
      }
    });
  }

  for (const dimension of ["2d", "3d"] as const) {
    test(`${dimension} standalone pins the exact CLI separately from SDK ranges`, () => {
      const files = gameTemplate({ id: "pin-probe", name: "Pin Probe", variant: "standalone", engineVersion: "1.2.3", cliVersion: "0.16.0-next.2", dimension });
      const pkg = JSON.parse(fileOf(files, "package.json")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
      expect(pkg.dependencies["@jgengine/core"]).toBe("^1.2.3");
      expect(pkg.devDependencies.jgengine).toBe("0.16.0-next.2");
    });
  }

  for (const variant of ["standalone", "in-repo"] as const) {
    test(`${variant}: scaffold walks out of the box (DEFAULT_WALK_CODES + interact)`, () => {
      const config = fileOf(render(variant), "src/game.config.ts");
      expect(config).toContain("DEFAULT_WALK_CODES");
      expect(config).toContain('interact: ["KeyE"]');
    });

    test(`${variant}: scaffold ships a wired editor scene document`, () => {
      const files = render(variant);
      const scene = JSON.parse(fileOf(files, "src/editor.scene.json")) as {
        markers: { kind: string; catalogId?: string }[];
      };
      expect(scene.markers.some((marker) => marker.kind === "player_spawn")).toBe(true);
      expect(scene.markers.some((marker) => marker.catalogId !== undefined)).toBe(true);
      expect(fileOf(files, "src/editorLayers.ts")).toContain("normalizeEditorLayers");
      expect(fileOf(files, "src/game.config.ts")).toContain("editorLayers,");
      expect(fileOf(files, "src/index.tsx")).toContain("editorLayers");
      expect(fileOf(files, "src/loop.ts")).toContain("authoredSpawnPosition(editorLayers)");
    });

    test(`${variant}: --scene empty ships only the player spawn`, () => {
      const scene = JSON.parse(fileOf(render(variant, { sceneMode: "empty" }), "src/editor.scene.json")) as {
        markers: { kind: string }[];
      };
      expect(scene.markers.map((marker) => marker.kind)).toEqual(["player_spawn"]);
    });

    test(`${variant}: the default scaffold plays: authored caches and beacon, the parts, a menu and a proof`, () => {
      const files = render(variant);
      const scene = JSON.parse(fileOf(files, "src/editor.scene.json")) as {
        markers: { kind: string; meta?: { on?: string; action?: string; triggers?: { on: string; action: string }[] } }[];
      };
      expect(scene.markers.filter((marker) => marker.meta?.action === "gather").length).toBe(3);
      expect(scene.markers.find((marker) => marker.kind === "goal")?.meta?.triggers?.map((row) => row.on)).toEqual(["enter", "exit"]);
      const rules = fileOf(files, "src/game/rules.ts");
      for (const part of ["stats/statPool", "threshold/thresholds", "rules/predicate", "time/pacedSchedule", "random/pick"]) {
        expect(rules).toContain(`@jgengine/core/${part}`);
      }
      const loop = fileOf(files, "src/loop.ts");
      expect(loop).toContain('from "@jgengine/core/shell/gameKit.draw"');
      expect(loop).toContain("registerTriggerAction");
      expect(loop).not.toMatch(/^let /m);
      const config = fileOf(files, "src/game.config.ts");
      expect(config).toContain("createGameFlowSystem()");
      expect(config).toContain('capture: { play: ["start"], probe }');
      expect(config).not.toContain("uiKit");
      expect(fileOf(files, "src/game/ui/GameUI.tsx")).toContain("<RuneRoot");
      expect(fileOf(files, "src/game/ui/theme.ts")).toContain("satisfies RuneTheme");
      expect(fileOf(files, "proofs/flows/from-zero.flow.ts")).toContain("export default defineFlow(game");
      expect(fileOf(files, "PLAN.md")).toContain("## Design brief\n\nPending:");
      expect(fileOf(files, "README.md")).toContain("Loop proof: from-zero");
    });
  }

  test("--world: adds world.ts + game/assets.ts + game/models.ts wired into the config", () => {
    const files = render("standalone", { world: true });
    const paths = files.map((file) => file.path);
    for (const extra of ["src/world.ts", "src/game/assets.ts", "src/game/models.ts"]) {
      expect(paths).toContain(extra);
    }
    const worldFile = fileOf(files, "src/world.ts");
    expect(worldFile).toContain("environment(");
    expect(worldFile).toContain("terrain(");
    expect(worldFile).toContain("environmentContentFromDocument(editorLayers");
    expect(worldFile).toContain("sky(authored.sky");
    expect(worldFile).toContain("sculpt: authored.sculpt");
    expect(worldFile).not.toMatch(/seed|frequency|octaves|height:/);
    expect(worldFile).not.toContain("position");
    expect(worldFile).not.toMatch(/center|\[\s*-?\d+\s*,/);
  });

  test("--no-editor: drops the scene document and all editor wiring", () => {
    const files = render("standalone", { editor: false });
    const paths = files.map((file) => file.path);
    for (const dropped of ["src/editor.scene.json", "src/editorLayers.ts", "src/editorLayers.test.ts"]) {
      expect(paths).not.toContain(dropped);
    }
    expect(fileOf(files, "src/main.tsx")).not.toContain("editor=");
    expect(fileOf(files, "src/index.tsx")).not.toContain("editorLayers");
    expect(fileOf(files, "src/game.config.ts")).not.toContain("editorLayers");
    expect(fileOf(files, "src/loop.ts")).not.toContain("editorLayers");
    expect(fileOf(files, "src/game/ui/GameUI.tsx")).not.toContain("outcome");
    expect(JSON.parse(fileOf(files, "package.json")).dependencies["@jgengine/editor"]).toBeUndefined();
  });

  test("starter scene puts its goal and props ahead of the spawn's default +Z facing", () => {
    const files = render("standalone", { sceneMode: "starter" });
    const scene = JSON.parse(fileOf(files, "src/editor.scene.json")) as {
      markers: { kind: string; position: { z: number }; rotationY?: number; catalogId?: string }[];
    };
    const spawn = scene.markers.find((marker) => marker.kind === "player_spawn");
    const goal = scene.markers.find((marker) => marker.kind === "goal");
    expect(spawn?.rotationY ?? 0).toBe(0);
    expect(goal!.position.z).toBeGreaterThan(spawn!.position.z);
    const props = scene.markers.filter((marker) => marker.catalogId !== undefined);
    const ahead = props.filter((marker) => marker.position.z > spawn!.position.z);
    expect(ahead.length).toBeGreaterThan(props.length / 2);
  });

  test("default 3D scene seeds a bright sky the terrain world reads from the document", () => {
    for (const sceneMode of ["empty", "starter"] as const) {
      const files = render("standalone", { sceneMode });
      const scene = JSON.parse(fileOf(files, "src/editor.scene.json")) as { environment?: { preset?: string; fog?: unknown } };
      expect(scene.environment?.preset).toBe("day");
      expect(scene.environment?.fog).toBeDefined();
    }
  });

  test("default 3D scene carries its hills as an editor terrain sculpt", () => {
    const scene = JSON.parse(fileOf(render("standalone"), "src/editor.scene.json")) as {
      terrain?: { cols: number; rows: number; cellSize: number; offsets: number[]; surfaces: unknown[] };
    };
    const terrain = scene.terrain!;
    expect(terrain.offsets.length).toBe((terrain.cols + 1) * (terrain.rows + 1));
    expect(terrain.surfaces.length).toBe(terrain.cols * terrain.rows);
    expect(Math.max(...terrain.offsets.map(Math.abs))).toBeGreaterThan(1);
    const centre = (terrain.rows / 2) * (terrain.cols + 1) + terrain.cols / 2;
    expect(terrain.offsets[centre]).toBe(0);
    expect(terrain.offsets[0]).toBe(0);
    expect(fileOf(render("standalone"), "src/editor.scene.json")).toBe(fileOf(render("standalone"), "src/editor.scene.json"));
  });

  test("a landform start writes a terrain generator seeded by the game id and grows it in editorLayers", () => {
    const files = render("standalone", { landform: "dunes" });
    const scene: unknown = JSON.parse(fileOf(files, "src/editor.scene.json"));
    expect(scene).not.toHaveProperty("terrain");
    expect(scene).toHaveProperty("terrainGenerator", { generator: "landform", params: { start: "dunes", seed: "probe-game" } });
    expect(fileOf(files, "src/editorLayers.ts")).toContain("withGeneratedTerrain(normalizeEditorLayers(");
    expect(JSON.parse(fileOf(render("standalone"), "src/editor.scene.json"))).not.toHaveProperty("terrainGenerator");
  });

  test("flat ground and promoted scenes get no seeded sculpt", () => {
    const flat = JSON.parse(fileOf(render("standalone", { ground: "flat" }), "src/editor.scene.json")) as { terrain?: unknown };
    expect(flat.terrain).toBeUndefined();
    const promoted = JSON.parse(
      fileOf(render("standalone", { scene: { version: 1, markers: [{ id: "player_spawn", kind: "player_spawn", position: { x: 0, y: 0, z: 0 } }] } }), "src/editor.scene.json"),
    ) as { terrain?: unknown };
    expect(promoted.terrain).toBeUndefined();
  });

  test("--no-editor terrain world carries its own sky since there is no document", () => {
    const worldFile = fileOf(render("standalone", { editor: false }), "src/world.ts");
    expect(worldFile).toContain("terrain(");
    expect(worldFile).toContain('sky({"preset":"day"');
    expect(worldFile).not.toContain("editorLayers");
  });

  test("--ground flat keeps the infinite place() slab", () => {
    const worldFile = fileOf(render("standalone", { ground: "flat" }), "src/world.ts");
    expect(worldFile).toContain("place(");
    expect(worldFile).not.toContain("environment(");
  });

  test("--2d scaffolds a board game with no 3D scene, editor document, or models", () => {
    const files = render("standalone", { dimension: "2d" });
    const paths = files.map((file) => file.path);
    for (const path of ["src/world.ts", "src/loop.ts", "src/game/board.ts", "src/game/board.test.ts", "src/game/ui/GameUI.tsx"]) {
      expect(paths).toContain(path);
    }
    for (const path of ["src/editor.scene.json", "src/editorLayers.ts", "src/game/models.ts", "src/game/assets.ts"]) {
      expect(paths).not.toContain(path);
    }
    for (const path of paths) {
      const [root, top] = path.split("/");
      if (root === "src" && top !== undefined && !path.slice(4).includes("/")) expect(isAllowedGameSrcEntry(top)).toBe(true);
    }
    const config = fileOf(files, "src/game.config.ts");
    expect(config).toContain('presentation: "hud"');
    expect(config).not.toContain("DEFAULT_WALK_CODES");
    expect(fileOf(files, "src/world.ts")).toContain('mode: "board"');
    expect(fileOf(files, "src/game/board.ts")).toContain("@jgengine/core/puzzle/cellGrid");
    const loop = fileOf(files, "src/loop.ts");
    for (const action of ["left", "right", "up", "down"]) expect(config).toContain(`${action}: { hold:`);
    expect(config).toContain("place: [");
    expect(loop).toContain('commands.define("place"');
  });

  test("scene, ground, and player options customize generated files", () => {
    const files = render("standalone", { sceneMode: "starter", ground: "flat", player: "asset:hero" });
    const scene = JSON.parse(fileOf(files, "src/editor.scene.json")) as { markers: { catalogId?: string; kind: string }[] };
    expect(scene.markers.some((marker) => marker.catalogId !== undefined)).toBe(true);
    expect(scene.markers.some((marker) => marker.kind === "goal")).toBe(true);
    expect(fileOf(files, "src/world.ts")).toContain('mode: "flat"');
    expect(fileOf(files, "src/game/models.ts")).toContain('model: "asset:hero"');
    expect(fileOf(render("standalone"), "src/game/models.ts")).toContain('player: libraryModel("human/man-casual")');
  });

  test("templates carry the gameKit-first agent onboarding", () => {
    const files = render("standalone");
    const agents = fileOf(files, "jgengine/AGENTS.md");
    expect(agents).toContain("User-facing first reply is short");
    expect(agents).toContain("dump file trees");
    expect(agents).toContain("@jgengine/core/shell/gameKit.draw");
    expect(agents).toContain("recipes/minimal-game.md");
    expect(agents).toContain("npx jgengine skills -p");
    expect(agents).toContain("--all");
    // Briefed to discover shipped drop-ins before hand-rolling UI/motion.
    expect(agents).toContain("npx jgengine find");
    expect(agents).toContain("check what's already shipped");
    // Every new game is briefed to file engine bugs/gaps upstream instead of burying a workaround.
    expect(agents).toContain("File it upstream");
    expect(agents).toContain("https://github.com/Noisemaker111/jgengine/issues");
    expect(agents).toContain("[BUG]");
    expect(agents).toContain("[FEATURE]");
    // The scaffold briefs agents to reach for bun run drive, never a hand-rolled browser stack.
    expect(agents).toContain("bun run drive");
    expect(agents).toContain("Never hand-roll a Playwright/Puppeteer/CDP script");
    expect(agents).not.toContain("full export surface");
    expect(agents).not.toContain("full game not a slice");
  });

  test("rejects a non-kebab-case id", () => {
    expect(() => gameTemplate({ id: "My Game", name: "My Game", variant: "standalone", engineVersion: "0.8.0" })).toThrow();
  });

  test("a promoted scene is baked in with a test tailored to what it ships", () => {
    const scene = {
      version: 1,
      markers: [
        { id: "player_spawn", kind: "player_spawn", position: { x: 0, y: 0, z: 9 } },
        { id: "prop", kind: "prop", position: { x: 1, y: 0, z: 1 }, catalogId: "rock" },
      ],
    };
    const files = gameTemplate({ id: "probe-game", name: "Probe Game", variant: "standalone", engineVersion: "0.8.0", scene });
    expect(JSON.parse(fileOf(files, "src/editor.scene.json")).markers[0].position.z).toBe(9);
    // No win-goal in this scene → the goal assertion is omitted so the generated test passes.
    expect(fileOf(files, "src/editorLayers.test.ts")).toContain("player_spawn marker the runtime honors");
    expect(fileOf(files, "src/editorLayers.test.ts")).not.toContain("wins on enter");
  });

  test("a promoted scene with a win-goal keeps the goal assertion", () => {
    const scene = {
      version: 1,
      markers: [
        { id: "player_spawn", kind: "player_spawn", position: { x: 0, y: 0, z: 0 } },
        { id: "goal", kind: "goal", position: { x: 0, y: 0, z: -5 }, meta: { on: "enter", action: "win" } },
      ],
    };
    const files = gameTemplate({ id: "probe-game", name: "Probe Game", variant: "standalone", engineVersion: "0.8.0", scene });
    expect(fileOf(files, "src/editorLayers.test.ts")).toContain("wins on enter");
  });

  test("displayNameFromId title-cases", () => {
    expect(displayNameFromId("maze-muncher")).toBe("Maze Muncher");
  });

  test("editorScaffold mounts StandaloneEditor over the node editor host plugin", () => {
    const files = editorScaffold("0.10.0");
    const paths = new Set(files.map((file) => file.path));
    for (const path of ["index.html", "package.json", "vite.config.ts", "src/index.css", "src/main.tsx"]) {
      expect(paths.has(path)).toBe(true);
    }
    expect(fileOf(files, "src/main.tsx")).toContain("StandaloneEditor");
    expect(fileOf(files, "src/main.tsx")).toContain("/__jgengine/manifest");
    expect(fileOf(files, "vite.config.ts")).toContain("editorHostPlugin");
    expect(fileOf(files, "vite.config.ts")).toContain("JG_EDITOR_DIR");
    const pkg = JSON.parse(fileOf(files, "package.json")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies["@jgengine/editor"]).toBe("^0.10.0");
    expect(pkg.dependencies["@jgengine/node"]).toBe("^0.10.0");
  });

  test("folderNameFromTitle dashes spaces and keeps casing", () => {
    expect(folderNameFromTitle("My Game Name")).toBe("My-Game-Name");
    expect(packageIdFromFolder("My-Game-Name")).toBe("my-game-name");
    expect(parseCreateName("My Game Name").displayName).toBe("My Game Name");
  });
});
