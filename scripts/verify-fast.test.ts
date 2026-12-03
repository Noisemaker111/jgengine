import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, spyOn, test } from "bun:test";

import {
  bootsFor,
  CI_ONLY_GATES,
  landingGates,
  verifyPlan,
  commandLineGroups,
  featureRoot,
  MAX_BOOTS,
  changedFiles,
  docReaderTests,
  fastSteps,
  fullSteps,
  gatesFor,
  heavyPaths,
  isRuntimeSource,
  jsonRun,
  junitPassedFiles,
  modelTestFiles,
  opaqueScopes,
  ownTests,
  pureRenames,
  rerunCommand,
  rerunFailing,
  runVerifyFast,
  runtimeReach,
  timedOutFiles,
  timedOutNote,
  workspaceOf,
  workspaces,
  type Plan,
  type Step,
  type Workspace,
} from "./verify-fast";
import { runSteps, type StepResult } from "./stepScheduler";
import { buildImportGraph, specifiers, type ImportGraph } from "./import-graph";
import { matchingShard, walkTestFiles } from "./test-shard";
import { FRAME_GAMES, REPRESENTATIVE_GAME } from "./ci-scope";
import { findCheck, jobChecks } from "./run-stages";

const root = fileURLToPath(new URL("..", import.meta.url));

const fakeWorkspaces: Workspace[] = [
  { dir: "packages/core", checkTypes: true },
  { dir: "packages/shell", checkTypes: true },
  { dir: "apps/dev", checkTypes: false },
];

const ENGINE_PATHS = new Map([
  [
    "",
    [
      { key: "@jgengine/core/*", targets: ["packages/core/src/*"] },
      { key: "@jgengine/shell/*", targets: ["packages/shell/src/*"] },
    ],
  ],
]);

/** A graph over `sources` (path -> text), plus `others` that exist but are not parsed. */
function fixtureGraph(sources: Record<string, string>, others: readonly string[] = []): ImportGraph {
  return buildImportGraph("/repo", [...Object.keys(sources), ...others], { readText: (path) => sources[path] ?? "", tsconfigs: ENGINE_PATHS });
}

const emptyGraph = fixtureGraph({});

const emptyPlan: Plan = { changed: [], deleted: [], typechecks: [], tests: [], gates: [], unattributed: [], fallback: [], suites: [], boots: [], webBuild: false, inputs: {} };

