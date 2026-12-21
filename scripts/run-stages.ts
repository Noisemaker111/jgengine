import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";

import { digestLines, writeStepLog } from "./failure-digest";
import { fileURLToPath } from "node:url";
import { printHelpIfAsked, renderUsage, type Usage } from "./script-help";
import { SUITE_SCORE_END, SUITE_SCORE_START } from "./suite-score-block";
import { runSteps } from "./stepScheduler";

/**
 * The one home of every repository check and every generator: `bun run check [<name>...]` and
 * `bun run gen [<target>...]` read the tables below, and CI, `verify:fast` and the type-shard job
 * read the same tables, so a check exists in one place and is run by one name.
 *
 * Every selected stage runs unless a stage it explicitly `needs` failed, and the run ends with one
 * consolidated verdict listing all failures. A skipped stage is reported as skipped, never as
 * passing — an unrun check must not read as green.
 */
export interface Stage {
  /** Stage id: the check or gen target name. */
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  /**
   * Stage ids whose success this stage's result depends on. A stage whose
   * prerequisite failed is skipped, because running it would only produce
   * derivative noise (type errors from a dist that never got built).
   */
  readonly needs?: readonly string[] | undefined;
  /** The command that re-runs this stage alone. */
  readonly rerun?: string;
  /**
   * The command that *resolves* this failure, when re-running the check is not the fix. A drifted
   * generated artifact is the case that matters: re-running the check proves the drift again, it
   * does not regenerate anything.
   */
  readonly fix?: string | undefined;
}

/** The CI jobs a check runs in; a check in none runs only from `bun run check`. */
export type CheckJob = "types" | "quick" | "games";

export interface CheckDef {
  /** `bun run check <name>`. */
  readonly name: string;
  /** Repo-relative script the check runs with bun. */
  readonly script: string;
  readonly args?: readonly string[];
  readonly jobs: readonly CheckJob[];
  /** Reads a built `dist`: `bun run check` with no names builds first. */
  readonly needsBuild?: boolean;
  /** Fails on a committed artifact that drifted from its generator; `bun run gen` fixes it. */
  readonly generated?: boolean;
  /** Reads the in-repo games, so the publish run (`--sdk`) leaves it to CI. */
  readonly games?: boolean;
  /** Needs arguments only CI has (a PR body), so it runs only when named. */
  readonly named?: boolean;
  /**
   * The repository paths whose change can move this check's verdict, as prefixes. A diff that
   * touches none of them (nor a tooling path, which reaches every row) skips the check, and its
   * cached pass is keyed on these files alone. Omitted: it reads the whole tree.
   */
  readonly reads?: readonly string[];
  /** Never reads a test file (`*.test.ts(x)`): a change to tests alone neither reaches it nor stales its cached pass. */
  readonly skipsTests?: boolean;
}

/**
 * What the game suite score reads: the suite catalog and scorer, the shared reader, and each game's
 * declarations, committed report and the README and PLAN it writes into. A game's own source never
 * moves its score without its report changing too.
 */
const GAME_SUITE_READS: readonly string[] = (() => {
  const gamesDir = join(fileURLToPath(new URL("..", import.meta.url)), "games");
  const games = existsSync(gamesDir) ? readdirSync(gamesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) : [];
  const perGame = games.flatMap((game) => ["jgengine.json", "proofs/suite-report.json", "README.md", "PLAN.md"].map((file) => `games/${game}/${file}`));
  return ["packages/core/src/suite/", "games/shared/suiteReport.ts", "scripts/gen-game-suite.ts", ...perGame];
})();

const EDITOR_STYLE_READS = ["packages/editor/", "packages/core/src/", "bun.lock"];

export const CHECKS: readonly CheckDef[] = [
  { name: "artifacts", script: "scripts/check-no-src-artifacts.ts", jobs: ["types", "quick"], generated: true, reads: ["packages/"] },
  { name: "release-set", script: "scripts/check-release-set.ts", jobs: ["types"], reads: ["packages/"] },
  { name: "skill-api", script: "scripts/gen-skill-api.ts", args: ["--check"], jobs: ["types", "quick"], needsBuild: true, generated: true, reads: ["packages/", ".claude/"], skipsTests: true },
  { name: "game-determinism", script: "scripts/check-game-determinism.ts", jobs: ["types"], games: true, reads: ["games/"] },
  { name: "capabilities", script: "scripts/gen-capability-index.ts", args: ["--check"], jobs: ["types"], generated: true, reads: ["packages/", ".claude/"], skipsTests: true },
  { name: "asset-availability", script: "scripts/checkAssetAvailability.ts", jobs: ["types"], games: true, reads: ["games/", "apps/dev/public/"] },
  { name: "pack-texture-layout", script: "scripts/check-pack-texture-layout.ts", jobs: ["types"], reads: ["apps/"] },
  { name: "recipes", script: "scripts/check-recipes.ts", jobs: ["types"], reads: [".claude/", "games/"] },
  { name: "doc-symbols", script: "scripts/check-doc-symbols.ts", jobs: ["types"], reads: [".claude/", "apps/", "packages/"], skipsTests: true },
  { name: "hud-tokens", script: "scripts/check-hud-tokens.ts", jobs: ["types"], reads: ["packages/core/src/ui/", "registry/"] },
  { name: "source-paths", script: "scripts/sourcePaths.ts", args: ["--check"], jobs: ["types"], generated: true, reads: ["packages/", "apps/", "examples/", "registry/", "games/llmville/packages/"] },
  { name: "editor-styles", script: "packages/editor/scripts/styles.ts", args: ["--check"], jobs: ["types"], generated: true, reads: EDITOR_STYLE_READS, skipsTests: true },
  // Reads the whole tree: a file named `nul` anywhere breaks every Windows checkout.
  { name: "path-portability", script: "scripts/check-path-portability.ts", jobs: ["types"] },
  // Reads the whole tree: every clone pays for every big blob ever committed.
  { name: "large-files", script: "scripts/check-large-files.ts", jobs: ["types"] },
  // Three real tools; docs/architecture.md says what each one holds and where a finding's fix lives.
  // lint: imports point down the package order, UI imports the engine runtime (not React), no unused code.
  { name: "lint", script: "node_modules/oxlint/bin/oxlint", jobs: ["types"], reads: [".oxlintrc.json", "packages/", "games/", "apps/", "registry/", "examples/"] },
  // unused: files nothing imports, exports nothing uses, dependencies nothing loads.
  { name: "unused", script: "node_modules/knip/bin/knip.js", args: ["--no-progress", "--no-config-hints", "--cache"], jobs: ["types"], reads: ["knip.json", "packages/", "games/", "apps/", "registry/", "examples/", ".claude/hooks/"] },
  // copies: the same 200 tokens in two places.
  { name: "copies", script: "node_modules/jscpd/run-jscpd.js", jobs: ["types"], reads: [".jscpd.json", "packages/", "games/", "apps/", "examples/"], skipsTests: true },
  { name: "types", script: "scripts/check-types-all.ts", jobs: ["types"] },
  // bundle-budget: each app-facing entry (scene view, scene document) stays under its gzip budget.
  { name: "bundle-budget", script: "scripts/check-bundle-budget.ts", jobs: ["quick"], reads: ["packages/core/src/"], skipsTests: true },
  { name: "export-manifest", script: "scripts/gen-export-manifest.ts", args: ["--check"], jobs: ["quick"], needsBuild: true, generated: true, reads: ["packages/"], skipsTests: true },
  { name: "games-save-states", script: "games/scripts/check-save-states.ts", jobs: ["games"], games: true, reads: ["games/"] },
  { name: "games-ledger", script: "games/scripts/capabilities-sync.ts", args: ["--check"], jobs: ["games"], games: true, generated: true, reads: ["packages/"], skipsTests: true },
  { name: "games-sync", script: "packages/jgengine/src/cli/index.ts", args: ["sync", "--check"], jobs: ["games"], games: true, reads: ["games/", "packages/jgengine/"] },
  { name: "games-suite-score", script: "scripts/gen-game-suite.ts", args: ["--check"], jobs: ["games"], games: true, generated: true, reads: GAME_SUITE_READS },
  { name: "games-glb-textures", script: "games/scripts/check-glb-textures.ts", jobs: [], games: true, reads: ["games/"] },
  { name: "version", script: "scripts/set-version.ts", args: ["--check"], jobs: [], reads: ["packages/"] },
  // Draws on this PC's GPU in headless Chrome, so no CI job runs it.
  { name: "postfx-exact", script: "scripts/check-postfx-exact.ts", jobs: [], reads: ["packages/core/src/postfx/"] },
  // Reads the site build, so CI's web-build job runs it after `bun --cwd=apps/web run build`.
  { name: "site-bundles", script: "scripts/check-site-assets.ts", args: ["--bundles"], jobs: [], games: true, skipsTests: true, reads: ["apps/", "packages/", "games/"] },
];