describe("what changed", () => {
  test("full mode plans on a clean checkout and a deletion reaches consumers in fast mode", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verify-fast-clean-"));
    const log = spyOn(console, "log").mockImplementation(() => {});
    const git = (...args: string[]): void => {
      const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", timeout: 10_000 });
      if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
    };
    try {
      for (const path of [".github/workflows", "packages/a/src/old", "packages/b/src", "apps/dev", "apps/web", "apps/desktop", "scripts", "games"]) {
        mkdirSync(join(dir, path), { recursive: true });
      }
      writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "shard: [a]\n");
      writeFileSync(join(dir, "package.json"), '{"workspaces":["packages/*"]}\n');
      for (const name of ["a", "b"]) {
        writeFileSync(join(dir, "packages", name, "package.json"), '{"scripts":{"check-types":"tsgo"}}\n');
      }
      writeFileSync(join(dir, "packages", "a", "src", "old.ts"), "export const value = 1;\n");
      writeFileSync(join(dir, "packages", "a", "src", "old", "index.ts"), "export const value = 2;\n");
      writeFileSync(join(dir, "packages", "a", "src", "gone.ts"), "export const value = 1;\n");
      writeFileSync(join(dir, "packages", "b", "src", "consumer.ts"), 'export { value } from "../../a/src/old";\n');
      writeFileSync(join(dir, "packages", "b", "src", "consumer.test.ts"), 'import { value } from "./consumer";\n');
      writeFileSync(join(dir, "packages", "b", "src", "missing.test.ts"), 'import { value } from "../../a/src/gone.js";\n');
      git("init", "-q");
      git("config", "user.email", "lane@example.test");
      git("config", "user.name", "lane");
      git("add", ".");
      git("commit", "-qm", "base");
      git("branch", "verify-base");
      expect(changedFiles(dir, "HEAD")).toEqual([]);

      expect(await runVerifyFast(["--plan", "--base", "HEAD"], dir)).toBe(0);
      expect(log.mock.calls.flat().join("\n")).toContain("nothing to verify");
      log.mockClear();
      expect(await runVerifyFast(["--full", "--plan", "--base", "HEAD"], dir)).toBe(0);
      expect(log.mock.calls.flat().join("\n")).toContain("step  test shard a");

      rmSync(join(dir, "packages", "a", "src", "old.ts"));
      rmSync(join(dir, "packages", "a", "src", "gone.ts"));
      for (const stage of [[], ["add", "-u"], ["commit", "-qm", "delete provider"]]) {
        if (stage.length > 0) git(...stage);
        log.mockClear();
        expect(await runVerifyFast(["--plan", "--base", "verify-base"], dir)).toBe(0);
        const output = log.mock.calls.flat().join("\n");
        expect(output).toContain("deleted  packages/a/src/old.ts");
        expect(output).toContain("typecheck packages/b");
        expect(output).toContain("packages/b/src/consumer.test.ts");
        expect(output).toContain("packages/b/src/missing.test.ts");
      }
    } finally {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("counts committed, staged, unstaged and untracked paths", () => {
    const dir = join(root, ".scratch", `verify-fast-git-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const git = (...args: string[]): void => {
      const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", timeout: 10_000 });
      if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
    };
    try {
      git("init", "-q");
      git("config", "user.email", "lane@example.test");
      git("config", "user.name", "lane");
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src/committed.ts"), "export const a = 1;\n");
      writeFileSync(join(dir, "src/untouched.ts"), "export const b = 1;\n");
      git("add", ".");
      git("commit", "-qm", "base");
      const base = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8", timeout: 10_000 }).stdout.trim();
      git("branch", "base", base);
      writeFileSync(join(dir, "src/committed.ts"), "export const a = 2;\n");
      writeFileSync(join(dir, "src/untouched.ts"), "export const b = 2;\n");
      git("add", "src/untouched.ts");
      writeFileSync(join(dir, "src/staged.ts"), "export const c = 1;\n");
      git("add", "src/staged.ts");
      writeFileSync(join(dir, "src/untracked.ts"), "export const d = 1;\n");

      expect(changedFiles(dir, "base")).toEqual(["src/committed.ts", "src/staged.ts", "src/untouched.ts", "src/untracked.ts"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a file moved without an edit is a pure rename; a moved and edited one is not", () => {
    const dir = join(root, ".scratch", `verify-fast-rename-${process.pid}-${Date.now()}`);
    mkdirSync(join(dir, "src"), { recursive: true });
    const git = (...args: string[]): void => {
      const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", timeout: 10_000 });
      if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
    };
    try {
      git("init", "-q");
      git("config", "user.email", "lane@example.test");
      git("config", "user.name", "lane");
      const body = Array.from({ length: 20 }, (_, i) => `export const v${i} = ${i};`).join("\n");
      writeFileSync(join(dir, "src/a.ts"), `${body}\n`);
      writeFileSync(join(dir, "src/b.ts"), `${body}\nexport const b = 1;\n`);
      git("add", ".");
      git("commit", "-qm", "base");
      git("branch", "base");
      git("mv", "src/a.ts", "src/moved.ts");
      git("mv", "src/b.ts", "src/edited.ts");
      writeFileSync(join(dir, "src/edited.ts"), `${body}\nexport const b = 2;\n`);
      git("add", ".");
      expect(pureRenames(dir, "base")).toEqual(["src/moved.ts"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("workspace mapping", () => {
  test("picks the deepest workspace that owns the path", () => {
    expect(workspaceOf("packages/core/src/world/terrain.ts", fakeWorkspaces)?.dir).toBe("packages/core");
    expect(workspaceOf("apps/dev/src/main.ts", fakeWorkspaces)?.dir).toBe("apps/dev");
  });

  test("root scripts belong to no workspace, so their typecheck is the repo's own scripts config", () => {
    expect(workspaceOf("scripts/verify-fast.ts", fakeWorkspaces)).toBeNull();
    const plan = verifyPlan({
      changed: ["scripts/verify-fast.ts"],
      testFiles: ["scripts/verify-fast.test.ts"],
      workspaces: fakeWorkspaces,
      graph: emptyGraph,
    });
    expect(plan.typechecks).toEqual(["scripts"]);
  });

  test("an engine change type-checks every package whose program imports it, not only the engine's own", () => {
    const graph = fixtureGraph({
      "packages/shell/src/render/World.tsx": 'import { sample } from "@jgengine/core/world/terrain";',
      "packages/core/src/world/terrain.ts": "export const sample = 1;",
      "packages/core/src/game/loop.ts": "export const tick = 1;",
    });
    const testFiles = ["packages/core/src/a.test.ts"];
    expect(verifyPlan({ changed: ["packages/core/src/world/terrain.ts"], testFiles, workspaces: fakeWorkspaces, graph }).typechecks).toEqual(["packages/core", "packages/shell"]);
    expect(verifyPlan({ changed: ["packages/core/src/game/loop.ts"], testFiles, workspaces: fakeWorkspaces, graph }).typechecks).toEqual(["packages/core"]);
  });

  test("reads the real workspace list and their check-types scripts", () => {
    const real = workspaces(root);
    const core = real.find((workspace) => workspace.dir === "packages/core");
    expect(core?.checkTypes).toBe(true);
    expect(real.map((workspace) => workspace.dir)).toContain("apps/web");
  });
});

describe("specifiers", () => {
  test("reads static, type-only, side-effect, dynamic, re-export and require forms", () => {
    const text = [
      'import { a } from "./static";',
      'import type { B } from "@jgengine/core";',
      'import "./side-effect";',
      'const c = await import("./dynamic");',
      'export * from "./reexport";',
      'export { d } from "./named";',
      'const e = require("./required");',
      "const notAnImport = 'from \"./text\"';",
    ].join("\n");
    expect(specifiers(text)).toEqual([
      "./static",
      "@jgengine/core",
      "./side-effect",
      "./dynamic",
      "./reexport",
      "./named",
      "./required",
    ]);
  });
});

describe("import resolution", () => {
  const graph = buildImportGraph(root, ["packages/shell/src/x.ts", "scripts/x.ts", "packages/core/src/world.ts", "packages/core/src/index.ts", "packages/core/src/world/terrain.ts", "packages/core/src/world/terrain.test.ts"], {
    readText: (path) =>
      ({
        "packages/shell/src/x.ts": 'import { world } from "@jgengine/core/world";\nimport view from "external-view-library";',
        "scripts/x.ts": 'import * as core from "@jgengine/core";',
        "packages/core/src/world/terrain.test.ts": 'import { sample } from "./terrain";',
      })[path] ?? "",
  });

  test("resolves a package subpath through the repo's tsconfig paths", () => {
    expect(graph.imports.get("packages/shell/src/x.ts")).toEqual(["packages/core/src/world.ts"]);
  });

  test("resolves a bare package name to its source entry", () => {
    expect(graph.imports.get("scripts/x.ts")).toEqual(["packages/core/src/index.ts"]);
  });

  test("resolves a relative import beside the importer", () => {
    expect(graph.imports.get("packages/core/src/world/terrain.test.ts")).toEqual(["packages/core/src/world/terrain.ts"]);
  });

  test("ignores a package that is not in the monorepo, and does not call it opaque", () => {
    expect(graph.opaque.has("packages/shell/src/x.ts")).toBe(false);
  });
});

describe("test mapping", () => {
  test("a file's own test is the one named after it", () => {
    const tests = ["packages/core/src/world/terrain.test.ts", "packages/core/src/world/terrain.other.test.ts", "packages/core/src/world/city.test.ts"];
    expect(ownTests("packages/core/src/world/terrain.ts", tests)).toEqual([
      "packages/core/src/world/terrain.test.ts",
      "packages/core/src/world/terrain.other.test.ts",
    ]);
  });

  test("a changed test file is its own test", () => {
    expect(ownTests("scripts/land.test.ts", ["scripts/land.test.ts"])).toEqual(["scripts/land.test.ts"]);
  });

  const tests = ["packages/core/src/world/terrain.test.ts", "packages/core/src/game/loop.test.ts", "packages/shell/src/render/World.test.ts"];

  test("a test whose imports reach the file runs, directly or through other modules; one that does not is left out", () => {
    const graph = fixtureGraph(
      {
        "packages/core/src/world/terrain.test.ts": 'import { sample } from "./terrain";',
        "packages/core/src/game/loop.test.ts": 'import { tick } from "./loop";',
        "packages/shell/src/render/World.test.ts": 'import { World } from "./World";',
        "packages/shell/src/render/World.tsx": 'import { heightAt } from "@jgengine/core/world/heights";',
        "packages/core/src/world/heights.ts": 'export { sample as heightAt } from "./terrain";',
        "packages/core/src/world/terrain.ts": "export const sample = 1;",
        "packages/core/src/game/loop.ts": "export const tick = 1;",
      },
    );
    const plan = verifyPlan({ changed: ["packages/core/src/world/terrain.ts"], testFiles: tests, workspaces: fakeWorkspaces, graph });
    expect(plan.tests).toEqual(["packages/core/src/world/terrain.test.ts", "packages/shell/src/render/World.test.ts"]);
  });

  test("a type-only import is an edge: a changed type can break what imports it", () => {
    const graph = fixtureGraph({
      "packages/shell/src/render/World.test.ts": 'import type { Terrain } from "@jgengine/core/terrain/terrain";',
      "packages/core/src/world/terrain.ts": "export interface Terrain {}",
    });
    const plan = verifyPlan({ changed: ["packages/core/src/world/terrain.ts"], testFiles: tests, workspaces: fakeWorkspaces, graph });
    expect(plan.tests).toContain("packages/shell/src/render/World.test.ts");
  });

  test("an import the graph cannot resolve runs its importer for any change in the scope it names", () => {
    const graph = fixtureGraph({
      "packages/shell/src/render/World.test.ts": 'const mod = await import("@jgengine/core/world/" + name);\nimport { x } from "@jgengine/core/world/missing";',
    });
    expect(opaqueScopes("packages/shell/src/render/World.test.ts", ["@jgengine/core/world/missing", "./gone"], fakeWorkspaces)).toEqual(["packages/core/", "packages/shell/"]);
    expect(verifyPlan({ changed: ["packages/core/src/world/terrain.ts"], testFiles: tests, workspaces: fakeWorkspaces, graph }).tests).toContain("packages/shell/src/render/World.test.ts");
    expect(verifyPlan({ changed: ["apps/dev/src/x.ts"], testFiles: [...tests, "apps/dev/src/x.test.ts"], workspaces: fakeWorkspaces, graph }).tests).not.toContain("packages/shell/src/render/World.test.ts");
  });

  test("a deleted file reaches whatever still imports it", () => {
    const graph = fixtureGraph({ "packages/core/src/world/terrain.test.ts": 'import { sample } from "./terrain";' });
    const plan = verifyPlan({ changed: [], deleted: ["packages/core/src/world/terrain.ts"], testFiles: tests, workspaces: fakeWorkspaces, graph });
    expect(plan.tests).toEqual(["packages/core/src/world/terrain.test.ts"]);
    expect(plan.typechecks).toEqual(["packages/core"]);
  });

  test("the real tree maps a core file to the test beside it", () => {
    const plan = verifyPlan({
      changed: ["packages/core/src/world/terrain.ts"],
      testFiles: ["packages/core/src/world/terrain.test.ts", "packages/core/src/world/city.test.ts"],
      workspaces: fakeWorkspaces,
      graph: emptyGraph,
    });
    expect(plan.tests).toEqual(["packages/core/src/world/terrain.test.ts"]);
    expect(plan.unattributed).toEqual([]);
    expect(plan.typechecks).toEqual(["packages/core"]);
  });
});

describe("reach no import shows (each a PR CI catch from the 7 Nov audit)", () => {
  const testFiles = [
    "scripts/capture.test.ts",
    "scripts/captureCliParity.test.ts",
    "scripts/check-recipes.games.test.ts",
    "packages/core/src/world/terrain.test.ts",
    "packages/core/src/world/city.test.ts",
    "games/scripts/check-suite.test.ts",
    "games/shared/assetTest.test.ts",
    "games/fernwild/src/game.test.ts",
  ];
  const plan = (changed: string[], landing = false) => verifyPlan({ changed, testFiles, workspaces: [...fakeWorkspaces, { dir: "games/fernwild", checkTypes: true }], graph: emptyGraph, landing });

  test("a script change runs the scripts tests that start a process, and a script named in a string reaches its test", () => {
    const graph = fixtureGraph({
      "scripts/captureCliParity.test.ts": 'import { spawnSync } from "node:child_process";\nconst script = join(import.meta.dir, `${tool}-dev.ts`);\nspawnSync(process.execPath, [script]);',
      "scripts/land.test.ts": 'import { spawnSync } from "node:child_process";\nspawnSync("bun", ["scripts/land.ts"]);',
      "scripts/reference/rock.test.ts": 'import { rock } from "./rock";',
      "scripts/shoot-dev.ts": "export {};",
      "scripts/land.ts": "export {};",
      "scripts/reference/rock.ts": "export const rock = 1;",
      "scripts/bench.ts": "export {};",
    });
    const files = ["scripts/captureCliParity.test.ts", "scripts/land.test.ts", "scripts/reference/rock.test.ts"];
    const planned = (changed: string[]) => verifyPlan({ changed, testFiles: files, workspaces: fakeWorkspaces, graph }).tests;
    // Both tests start a process, so any script could be what they run.
    expect(planned(["scripts/bench.ts"])).toEqual(["scripts/captureCliParity.test.ts", "scripts/land.test.ts"]);
    // The template names shoot-dev.ts; the reference test starts nothing and imports neither.
    expect(graph.imports.get("scripts/captureCliParity.test.ts")).toEqual(["scripts/shoot-dev.ts"]);
    expect(graph.imports.get("scripts/land.test.ts")).toEqual(["scripts/land.ts"]);
    expect(planned(["scripts/reference/rock.ts"])).toContain("scripts/reference/rock.test.ts");
    expect(plan(["scripts/capture.ts"]).tests).not.toContain("packages/core/src/world/city.test.ts");
  });

  test("a worker named beside its owner is an edge, so a change to it reaches the owner's tests", () => {
    const graph = fixtureGraph({
      "packages/core/src/plants/pool.ts": 'new Worker(new URL("./growWorker.ts", import.meta.url), { type: "module" });',
      "packages/core/src/plants/pool.test.ts": 'import { pool } from "./pool";',
      "packages/core/src/plants/growWorker.ts": "export {};",
    });
    const planned = verifyPlan({ changed: ["packages/core/src/plants/growWorker.ts"], testFiles: ["packages/core/src/plants/pool.test.ts", "packages/core/src/other.test.ts"], workspaces: fakeWorkspaces, graph });
    expect(planned.tests).toEqual(["packages/core/src/plants/pool.test.ts"]);
    expect(planned.suites).toEqual([]);
  });

  test("prose a test reads by its quoted path runs that test; a same-named file elsewhere does not", () => {
    const sources: Record<string, string> = {
      "scripts/cutlistSurface.test.ts": 'readFileSync(join(root, "README.md"), "utf8")',
      "games/scripts/check-suite.test.ts": "readFileSync(join(gameDir, 'PLAN.md'))",
    };
    const read = (path: string): string => sources[path] ?? "";
    const withReader = [...testFiles, "scripts/cutlistSurface.test.ts"];
    const readers = docReaderTests(["README.md", "games/fernwild/README.md"], withReader, read);
    expect(readers.get("README.md")).toEqual(["scripts/cutlistSurface.test.ts"]);
    expect(readers.has("games/fernwild/README.md")).toBe(false);
    const planned = verifyPlan({ changed: ["README.md"], testFiles: withReader, workspaces: fakeWorkspaces, graph: emptyGraph, docReaders: readers });
    expect(planned.tests).toContain("scripts/cutlistSurface.test.ts");
  });

  test("a package's data file runs that package's suite; its notes do not", () => {
    expect(plan(["packages/core/src/world/materials.json"]).tests).toEqual(expect.arrayContaining(["packages/core/src/world/terrain.test.ts", "packages/core/src/world/city.test.ts"]));
    expect(plan(["packages/core/README.md"]).tests).not.toContain("packages/core/src/world/city.test.ts");
  });

  test("a game change runs the games' own scripts, shared tests and every *.games.test file", () => {
    expect(plan(["games/fernwild/src/game/wolf.ts"]).tests).toEqual(
      expect.arrayContaining(["games/scripts/check-suite.test.ts", "games/shared/assetTest.test.ts", "scripts/check-recipes.games.test.ts"]),
    );
  });

  test("a game's PLAN edit runs no test: no test reads it, and the suite score block it holds is regenerated by gen and lane:close", () => {
    expect(plan(["games/fernwild/PLAN.md"]).tests).toEqual([]);
  });

  test("only --landing builds the site, and only when the change reaches it", () => {
    expect(plan(["packages/core/src/world/terrain.ts"]).webBuild).toBe(false);
    expect(plan(["packages/core/src/world/terrain.ts"], true).webBuild).toBe(true);
    expect(plan(["packages/core/README.md", "packages/core/src/world/terrain.test.ts"], true).webBuild).toBe(false);
    const steps = fastSteps({ ...emptyPlan, webBuild: true }).map((step) => [step.name, step.needs ?? []]);
    expect(steps).toEqual([["web-build", []], ["site-bundles", ["web-build"]]]);
  });
});

describe("measurements", () => {
  const graph = fixtureGraph({
    "packages/core/src/plants/treeEnvelope.measure.test.ts": 'import { grow } from "./growth/grow";\nimport { rng } from "../random/rng";',
    "packages/core/src/plants/growth/grow.test.ts": 'import { grow } from "./grow";',
    "packages/core/src/plants/growth/grow.ts": 'import { rng } from "../../random/rng";',
    "packages/core/src/random/rng.ts": "export const rng = 1;",
  });
  const testFiles = ["packages/core/src/plants/treeEnvelope.measure.test.ts", "packages/core/src/plants/growth/grow.test.ts"];
  const planned = (changed: string[]) => verifyPlan({ changed, testFiles, workspaces: fakeWorkspaces, graph }).tests;

  test("a measurement runs when its own feature changes, and a change elsewhere it imports is held by the feature's small tests", () => {
    expect(planned(["packages/core/src/plants/growth/grow.ts"])).toEqual(testFiles.slice().sort());
    expect(planned(["packages/core/src/random/rng.ts"])).toEqual(["packages/core/src/plants/growth/grow.test.ts"]);
    expect(planned(["tsconfig.base.json"])).toEqual(expect.arrayContaining(testFiles));
  });

  test("a feature is a package's top folder under src, a game, or a reference folder", () => {
    expect(featureRoot("packages/core/src/plants/species/data/treeEnvelope.measure.test.ts")).toBe("packages/core/src/plants/");
    expect(featureRoot("games/brightway-park/src/game/steadyPlayer.measure.test.ts")).toBe("games/brightway-park/");
    expect(featureRoot("scripts/reference/physics/bondedRock.measure.test.ts")).toBe("scripts/reference/physics/");
  });
});

describe("what a test loads when it runs", () => {
  const graph = fixtureGraph({
    "packages/core/src/run/sliced.ts": "export const run = 1;",
    "packages/core/src/ui/view.ts": 'import type { Run } from "../run/sliced"; import data from "./data.json";',
    "packages/core/src/ui/view.test.ts": 'import "./view";',
    "packages/core/src/run/user.test.ts": 'import "./sliced";',
    "packages/core/src/run/unrecorded.test.ts": 'import "./sliced";',
    "packages/core/src/run/spawner.ts": 'const worker = new Worker(new URL("./worker.ts", import.meta.url));',
    "packages/core/src/run/worker.ts": 'import "./sliced";',
    "packages/core/src/run/spawner.test.ts": 'import "./spawner";',
    "scripts/tool.test.ts": 'import "../packages/core/src/run/sliced";',
  }, ["packages/core/src/ui/data.json"]);
  const testFiles = ["packages/core/src/ui/view.test.ts", "packages/core/src/run/user.test.ts", "packages/core/src/run/unrecorded.test.ts", "packages/core/src/run/spawner.test.ts", "scripts/tool.test.ts"];
  const loads = new Map([
    ["packages/core/src/ui/view.test.ts", { files: ["packages/core/src/ui/view.test.ts", "packages/core/src/ui/view.ts"], opaque: false }],
    ["packages/core/src/run/user.test.ts", { files: ["packages/core/src/run/user.test.ts", "packages/core/src/run/sliced.ts"], opaque: false }],
    // It starts a Worker, which the recorder cannot see into.
    ["packages/core/src/run/spawner.test.ts", { files: ["packages/core/src/run/spawner.test.ts", "packages/core/src/run/spawner.ts"], opaque: true }],
    ["scripts/tool.test.ts", { files: ["scripts/tool.test.ts"], opaque: false }],
  ]);

  test("a test whose recorded loads miss every changed file is left out; one with no record keeps its import reach", () => {
    const plan = verifyPlan({ changed: ["packages/core/src/run/sliced.ts"], testFiles, workspaces: fakeWorkspaces, graph, loads });
    expect(plan.tests).toEqual(["packages/core/src/run/spawner.test.ts", "packages/core/src/run/unrecorded.test.ts", "packages/core/src/run/user.test.ts"]);
    expect(verifyPlan({ changed: ["packages/core/src/run/sliced.ts"], testFiles, workspaces: fakeWorkspaces, graph }).tests).toContain("packages/core/src/ui/view.test.ts");
  });

  test("an entity spawn is not a process start; a child_process spawn is, and reaches the script its caller names", () => {
    const spawns = fixtureGraph({
      "packages/core/src/scene/store.ts": "export const store = { spawn(name) {} }; store.spawn('crate'); spawn('crate');",
      "packages/core/src/tools/run.ts": 'import { spawnSync } from "node:child_process"; export const run = (script) => spawnSync("bun", [script]);',
      "packages/core/src/tools/run.test.ts": 'import { run } from "./run"; run("packages/core/src/tools/job.ts");',
      "packages/core/src/tools/job.ts": 'import "./step";',
      "packages/core/src/tools/step.ts": "export {};",
    });
    expect([...spawns.starters]).toEqual(["packages/core/src/tools/run.ts"]);
    expect([...runtimeReach(spawns, ["packages/core/src/tools/run.test.ts", "packages/core/src/tools/run.ts"], true)]).toContain("packages/core/src/tools/step.ts");
    // A record that followed every process the test started already holds what they loaded.
    expect([...runtimeReach(spawns, ["packages/core/src/tools/run.test.ts", "packages/core/src/tools/run.ts"], false)]).not.toContain("packages/core/src/tools/step.ts");
  });

  test("a script change runs a test that starts processes unless its record followed them all and they loaded none of the change", () => {
    const scripts = fixtureGraph({
      "scripts/helper.ts": "export {};",
      "scripts/followed.test.ts": 'import { spawnSync } from "node:child_process"; spawnSync("bun", [script]);',
      "scripts/opaque.test.ts": 'import { spawnSync } from "node:child_process"; spawnSync("bun", [script]);',
      "scripts/unrecorded.test.ts": 'import { spawnSync } from "node:child_process"; spawnSync("bun", [script]);',
    });
    const plan = verifyPlan({
      changed: ["scripts/helper.ts"],
      testFiles: ["scripts/followed.test.ts", "scripts/opaque.test.ts", "scripts/unrecorded.test.ts"],
      workspaces: fakeWorkspaces,
      graph: scripts,
      loads: new Map([
        ["scripts/followed.test.ts", { files: ["scripts/followed.test.ts"], opaque: false }],
        ["scripts/opaque.test.ts", { files: ["scripts/opaque.test.ts"], opaque: true }],
      ]),
    });
    expect(plan.tests).toEqual(["scripts/opaque.test.ts", "scripts/unrecorded.test.ts"]);
  });

  test("an opaque start reaches what the worker it starts imports, and the data files it imports", () => {
    expect([...runtimeReach(graph, ["packages/core/src/run/spawner.ts"], true)]).toContain("packages/core/src/run/sliced.ts");
    expect([...runtimeReach(graph, ["packages/core/src/ui/view.ts"], false)].sort()).toEqual(["packages/core/src/ui/data.json", "packages/core/src/ui/view.ts"]);
  });
});

describe("attribution fails loudly", () => {
  test("a package file no test names runs its package's tests that start a process or worker, the only ones that could load it unseen", () => {
    const graph = fixtureGraph({ "packages/core/src/spawner.test.ts": "const worker = new Worker(entry);" });
    const plan = verifyPlan({
      changed: ["packages/core/src/world/terrain.ts", "packages/core/src/world/unreachable.ts"],
      testFiles: ["packages/core/src/world/terrain.test.ts", "packages/core/src/other.test.ts", "packages/core/src/spawner.test.ts", "packages/ui/src/a.test.ts"],
      workspaces: fakeWorkspaces,
      graph,
    });
    expect(plan.unattributed).toEqual([]);
    expect(plan.suites).toEqual(["packages/core tests that start a process"]);
    expect(plan.tests).toEqual(["packages/core/src/spawner.test.ts", "packages/core/src/world/terrain.test.ts"]);
  });

  test("a root script no test imports runs the scripts tests that start a process", () => {
    const graph = fixtureGraph({ "scripts/spawns.test.ts": 'import { spawnSync } from "node:child_process";\nspawnSync("bun", [script]);', "scripts/other.test.ts": "regex.exec(text);" });
    const plan = verifyPlan({
      changed: ["scripts/species-import/unreachable.ts"],
      testFiles: ["scripts/other.test.ts", "scripts/spawns.test.ts", "packages/core/src/a.test.ts"],
      workspaces: fakeWorkspaces,
      graph,
    });
    expect(plan.tests).toEqual(["scripts/spawns.test.ts"]);
    expect(plan.fallback).toEqual([]);
  });

  test("a change no test can be attributed to runs every test file and type-check: a file under no tested root, a root config, the lockfile", () => {
    const testFiles = ["scripts/other.test.ts", "packages/core/src/a.test.ts"];
    for (const changed of ["apps/nowhere/src/lonely.ts", "tsconfig.base.json", "bun.lock", "package.json", "bunfig.toml"]) {
      const plan = verifyPlan({ changed: [changed], testFiles, workspaces: fakeWorkspaces, graph: emptyGraph });
      expect(plan.fallback, changed).toEqual([changed]);
      expect(plan.tests, changed).toEqual([...testFiles].sort());
      expect(plan.typechecks, changed).toEqual(expect.arrayContaining(["scripts", ...fakeWorkspaces.filter((w) => w.checkTypes).map((w) => w.dir)]));
    }
    expect(verifyPlan({ changed: ["README.md"], testFiles, workspaces: fakeWorkspaces, graph: emptyGraph }).fallback).toEqual([]);
  });

  test("a workspace's own package.json or tsconfig runs that workspace's whole suite", () => {
    const plan = verifyPlan({
      changed: ["packages/core/tsconfig.json"],
      testFiles: ["scripts/other.test.ts", "packages/core/src/a.test.ts"],
      workspaces: fakeWorkspaces,
      graph: emptyGraph,
    });
    expect(plan.tests).toEqual(["packages/core/src/a.test.ts"]);
    expect(plan.suites).toEqual(["packages/core"]);
    expect(plan.fallback).toEqual([]);
  });

  test("a game's README or PLAN edit runs none of its tests and no type-check; a code edit runs its suite and the cross-game ones", () => {
    const workspaces: Workspace[] = [...fakeWorkspaces, { dir: "games/drift", checkTypes: true }];
    const testFiles = ["games/drift/src/a.test.ts", "games/shared/b.test.ts", "scripts/sim.games.test.ts", "packages/core/src/c.test.ts"];
    const prose = verifyPlan({ changed: ["games/drift/README.md", "games/drift/PLAN.md"], testFiles, workspaces, graph: emptyGraph });
    expect(prose.tests).toEqual([]);
    expect(prose.typechecks).toEqual([]);
    const code = verifyPlan({ changed: ["games/drift/src/drive.ts"], testFiles, workspaces, graph: emptyGraph });
    expect(code.tests).toEqual(["games/drift/src/a.test.ts", "games/shared/b.test.ts", "scripts/sim.games.test.ts"]);
    expect(code.typechecks).toEqual(["games/drift"]);
  });

  test("a failed step names the command that reruns only it, without the junit flags of the run", () => {
    expect(rerunCommand({ name: "t", command: ["bun", "test", "--timeout", "20000", "--reporter=junit", "--reporter-outfile=.scratch/x/tests-1.xml", "a.test.ts", "b c.test.ts"] })).toBe(
      'bun test --timeout 20000 a.test.ts "b c.test.ts"',
    );
    expect(rerunCommand({ name: "hud-tokens", command: ["bun", "scripts/check-hud-tokens.ts"] })).toBe("bun scripts/check-hud-tokens.ts");
    const chunk = { name: "test 3 file(s)", command: ["bun", "test", "--timeout", "20000", "a.test.ts", "b.test.ts", "c.test.ts"] };
    expect(rerunFailing(chunk, "b.test.ts:\n(fail) x\n\n 1 fail")).toBe("bun test b.test.ts");
    expect(rerunFailing(chunk, "bun crashed")).toBe("bun test --timeout 20000 a.test.ts b.test.ts c.test.ts");
  });

  test("a step whose every failure is a timeout names its files and stays red, never rerun; any other failure names none", () => {
    // The shapes bun printed on 2026-11-09, a test timeout and a hook timeout in two files.
    const timeouts = [
      "scripts\\land-commit.test.ts:",
      "error: expect(received).toBe(expected)",
      "(fail) a re-close with new -m lines on a clean tree adds them to the note [21507.27ms]",
      "  ^ this test timed out after 20000ms.",
      "",
      "packages\\core\\src\\landform\\evolution\\landscapeEvolution.browser.test.ts:",
      "(fail) (unnamed) [179458.05ms]",
      "  ^ a beforeEach/afterEach hook timed out for this test.",
      "",
      " 127 pass",
      " 2 fail",
    ].join("\n");
    expect(timedOutFiles(timeouts)).toEqual(["scripts/land-commit.test.ts", "packages/core/src/landform/evolution/landscapeEvolution.browser.test.ts"]);
    // One real assertion failure among the timeouts: nothing is rerun, the step stays red.
    const mixed = `${timeouts}\nscripts\\b.test.ts:\nerror: expect(received).toBe(expected)\n(fail) b counts [3.10ms]\n`;
    expect(timedOutFiles(mixed)).toBeNull();
    // A crash with no (fail) line is not a timeout either.
    expect(timedOutFiles("bun crashed")).toBeNull();
    const note = timedOutNote("test 3 file(s)", ["scripts/land-commit.test.ts"]);
    expect(note).toContain("scripts/land-commit.test.ts timed out");
    expect(note).toContain("quarantine it with an issue");
  });

  test("the tests named after the changed files run first, in their own step, so the root cause is never left not run", () => {
    const plan: Plan = {
      ...emptyPlan,
      changed: ["packages/core/src/random/pick.ts"],
      tests: ["packages/core/src/random/pick.test.ts", "packages/core/src/loot/lootGen.test.ts", "packages/core/src/item/affix.test.ts"],
    };
    const steps = fastSteps(plan, { lanes: 2 });
    expect(steps[0]?.name).toBe("test 1 own file(s)");
    expect(steps[0]?.first).toBe(true);
    expect(steps[0]?.command).toContain("packages/core/src/random/pick.test.ts");
    expect(steps.slice(1).flatMap((step) => step.command)).not.toContain("packages/core/src/random/pick.test.ts");
    expect(steps.slice(1).flatMap((step) => step.command)).toContain("packages/core/src/loot/lootGen.test.ts");
  });

  test("tests that read downloaded models wait for those games' models to be linked, so a fresh worktree passes them", () => {
    const model = "games/scrap-signal/src/game/world/scrap-signal.world.test.ts";
    const plain = "packages/core/src/random/pick.test.ts";
    const plan: Plan = { ...emptyPlan, tests: [model, plain] };
    const steps = fastSteps(plan, { lanes: 2, modelTests: new Set([model]) });
    const provision = steps.find((step) => step.name.startsWith("provision models"));
    expect(provision?.command).toEqual(["bun", "games/scripts/provision-assets.ts", "scrap-signal"]);
    const readers = steps.find((step) => step.name === "test 1 file(s) that read downloaded models");
    expect(readers?.needs).toEqual([provision!.name]);
    expect(readers?.command).toContain(model);
    expect(readers?.command).not.toContain(plain);
    const none = fastSteps({ ...emptyPlan, tests: [plain] }, { modelTests: new Set([model]) });
    expect(none.some((step) => step.name.startsWith("provision"))).toBe(false);
  });

  test("a test file that imports the downloaded-model skip is a model test; others are not", () => {
    const sources: Record<string, string> = {
      "games/a/x.test.ts": 'import { modelTest } from "../../shared/assetTest";\n',
      "packages/core/y.test.ts": 'import { expect } from "bun:test";\n',
    };
    expect([...modelTestFiles("/", Object.keys(sources), (path) => sources[path]!)]).toEqual(["games/a/x.test.ts"]);
  });

  test("a pure rename and a demo never need a test", () => {
    const plan = verifyPlan({
      changed: ["scripts/moved.ts", "apps/dev/src/demo/scene.tsx"],
      testFiles: [],
      workspaces: fakeWorkspaces,
      graph: emptyGraph,
      exempt: ["scripts/moved.ts"],
    });
    expect(plan.unattributed).toEqual([]);
    expect(isRuntimeSource("apps/dev/src/demo/scene.tsx")).toBe(false);
  });

  test("docs, data and declarations need no test", () => {
    for (const path of ["changes/lane.md", "scripts/export-manifest.json", "packages/core/src/world/types.d.ts"]) {
      expect(isRuntimeSource(path)).toBe(false);
    }
    expect(isRuntimeSource("scripts/land.ts")).toBe(true);
    expect(isRuntimeSource("packages/core/src/anim/crowdBatch.draw.ts")).toBe(true);
  });
});

describe("static gates", () => {
  test("a package source change pays the artifact and layer gates", () => {
    const gates = gatesFor(["packages/core/src/world/terrain.ts"]);
    expect(gates).toContain("artifacts");
    expect(gates).toContain("artifacts");
    expect(gates).not.toContain("games-sync");
    expect(gatesFor(["packages/jgengine/src/cli/index.ts"])).toContain("games-sync");
  });

  test("an asset-only change still pays the large-file gate", () => {
    expect(gatesFor(["games/fernwild/public/shot.png"])).toContain("large-files");
    expect(landingGates(["apps/dev/public/models/pack/model.glb"])).toContain("large-files");
  });

  test("a game change pays the save-state gate", () => {
    expect(gatesFor(["games/fernwild/src/main.ts"])).toContain("games-save-states");
    expect(gatesFor(["packages/core/src/a.ts"])).not.toContain("games-save-states");
  });

  test("--cheap keeps only the type-checks and gates", () => {
    const plan: Plan = {
      changed: ["packages/core/src/a.ts"],
      deleted: [],
      typechecks: ["packages/core"],
      tests: ["packages/core/src/a.test.ts"],
      gates: ["artifacts"],
      unattributed: [],
      fallback: [],
      suites: [],
      boots: ["harbor-heat"],
      webBuild: true,
      inputs: {},
    };
    expect(fastSteps(plan, { cheap: true }).map((step) => step.name)).toEqual(["typecheck packages/core", "artifacts"]);
    expect(fastSteps(plan).some((step) => step.name.startsWith("test "))).toBe(true);
    // The changed file's own test starts with the type-checks and gates, so the root cause is red first.
    expect(fastSteps(plan).filter((step) => step.first === true).map((step) => step.name)).toEqual(["typecheck packages/core", "test 1 own file(s)", "artifacts"]);
  });

  // A landing that ran a hand-picked subset of what CI runs met each missing check one CI run at a time.
  test("an engine landing runs every quick and types check CI runs, except the ones with a stated reason", () => {
    const landing = landingGates(["packages/core/src/city/cityKind.ts", "packages/ui/src/a.ts", "games/fernwild/src/main.ts", "apps/web/src/a.ts", "registry/x.json"]);
    for (const check of [...jobChecks("quick"), ...jobChecks("types")]) {
      const reason = CI_ONLY_GATES[check.name];
      if (reason === undefined) expect(landing).toContain(check.name);
      else expect(landing).not.toContain(check.name);
    }
    expect(landing).toContain("hud-tokens");
    for (const name of Object.keys(CI_ONLY_GATES)) expect(findCheck(name)).toBeDefined();
  });

  test("a game-only landing runs the game gates and skips the engine ones it cannot reach", () => {
    const landing = landingGates(["games/fernwild/src/main.ts"]);
    for (const gate of ["games-save-states", "game-determinism", "asset-availability"]) {
      expect(landing).toContain(gate);
    }
    for (const gate of ["hud-tokens", "doc-symbols", "release-set", "skill-api", "export-manifest"]) {
      expect(landing).not.toContain(gate);
    }
    // A game can commit a `nul` as easily as the engine can.
    expect(landing).toContain("path-portability");
  });

  test("a check script change reaches every gate, since the rule itself moved", () => {
    expect(landingGates(["scripts/check-hud-tokens.ts"])).toContain("hud-tokens");
  });

  test("a docs-only landing pays only the iteration gates", () => {
    expect(landingGates(["README.md"])).toEqual(gatesFor(["README.md"]));
  });

  test("a lane never pays a generated-file comparison: lane:close regenerates those files when it lands", () => {
    for (const gate of ["export-manifest", "games-ledger", "capabilities", "source-paths"]) {
      expect(gatesFor(["packages/core/src/world/terrain.ts", "games/x/src/a.ts"])).not.toContain(gate);
      expect(landingGates(["packages/core/src/world/terrain.ts", "games/x/src/a.ts"])).not.toContain(gate);
    }
  });

  test("a change that cannot touch the public API does not pay skill-api", () => {
    expect(gatesFor(["scripts/lookArg.ts"])).not.toContain("export-manifest");
    expect(gatesFor([".claude/skills/workflow/SKILL.md"])).not.toContain("skill-api");
  });

  test("a stale generated file names the command that rewrites it, not just the failure", () => {
    const steps = fastSteps({ ...emptyPlan, changed: ["packages/core/src/world/terrain.ts"], gates: ["export-manifest", "skill-api"] });
    const manifest = steps.find((step) => step.name === "export-manifest");
    const skillApi = fastSteps(
      { ...emptyPlan, changed: ["packages/core/src/world/terrain.ts"], gates: ["skill-api"] },
      { skillApi: true },
    ).find((step) => step.name === "skill-api");
    expect(manifest?.fix).toContain("bun run gen");
    expect(manifest?.fix).toContain("scripts/export-manifest.json");
    expect(skillApi?.fix).toContain("bun run gen");
    expect(skillApi?.fix).toContain(".claude/skills/*/api.md");
  });

  test("the inner loop leaves the 21 s generated check out unless --skill-api asks for it", () => {
    const plan: Plan = { ...emptyPlan, changed: ["packages/core/src/world/terrain.ts"], gates: ["artifacts", "export-manifest", "skill-api"] };
    const byDefault = fastSteps(plan).map((step) => step.name);
    expect(byDefault).not.toContain("skill-api");
    expect(byDefault).toContain("export-manifest");
    expect(fastSteps(plan, { skillApi: true }).map((step) => step.name)).toContain("skill-api");
  });
});

describe("commands", () => {
  test("the fast plan typechecks only the owning package and runs only its tests", () => {
    const plan = verifyPlan({
      changed: ["packages/shell/src/world/WorldScene.tsx"],
      testFiles: ["packages/shell/src/world/WorldScene.test.ts"],
      workspaces: fakeWorkspaces,
      graph: emptyGraph,
    });
    const steps = fastSteps(plan, { lanes: 4 });
    expect(steps[0]?.command).toEqual(["bun", "--cwd=packages/shell", "run", "check-types"]);
    expect(steps[1]?.command).toEqual(["bun", "test", "--parallel=4", "--timeout", "20000", "packages/shell/src/world/WorldScene.test.ts"]);
    expect(steps.some((step) => step.command.includes("packages/core"))).toBe(false);
  });

  test("a run that records loads hands every Bun process under the test step the recorder and the folder", () => {
    const [step] = fastSteps({ ...emptyPlan, tests: ["packages/core/src/a.test.ts"] }, { lanes: 4, loadsDir: "/run/loads" });
    expect(step?.env?.["JG_TEST_LOADS"]).toBe("/run/loads");
    expect(step?.env?.["BUN_OPTIONS"]).toEndWith(`--preload=${join(root, "scripts", "test-loads-preload.ts")}`);
  });

  test("the runner spreads the files over its own workers: one command until the command line is full", () => {
    const files = Array.from({ length: 45 }, (_, index) => `packages/core/src/t${String(index).padStart(2, "0")}.test.ts`);
    const steps = fastSteps({ ...emptyPlan, tests: files }, { lanes: 4, timingsFile: ".scratch/t.json" }).filter((step) => step.command[1] === "test");
    expect(steps).toHaveLength(1);
    expect(steps[0]?.command.slice(0, 7)).toEqual(["bun", "test", "--parallel=4", "--timeout", "20000", "--timings=.scratch/t.json", "--update-timings"]);
    expect(steps.flatMap((step) => step.units ?? []).map((unit) => unit.id).sort()).toEqual(files.map((file) => `test:${file}`));
    const many = Array.from({ length: 1200 }, (_, index) => `packages/core/src/some/feature/folder/file${String(index).padStart(4, "0")}.test.ts`);
    const groups = commandLineGroups(many);
    expect(groups.length).toBe(3);
    expect(groups.flat()).toEqual(many);
    for (const group of groups) expect(group.join(" ").length).toBeLessThan(24_000);
  });

  test("a junit report names the files whose own tests all passed, and leaves out the failing ones", () => {
    const xml = [
      '<testsuites name="bun test" tests="4" failures="1">',
      String.raw`<testsuite name="packages\core\src\a.test.ts" file="packages\core\src\a.test.ts" tests="1" failures="0" skipped="0" time="0.1">`,
      '<testsuite name="packages/core/src/b.test.ts" file="packages/core/src/b.test.ts" tests="2" failures="1" skipped="0" time="0.1">',
      '<testsuite name="d" file="packages/core/src/b.test.ts" line="2" tests="2" failures="1" skipped="0" time="0">',
      '<testsuite name="ok" file="packages/core/src/b.test.ts" line="9" tests="1" failures="0" skipped="0" time="0">',
    ].join("\n");
    expect(junitPassedFiles(xml)).toEqual(["packages/core/src/a.test.ts"]);
  });

  test("a unit that passed with the same inputs is left out; one whose inputs changed runs", () => {
    const plan: Plan = {
      ...emptyPlan,
      changed: ["packages/core/src/a.ts"],
      typechecks: ["packages/core"],
      tests: ["packages/core/src/a.test.ts", "packages/core/src/b.test.ts"],
      gates: ["artifacts"],
      boots: ["harbor-heat"],
      inputs: { "test:packages/core/src/a.test.ts": ["packages/core/src/a.ts"], "test:packages/core/src/b.test.ts": [] },
    };
    const passed = new Set(["test:packages/core/src/b.test.ts", "gate:artifacts", "boot:harbor-heat", "reopen:harbor-heat", "load:harbor-heat"]);
    const steps = fastSteps(plan, { fresh: (unit) => passed.has(unit) });
    expect(steps.map((step) => step.name)).toEqual(["typecheck packages/core", "test 1 own file(s)"]);
    expect(steps[1]?.command.slice(5)).toEqual(["packages/core/src/a.test.ts"]);
    expect(steps[1]?.units).toEqual([{ id: "test:packages/core/src/a.test.ts", inputs: ["packages/core/src/a.ts"] }]);
  });

  test("a unit's inputs are the files that decide it: its import closure, its workspace's data, the root configs; a repo script's test reads the whole tree", () => {
    const graph = fixtureGraph(
      {
        "packages/shell/src/World.test.ts": 'import { World } from "./World";',
        "packages/shell/src/World.tsx": 'import { sample } from "@jgengine/core/terrain";',
        "packages/core/src/terrain.ts": "export const sample = 1;",
        "packages/core/src/loop.ts": "export const tick = 1;",
        "scripts/x.test.ts": 'import { tick } from "../packages/core/src/loop";',
      },
      ["packages/shell/src/scene.json", "packages/core/src/data.json", "bun.lock"],
    );
    const plan = verifyPlan({
      changed: ["packages/core/src/terrain.ts", "packages/core/src/loop.ts"],
      testFiles: ["packages/shell/src/World.test.ts", "scripts/x.test.ts"],
      workspaces: fakeWorkspaces,
      graph,
    });
    expect(plan.inputs["test:packages/shell/src/World.test.ts"]).toEqual([
      "bun.lock",
      "packages/core/src/terrain.ts",
      "packages/shell/src/World.test.ts",
      "packages/shell/src/World.tsx",
      "packages/shell/src/scene.json",
    ]);
    expect(plan.inputs["typecheck:packages/core"]).toEqual(["bun.lock", "packages/core/src/data.json", "packages/core/src/loop.ts", "packages/core/src/terrain.ts"]);
    expect(plan.inputs["test:scripts/x.test.ts"]).toEqual(["*"]);
  });

  test("--full runs the quick job, the types job, every test shard and the other jobs", async () => {
    const steps = await fullSteps(root, ["README.md"]);
    const names = steps.map((step) => step.name);
    for (const name of ["artifacts", "build", "export-manifest", "types (type-shard)", "web-build"]) {
      expect(names).toContain(name);
    }
    for (const shard of ["a", "b", "c", "d", "e", "f", "g", "h"]) expect(names).toContain(`test shard ${shard}`);
    expect(names.filter((name) => name.startsWith("test shard i"))).toHaveLength(2);
    expect(names.some((name) => name.startsWith("smoke "))).toBe(false);
  });

  test("the Windows suite is not repeated: the shard that covers its files runs on this machine", async () => {
    const files = walkTestFiles(root, ["packages/jgengine/src"]);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(matchingShard(file)).not.toBeNull();
    const steps = await fullSteps(root, ["README.md"]);
    expect(steps.some((step) => step.name.startsWith("windows-tests"))).toBe(false);
  });

  test("the split shard covers every file its CI step covers, exactly once", async () => {
    const steps = await fullSteps(root, ["README.md"]);
    const listed = steps
      .filter((step) => step.name.startsWith("test shard i"))
      .flatMap((step) => step.command.slice(4));
    const shardFiles = spawnSync("bun", ["scripts/test-shard.ts", "--print", "i"], { cwd: root, encoding: "utf8", timeout: 60_000 }).stdout;
    expect(listed.sort()).toEqual(
      shardFiles.split("\n").map((line) => line.trim()).filter(Boolean).sort(),
    );
  });

  test("--full adds the smoke games only for a path that can reach them", async () => {
    expect(heavyPaths(root).test("packages/core/src/anim/crowdBatch.draw.ts")).toBe(true);
    expect(heavyPaths(root).test("scripts/lookArg.ts")).toBe(false);
    const steps = await fullSteps(root, ["packages/core/src/anim/crowdBatch.draw.ts"]);
    expect(steps.some((step) => step.name.startsWith("smoke "))).toBe(true);
  });

  test("every browser step is marked, so one dev server is booted for all of them", async () => {
    const steps = await fullSteps(root, ["packages/core/src/render/frame.ts"]);
    const browser = steps.filter((step) => step.browser === true).map((step) => step.name);
    expect(browser.filter((name) => name.startsWith("smoke "))).toHaveLength(4);
    expect(browser).toHaveLength(4);
  });

  test("the heaviest runnable step starts first, so the longest one does not end the run", async () => {
    const steps = await fullSteps(root, ["packages/core/src/render/frame.ts"]);
    const heaviest = steps.reduce((slowest, step) => ((step.cost ?? 1) > (slowest.cost ?? 1) ? step : slowest));
    expect(heaviest.name.startsWith("test shard")).toBe(true);
    for (const name of ["build", "test shard d", "types (type-shard)"]) {
      expect(steps.find((step) => step.name === name)?.cost).toBeGreaterThan(1);
    }
  });

  test("full verification scans source artifacts before build and runs types and dist readers after build", async () => {
    const steps = await fullSteps(root, ["README.md"]);
    const byName = new Map(steps.map((step) => [step.name, step]));
    expect(byName.get("artifacts")?.needs).toBeUndefined();
    expect(byName.get("build")?.needs).toEqual(["artifacts"]);
    expect(byName.get("types (type-shard)")?.needs).toEqual(["build"]);
    expect(byName.get("skill-api")?.needs).toEqual(["build"]);
    expect(byName.get("export-manifest")?.needs).toEqual(["build"]);
    const shardHalves = steps.filter((step) => step.name.startsWith("test shard i"));
    for (const step of shardHalves) expect(step.needs).toEqual(["build"]);
  });
});

describe("parallel steps", () => {
  const done = (name: string, ok = true): StepResult => ({ name, ok, ms: 0, output: "" });
  const step = (name: string, needs?: string[]): Step => ({ name, command: ["noop"], ...(needs === undefined ? {} : { needs }) });

  test("never runs more than the jobs it was given, and still runs every step", async () => {
    const steps = Array.from({ length: 9 }, (_unused, index) => step(`s${index}`));
    let inFlight = 0;
    let peak = 0;
    const results = await runSteps(steps, 3, async (entry) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;
      return done(entry.name);
    });
    expect(peak).toBe(3);
    expect(results.map((result) => result.name)).toEqual(steps.map((entry) => entry.name));
    expect(results.every((result) => result.ok)).toBe(true);
  });

  test("a lane waits on the prerequisite that is still running, not one that already finished", async () => {
    const steps = [step("done-first"), step("slow"), step("after", ["done-first", "slow"])];
    const results = await runSteps(steps, 2, async (entry) => {
      await new Promise((resolve) => setTimeout(resolve, entry.name === "slow" ? 30 : 1));
      return done(entry.name);
    });
    expect(results.map((result) => result.name)).toEqual(["done-first", "slow", "after"]);
  });

  test("a step starts only once what it needs finished, whatever order they are declared in", async () => {
    const order: string[] = [];
    const steps = [step("manifest", ["build"]), step("types"), step("build", ["tests"]), step("tests")];
    const results = await runSteps(steps, 2, async (entry) => {
      order.push(entry.name);
      return done(entry.name);
    });
    expect(order.slice(0, 2).sort()).toEqual(["tests", "types"]);
    expect(order).toHaveLength(4);
    expect(order.indexOf("build")).toBeLessThan(order.indexOf("manifest"));
    expect(order.indexOf("tests")).toBeLessThan(order.indexOf("build"));
    expect(results.map((result) => result.name)).toEqual(["manifest", "types", "build", "tests"]);
  });

  test("a dependent waits for its prerequisite to finish, not merely to start", async () => {
    const log: string[] = [];
    const steps = [step("slow"), step("after", ["slow"]), step("third", ["after"])];
    await runSteps(steps, 4, async (entry) => {
      log.push(`start ${entry.name}`);
      await new Promise((resolve) => setTimeout(resolve, entry.name === "slow" ? 40 : 5));
      log.push(`end ${entry.name}`);
      return done(entry.name);
    });
    expect(log).toEqual(["start slow", "end slow", "start after", "end after", "start third", "end third"]);
  });

  test("a dependency loop or a need that is not a step fails loudly instead of waiting forever", async () => {
    await expect(runSteps([step("a", ["ghost"])], 1, async (entry) => done(entry.name))).rejects.toThrow(
      /a needs ghost, which is not a step/,
    );
  });

  test("a step whose prerequisite failed is reported failed and never run", async () => {
    const ran: string[] = [];
    const results = await runSteps([step("tests"), step("build", ["tests"])], 2, async (entry) => {
      ran.push(entry.name);
      return done(entry.name, entry.name !== "tests");
    });
    expect(ran).toEqual(["tests"]);
    expect(results[1]).toMatchObject({ name: "build", ok: false, blockedBy: ["tests"] });
  });

  test("a failure is reported by name, and its neighbours still finish", async () => {
    const results = await runSteps([step("a"), step("b"), step("c")], 3, async (entry) => done(entry.name, entry.name !== "b"));
    expect(results.filter((result) => !result.ok).map((result) => result.name)).toEqual(["b"]);
    expect(results.filter((result) => result.ok).map((result) => result.name)).toEqual(["a", "c"]);
  });

  test("the heaviest runnable step is taken first, and its dependants still wait", async () => {
    const order: string[] = [];
    const steps: Step[] = [
      { name: "cheap", command: ["noop"], cost: 1 },
      { name: "expensive", command: ["noop"], cost: 90 },
      { name: "after-cheap", command: ["noop"], needs: ["cheap"], cost: 50 },
    ];
    await runSteps(steps, 2, async (entry) => {
      order.push(entry.name);
      return done(entry.name);
    });
    expect(order).toEqual(["expensive", "cheap", "after-cheap"]);
  });

  test("an exclusive step runs with nothing else in flight, and its neighbours continue after", async () => {
    let inFlight = 0;
    let duringExclusive = 0;
    const steps = [step("long-a"), { ...step("measured"), exclusive: true }, step("long-b")];
    await runSteps(steps, 3, async (entry) => {
      inFlight += 1;
      if (entry.exclusive === true) duringExclusive = inFlight;
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return done(entry.name);
    });
    expect(duringExclusive).toBe(1);
  });
});

describe("--json", () => {
  const drive = async (
    results: Record<string, { ok: boolean; ms: number; output?: string }>,
  ): Promise<{ code: number; stdout: string[]; stderr: string[] }> => {
    const steps = Object.keys(results).map((name) => ({ name, command: ["bun", "run", name] }));
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await jsonRun(steps, {
      run: async (step) => ({
        ok: results[step.name]!.ok,
        ms: results[step.name]!.ms,
        output: results[step.name]!.output ?? "",
      }),
      out: (line) => stdout.push(line),
      err: (line) => stderr.push(line),
    });
    return { code, stdout, stderr };
  };

  test("a passing fixture prints one document and exits 0", async () => {
    const { code, stdout } = await drive({
      "typecheck packages/core": { ok: true, ms: 1200 },
      "artifacts": { ok: true, ms: 30 },
    });
    expect(code).toBe(0);
    expect(stdout).toHaveLength(1);
    const document = JSON.parse(stdout[0]!);
    expect(Object.keys(document).sort()).toEqual(["checks", "ms", "ok"]);
    expect(document.ok).toBe(true);
    expect(typeof document.ms).toBe("number");
    expect(document.ms).toBeGreaterThanOrEqual(0);
    expect(document.checks).toEqual([
      { name: "typecheck packages/core", ok: true, ms: 1200 },
      { name: "artifacts", ok: true, ms: 30 },
    ]);
  });

  test("a failing fixture names the check, keeps stdout to one document and exits 1", async () => {
    const { code, stdout, stderr } = await drive({
      "artifacts": { ok: true, ms: 30 },
      "changelog": { ok: false, ms: 40, output: "missing entry for packages/core" },
    });
    expect(code).toBe(1);
    expect(stdout).toHaveLength(1);
    const document = JSON.parse(stdout[0]!);
    expect(document.ok).toBe(false);
    expect(document.checks).toEqual([
      { name: "artifacts", ok: true, ms: 30 },
      { name: "changelog", ok: false, ms: 40 },
    ]);
    expect(stderr).toEqual(["missing entry for packages/core"]);
  });
});


describe("--json", () => {
  const drive = async (
    results: Record<string, { ok: boolean; ms: number; output?: string }>,
  ): Promise<{ code: number; stdout: string[]; stderr: string[] }> => {
    const steps = Object.keys(results).map((name) => ({ name, command: ["bun", "run", name] }));
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await jsonRun(steps, {
      run: async (step) => ({
        ok: results[step.name]!.ok,
        ms: results[step.name]!.ms,
        output: results[step.name]!.output ?? "",
      }),
      out: (line) => stdout.push(line),
      err: (line) => stderr.push(line),
    });
    return { code, stdout, stderr };
  };

  test("a passing fixture prints one document and exits 0", async () => {
    const { code, stdout } = await drive({
      "typecheck packages/core": { ok: true, ms: 1200 },
      "artifacts": { ok: true, ms: 30 },
    });
    expect(code).toBe(0);
    expect(stdout).toHaveLength(1);
    const document = JSON.parse(stdout[0]!);
    expect(Object.keys(document).sort()).toEqual(["checks", "ms", "ok"]);
    expect(document.ok).toBe(true);
    expect(typeof document.ms).toBe("number");
    expect(document.ms).toBeGreaterThanOrEqual(0);
    expect(document.checks).toEqual([
      { name: "typecheck packages/core", ok: true, ms: 1200 },
      { name: "artifacts", ok: true, ms: 30 },
    ]);
  });

  test("a failing fixture names the check, keeps stdout to one document and exits 1", async () => {
    const { code, stdout, stderr } = await drive({
      "artifacts": { ok: true, ms: 30 },
      "changelog": { ok: false, ms: 40, output: "missing entry for packages/core" },
    });
    expect(code).toBe(1);
    expect(stdout).toHaveLength(1);
    const document = JSON.parse(stdout[0]!);
    expect(document.ok).toBe(false);
    expect(document.checks).toEqual([
      { name: "artifacts", ok: true, ms: 30 },
      { name: "changelog", ok: false, ms: 40 },
    ]);
    expect(stderr).toEqual(["missing entry for packages/core"]);
  });
});

describe("local boots", () => {
  test("a game's own change boots that game; an engine change a game draws boots the representative; a test or doc boots none", () => {
    expect(bootsFor(["games/scrap-signal/src/game/world.ts"])).toEqual(["scrap-signal"]);
    expect(bootsFor(["games/scrap-signal/src/game/world.test.ts"])).toEqual([]);
    expect(bootsFor(["README.md"])).toEqual([]);
    expect(bootsFor(["packages/core/src/model/modelLoad.draw.ts"])).toEqual([REPRESENTATIVE_GAME]);
    expect(bootsFor(["games/a/src/x.ts", "games/b/src/x.ts", "games/c/src/x.ts"])).toHaveLength(MAX_BOOTS);
  });

  test("an engine change boots a game its import graph reaches, the representative first, and none when no game imports it", () => {
    const changed = ["packages/core/src/model/modelLoad.draw.ts"];
    const reaches = (...files: string[]): Set<string> => new Set([...changed, ...files]);
    expect(bootsFor(changed, reaches(`games/${REPRESENTATIVE_GAME}/src/main.tsx`, "games/odd-orbit/src/main.tsx"))).toEqual([REPRESENTATIVE_GAME]);
    const firstFrameGame = FRAME_GAMES.find((game) => game === "odd-orbit" || game === "llmville");
    if (firstFrameGame === undefined) throw new Error("the boot fixture games must be registered");
    expect(bootsFor(changed, reaches("games/odd-orbit/src/main.tsx", "games/llmville/src/main.tsx"))).toEqual([firstFrameGame]);
    expect(bootsFor(changed, reaches("games/llmville/src/main.tsx"))).toEqual(["llmville"]);
    expect(bootsFor(changed, reaches("packages/shell/src/other.ts", "games/scripts/check.ts"))).toEqual([]);
    // A heavy path no import shows (a lockfile, a workflow) still boots the representative.
    expect(bootsFor(["bun.lock"], new Set(["bun.lock"]))).toEqual([REPRESENTATIVE_GAME]);
  });

  test("a boot links the packs from the shared store first, then probes the running page and reopens the game", () => {
    const steps = fastSteps({ ...emptyPlan, boots: ["scrap-signal"] });
    expect(steps.map((step) => step.command.join(" "))).toEqual([
      "bun games/scripts/provision-assets.ts scrap-signal",
      "bun games/scripts/capabilities-probe.ts scrap-signal",
      "bun games/scripts/reopen.ts scrap-signal",
    ]);
    expect(steps[1]?.needs).toEqual(["provision scrap-signal"]);
    expect(steps[2]?.needs).toEqual(["provision scrap-signal"]);
    // The boot runs beside the tests: its deadline waits out a busy page instead of the suite.
    const withTests = fastSteps({ ...emptyPlan, tests: ["a.test.ts"], boots: ["scrap-signal"] });
    expect(withTests.find((step) => step.name === "boot probe scrap-signal")?.needs).toEqual(["provision scrap-signal"]);
  });

  test("a boot that already passed with the same inputs is skipped, provision and all", () => {
    const plan = { ...emptyPlan, boots: ["scrap-signal"], inputs: { "boot:scrap-signal": ["games/scrap-signal/src/main.tsx"] } };
    expect(fastSteps(plan, { fresh: (id) => id === "boot:scrap-signal" || id === "reopen:scrap-signal" })).toEqual([]);
  });
});