/**
 * Paths every row reads: the toolchain, the compiler settings and the check scripts themselves. A
 * change here can move any verdict, so it runs every check and generator.
 */
const TOOLING_PATHS: readonly string[] = [
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "tsconfig.base.json",
  "tsconfig.json",
  "scripts/",
  "games/scripts/",
  ".github/",
];

/** True when `path` is `prefix` itself or sits under it. */
function under(path: string, prefix: string): boolean {
  return prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix;
}

/** What a check or generator row says about the files it reads. */
export interface ReadsRow {
  readonly reads?: readonly string[] | undefined;
  readonly skipsTests?: boolean | undefined;
}

const TEST_FILE = /\.test\.tsx?$/;

/** True when a change to `path` can move `row` (no `reads`: the whole tree). */
export function readsPath(row: ReadsRow, path: string): boolean {
  if (row.skipsTests === true && TEST_FILE.test(path)) return false;
  if (row.reads === undefined) return true;
  return TOOLING_PATHS.some((prefix) => under(path, prefix)) || row.reads.some((prefix) => under(path, prefix));
}

/** True when any changed path can move this row. */
export function reachedBy(row: ReadsRow, changed: readonly string[]): boolean {
  return changed.some((path) => readsPath(row, path));
}

export function findCheck(name: string): CheckDef | undefined {
  return CHECKS.find((check) => check.name === name);
}

/** The command line a check runs, as an argv. */
export function checkCommand(check: CheckDef): string[] {
  return ["bun", check.script, ...(check.args ?? [])];
}

const ENSURE_READY: Stage = {
  name: "ensure-ready",
  command: "bun",
  args: ["scripts/ensure-ready.ts", "--install-only"],
  rerun: "bun scripts/ensure-ready.ts --install-only",
};
// The build skips itself when dist was built from these exact sources (scripts/build-fingerprint.ts):
// core's build deletes and recompiles dist, and every `bun run check` paid it on an unchanged tree.
const BUILD: Stage = { name: "build", command: "bun", args: ["scripts/build-fingerprint.ts"], needs: ["ensure-ready"], rerun: "bun run build" };

function checkStage(check: CheckDef, withBuild: boolean): Stage {
  const [command, ...args] = checkCommand(check);
  return {
    name: check.name,
    command: command!,
    args,
    needs: withBuild && check.needsBuild === true ? ["ensure-ready", "build"] : ["ensure-ready"],
    rerun: `bun run check ${check.name}`,
    fix: check.generated === true ? "bun run gen" : undefined,
  };
}

/** The stages for a set of checks; `withBuild` puts a build in front of the ones that read `dist`. */
export function checkPlan(checks: readonly CheckDef[], withBuild: boolean): Stage[] {
  const build = withBuild && checks.some((check) => check.needsBuild === true);
  return [ENSURE_READY, ...(build ? [BUILD] : []), ...checks.map((check) => checkStage(check, build))];
}

/** The checks one CI job runs, in table order. */
export function jobChecks(job: CheckJob): CheckDef[] {
  return CHECKS.filter((check) => check.jobs.includes(job) && check.named !== true);
}

/** `bun run check` with no names: every check except the ones that need CI's arguments. */
export const ALL_CHECKS: readonly CheckDef[] = CHECKS.filter((check) => check.named !== true);
/** `bun run check --sdk`: the type-check job without the game checks CI already ran on the commit. */
export const SDK_CHECKS: readonly CheckDef[] = jobChecks("types").filter((check) => check.games !== true);

export interface GenTarget {
  readonly name: string;
  readonly script: string;
  /** Runs after these targets: barrels first, since every later generator reads the export surface. */
  readonly after?: readonly string[];
  /**
   * The committed files this generator owns outright. A rebase conflict in one is no conflict: land
   * and lane:close take the base's copy and rerun `bun run gen` (`scripts/generated-rebase.ts`).
   * A file people also edit by hand (a tsconfig, a source file's `@skill` tag) is not listed.
   */
  readonly outputs?: readonly RegExp[];
  /**
   * Marked blocks this generator owns inside files people otherwise write by hand. A rebase conflict
   * that lies wholly inside such a block takes the base's block and is regenerated, as for `outputs`.
   */
  readonly blocks?: readonly GeneratedBlock[];
  /** The repository paths it reads, as `CheckDef.reads`: a diff that reaches none leaves its files as they are. */
  readonly reads?: readonly string[];
  /** As `CheckDef.skipsTests`. */
  readonly skipsTests?: boolean;
}

/**
 * Every committed derived artifact, regenerated in dependency order by one command. Every
 * generator reads package source, so no build runs first.
 */
/** A generator's marked block inside the files `paths` matches: the text from `start` to `end`, both included. */
export interface GeneratedBlock {
  readonly paths: RegExp;
  readonly start: string;
  readonly end: string;
}

export const GEN_TARGETS: readonly GenTarget[] = [
  { name: "source-paths", script: "scripts/sourcePaths.ts", reads: ["packages/", "apps/", "examples/", "registry/", "games/llmville/packages/"] },
  { name: "editor-styles", script: "packages/editor/scripts/styles.ts", outputs: [/^packages\/editor\/src\/editor\.css$/], reads: EDITOR_STYLE_READS, skipsTests: true },
  {
    name: "library-index",
    script: "packages/assets/scripts/gen-library-index.ts",
    outputs: [/^packages\/assets\/src\/(?:catalogs\/(?:fonts|hdris|grades|materials)|sources\/ambientcg)\/index\.ts$/],
    reads: ["packages/assets/src/catalogs/", "packages/assets/src/sources/"],
  },
  { name: "skill-routing", script: "scripts/gen-skill-routing.ts", outputs: [/^scripts\/skill-routing\.json$/], reads: ["packages/", ".claude/"], skipsTests: true },
  {
    name: "barrels",
    script: "scripts/gen-barrels.ts",
    after: ["skill-routing"],
    reads: ["packages/", ".claude/"],
    skipsTests: true,
    outputs: [/^packages\/core\/src\/(?:world|combat|gameplay|multiplayer|ui)\.ts$/],
  },
  { name: "capabilities", script: "scripts/gen-capability-index.ts", after: ["barrels"], outputs: [/^\.claude\/skills\/[^/]+\/capabilities\.md$/], reads: ["packages/", ".claude/"], skipsTests: true },
  { name: "skill-api", script: "scripts/gen-skill-api-safe.ts", after: ["barrels"], outputs: [/^\.claude\/skills\/[^/]+\/api\.md$/], reads: ["packages/", ".claude/"], skipsTests: true },
  { name: "export-manifest", script: "scripts/gen-export-manifest.ts", after: ["barrels"], outputs: [/^scripts\/export-manifest\.json$/], reads: ["packages/"], skipsTests: true },
  { name: "games-ledger", script: "games/scripts/capabilities-sync.ts", after: ["barrels"], outputs: [/^games\/capabilities\.json$/], reads: ["packages/"], skipsTests: true },
  { name: "part-stats", script: "scripts/part-stats.ts", after: ["barrels"], outputs: [/^scripts\/part-stats\.json$/], reads: ["packages/core/src/"], skipsTests: true },
  { name: "recipes", script: "scripts/gen-cookbook.ts", after: ["barrels"], outputs: [/^\.claude\/skills\/jgengine\/recipes\/cookbook\.md$/], reads: ["packages/core/src/recipes/"] },
  {
    name: "game-suite",
    script: "scripts/gen-game-suite.ts",
    after: ["barrels"],
    reads: GAME_SUITE_READS,
    blocks: [{ paths: /^games\/[^/]+\/(?:README|PLAN)\.md$/, start: SUITE_SCORE_START, end: SUITE_SCORE_END }],
  },
];

export function genPlan(targets: readonly GenTarget[]): Stage[] {
  const chosen = new Set(targets.map((target) => target.name));
  return [
    ENSURE_READY,
    ...targets.map(
      (target): Stage => ({
        name: target.name,
        command: "bun",
        args: [target.script],
        needs: ["ensure-ready", ...(target.after ?? []).filter((name) => chosen.has(name))],
        rerun: `bun run gen ${target.name}`,
      }),
    ),
  ];
}

type StageState = "passed" | "failed" | "skipped";

export interface StageOutcome {
  readonly name: string;
  readonly state: StageState;
  /** For a skipped stage, the already-failed prerequisites that caused the skip. */
  readonly blockedBy?: readonly string[];
}

/**
 * Decide each stage's fate, given a runner that reports pass/fail. `jobs` stages run at once, each
 * only after the stages it `needs`; a failure never stops an independent stage. Pure over `run` so
 * the skip/continue policy is testable without spawning.
 */
export async function runPlan(
  stages: readonly Stage[],
  run: (stage: Stage) => boolean | Promise<boolean>,
  jobs = 1,
): Promise<StageOutcome[]> {
  const results = await runSteps(
    stages.map((stage) => ({ name: stage.name, needs: stage.needs === undefined ? undefined : [...stage.needs], stage })),
    jobs,
    async (step) => ({ name: step.name, ok: await run(step.stage), ms: 0, output: "" }),
  );
  return results.map((result): StageOutcome =>
    result.blockedBy !== undefined
      ? { name: result.name, state: "skipped", blockedBy: result.blockedBy }
      : { name: result.name, state: result.ok ? "passed" : "failed" },
  );
}

export function rerunHint(stages: readonly Stage[], name: string): string {
  const stage = stages.find((candidate) => candidate.name === name);
  return stage?.rerun ?? `bun run check ${name}`;
}

/** The command that resolves a failure, when re-running the check is not it. */
export function fixHint(stages: readonly Stage[], name: string): string | undefined {
  return stages.find((candidate) => candidate.name === name)?.fix;
}

export function formatSummary(plan: string, stages: readonly Stage[], results: readonly StageOutcome[]): string {
  const mark: Record<StageState, string> = { passed: "PASS", failed: "FAIL", skipped: "SKIP" };
  const width = Math.max(...results.map((result) => result.name.length));
  const lines = [`\n${plan} summary`];
  for (const result of results) {
    const suffix =
      result.state === "skipped" ? `  (not run — ${(result.blockedBy ?? []).join(", ")} failed)` : "";
    lines.push(`  ${mark[result.state]}  ${result.name.padEnd(width)}${suffix}`);
  }
  const failures = results.filter((result) => result.state === "failed");
  const skipped = results.filter((result) => result.state === "skipped");
  if (failures.length === 0 && skipped.length === 0) {
    lines.push(`\n${plan} ok — ${results.length} stages passed`);
    return lines.join("\n");
  }
  const counts = [`${failures.length} failed`];
  if (skipped.length > 0) counts.push(`${skipped.length} not run`);
  lines.push(`\n${plan} failed — ${counts.join(", ")} of ${results.length} stages`);
  if (failures.length > 0) {
    lines.push("re-run individually:");
    for (const failure of failures) lines.push(`  ${rerunHint(stages, failure.name)}`);
    const fixes = [...new Set(failures.map((failure) => fixHint(stages, failure.name)).filter((f): f is string => f !== undefined))];
    for (const fix of fixes) lines.push(`fix drifted artifacts with:\n  ${fix}`);
  }
  if (skipped.length > 0) {
    lines.push("these never ran and are NOT known-good — re-run the plan once the failures above are fixed.");
  }
  return lines.join("\n");
}

const CHECK_USAGE: Usage = {
  summary: "run the repository's checks: all of them, or the ones named",
  usage: "bun run check [<name>...] [--sdk] [--list] | bun run check <name> [<its own flags>]",
  flags: [
    { flag: "<name>...", detail: "run only these checks; one name passes every later argument to it" },
    { flag: "--sdk", detail: "the type-check job without the game checks (what the publish run checks)" },
    { flag: "--list", detail: "print every check, the CI job that runs it and its script, then exit" },
  ],
  example: "bun run check recipes path-portability",
  exits: ["0 every selected check passed", "1 a check failed or was skipped", "2 an unknown check name"],
};

const GEN_USAGE: Usage = {
  summary: "regenerate every committed derived artifact, or the targets named, in dependency order",
  usage: "bun run gen [<target>...] [--list]",
  flags: [
    { flag: "<target>...", detail: "regenerate only these targets" },
    { flag: "--list", detail: "print every target and its script, then exit" },
  ],
  example: "bun run gen skill-api",
  exits: ["0 regenerated", "1 a generator failed", "2 an unknown target name"],
};

/** What `bun run check <argv>` runs: one check with its own flags, or a plan of stages. */
export type CheckRequest =
  | { kind: "single"; check: CheckDef; args: string[] }
  | { kind: "plan"; label: string; stages: Stage[] }
  | { kind: "list" }
  | { kind: "error"; message: string };

export function parseCheckArgs(argv: readonly string[]): CheckRequest {
  if (argv.includes("--list")) return { kind: "list" };
  if (argv.includes("--sdk")) {
    if (argv.length > 1) return { kind: "error", message: "check: --sdk takes no other arguments" };
    return { kind: "plan", label: "check --sdk", stages: checkPlan(SDK_CHECKS, true) };
  }
  if (argv.length === 0) return { kind: "plan", label: "check", stages: checkPlan(ALL_CHECKS, true) };
  const checks = argv.map((arg) => findCheck(arg));
  if (argv.length > 1 && checks.every((check) => check !== undefined)) {
    return { kind: "plan", label: `check ${argv.join(" ")}`, stages: checkPlan(checks as CheckDef[], false) };
  }
  // One check, and anything after its name is that check's own flags.
  if (checks[0] !== undefined) return { kind: "single", check: checks[0], args: argv.slice(1) };
  return { kind: "error", message: `check: no check named ${argv[0]} (bun run check --list)` };
}

/**
 * Generators write separate files, so independent targets run side by side (after `barrels`, which
 * they all read); checks run one at a time in table order, as they always have.
 */
const GEN_JOBS = Math.max(2, Math.min(4, Math.floor(availableParallelism() / 2)));

async function runStages(label: string, stages: readonly Stage[], root: string, jobs: number): Promise<number> {
  const digests: string[] = [];
  const results = await runPlan(
    stages,
    async (stage) => {
      const started = Date.now();
      let output: string;
      let status: number;
      try {
        const proc = Bun.spawn([stage.command, ...stage.args], { cwd: root, stdout: "pipe", stderr: "pipe" });
        const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        output = `${stdout}${stderr}`;
        status = code;
      } catch (error) {
        console.error(`${stage.name}: failed to spawn — ${String(error)}`);
        return false;
      }
      console.log(`\n--- ${label} › ${stage.name}  ${((Date.now() - started) / 1000).toFixed(1)}s`);
      if (output.trim().length > 0) process.stdout.write(output.endsWith("\n") ? output : `${output}\n`);
      if (status !== 0) {
        const log = writeStepLog(root, `stages-${label.split(" ")[0]}`, stage.name, output);
        digests.push(`${stage.name}:`, ...digestLines(output, log));
      }
      return status === 0;
    },
    jobs,
  );
  console.log(formatSummary(label, stages, results));
  if (digests.length > 0) console.log(`\nwhat failed, first error per file:\n${digests.join("\n")}`);
  return results.every((result) => result.state === "passed") ? 0 : 1;
}

async function main(argv: readonly string[]): Promise<number> {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const [verb, ...rest] = argv;
  if (verb === "--help" || verb === "-h") {
    console.log(`run-stages: the one home of every check and generator

${renderUsage("check", CHECK_USAGE)}
${renderUsage("gen", GEN_USAGE)}`);
    return 0;
  }
  if (verb === "check") {
    if (rest.length === 0 || rest[0]!.startsWith("-")) {
      if (printHelpIfAsked("check", CHECK_USAGE, rest)) return 0;
    }
    const request = parseCheckArgs(rest);
    if (request.kind === "error") {
      console.error(request.message);
      return 2;
    }
    if (request.kind === "list") {
      const width = Math.max(...CHECKS.map((check) => check.name.length)) + 2;
      for (const check of CHECKS) {
        const jobs = check.jobs.length === 0 ? "local" : check.jobs.join(",");
        console.log(`${check.name.padEnd(width)}${jobs.padEnd(18)}${checkCommand(check).slice(1).join(" ")}`);
      }
      return 0;
    }
    if (request.kind === "single") {
      const result = spawnSync("bun", [request.check.script, ...(request.check.args ?? []), ...request.args], { cwd: root, stdio: "inherit" });
      return result.status ?? 1;
    }
    return runStages(request.label, request.stages, root, 1);
  }
  if (verb === "gen") {
    if (printHelpIfAsked("gen", GEN_USAGE, rest)) return 0;
    if (rest.includes("--list")) {
      for (const target of GEN_TARGETS) console.log(`${target.name.padEnd(18)}${target.script}`);
      return 0;
    }
    const unknown = rest.filter((name) => !GEN_TARGETS.some((target) => target.name === name));
    if (unknown.length > 0) {
      console.error(`gen: no target named ${unknown.join(", ")} (bun run gen --list)`);
      return 2;
    }
    const targets = rest.length === 0 ? GEN_TARGETS : GEN_TARGETS.filter((target) => rest.includes(target.name));
    return runStages(rest.length === 0 ? "gen" : `gen ${rest.join(" ")}`, genPlan(targets), root, GEN_JOBS);
  }
  console.error("usage: bun scripts/run-stages.ts <check|gen> [...] (bun run check --help, bun run gen --help)");
  return 2;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
