// Landing always runs main's current landing code, not the copy in the lane being landed.
//
// A lane's worktree holds `scripts/` as it was when the lane branched. `bun run lane:close` used to
// run that copy, so a landing fix (a rebase conflict that now resolves itself, say) reached only
// lanes made after it landed, and every older lane kept hitting the old bug. Now lane:close fetches
// main, unpacks main's `scripts/` once per version of that folder into `<git common dir>/jg-landing/<tree>/`,
// and re-runs itself from there. That copy carries a marker file; code running from it acts on the
// checkout it was started in (the lane), and starts land and the batch from the same copy.
//
// Only the landing code moves: preflight, verify:fast, gen and the tests are the lane's own, since
// they check the lane's code. One exception: a lane that itself changes the landing (lane-close, land,
// this file, the GitHub client, the receipt reader) runs its own copy, so a change to how lanes land
// lands through itself.
//
// The seam between the two is the verify:fast receipt: the lane's verify:fast writes it and main's
// lane:close reads it to decide what may merge. A lane whose receipt module is not main's is told to
// merge main before anything runs (`receiptsBehind`).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The file at the top of an unpacked copy of main's landing code. */
const LANDING_MARKER = ".jg-landing-code";
/** The folder in the git common dir that holds one unpacked copy per main commit. */
const LANDING_CACHE = "jg-landing";
/**
 * An unpacked copy no run has started from for this long is removed. A run loads every module it
 * imports when it starts, so a long queue wait does not need its copy kept.
 */
const KEEP_MS = 60 * 60 * 1000;

/** The folder above `scripts/` for the module at `metaUrl`. */
function codeDir(metaUrl: string): string {
  return fileURLToPath(new URL("..", metaUrl));
}

/** Whether the module at `metaUrl` runs from an unpacked copy of main's landing code. */
function isLandingCopy(metaUrl: string): boolean {
  return existsSync(join(codeDir(metaUrl), LANDING_MARKER));
}

let cwdTop: string | undefined;

/**
 * The checkout a landing script acts on: the repo its file sits in, or, for an unpacked copy of main's
 * landing code, the checkout it was started in.
 */
export function landingRoot(metaUrl: string): string {
  if (!isLandingCopy(metaUrl)) return codeDir(metaUrl);
  if (cwdTop === undefined) {
    const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: process.cwd(), encoding: "utf8" });
    cwdTop = top.status === 0 && top.stdout.trim().length > 0 ? resolve(top.stdout.trim()) : process.cwd();
  }
  return cwdTop;
}

/**
 * How to start the landing script `name` (`land.ts`, `land-batch.ts`): `scripts/<name>` from the
 * checkout, or by its full path from the unpacked copy the caller runs from.
 */
export function landingScript(metaUrl: string, name: string): string {
  return isLandingCopy(metaUrl) ? join(codeDir(metaUrl), "scripts", name).replace(/\\/g, "/") : `scripts/${name}`;
}

interface GitRun {
  status: number;
  stdout: string;
  stderr: string;
}
export type LandingGit = (args: string[], env?: Record<string, string>) => GitRun;

/** main's landing code unpacked, or why it could not be. `note` says what was unusual but not fatal. */
type TrunkLanding = { dir: string; sha: string; note?: string } | { problem: string };

/**
 * Fetch main and unpack the files at the top of its `scripts/` (every landing module lives there) into
 * the shared cache, once per version of that folder: main moves many times a day, its scripts far less.
 * A failed fetch falls back to the last fetched `origin/main` with a note: that is still main's code,
 * and a landing that cannot reach GitHub fails at its push anyway.
 */
function unpackTrunkLanding(checkout: string, git: LandingGit, now = Date.now()): TrunkLanding {
  const fetched = git(["fetch", "--no-tags", "--quiet", "origin", "main"]);
  const note = fetched.status === 0 ? undefined : `could not fetch main (${(fetched.stderr || fetched.stdout).trim()}); using the last fetched origin/main`;
  const tip = git(["rev-parse", "--verify", "--quiet", "origin/main:scripts"]);
  const sha = tip.stdout.trim();
  if (tip.status !== 0 || sha.length === 0) return { problem: "this clone has no origin/main with a scripts/ folder to take the landing code from" };
  const common = git(["rev-parse", "--git-common-dir"]);
  if (common.status !== 0 || common.stdout.trim().length === 0) return { problem: "could not find the git common dir" };
  const commonDir = isAbsolute(common.stdout.trim()) ? common.stdout.trim() : resolve(checkout, common.stdout.trim());
  const cache = join(commonDir, LANDING_CACHE);
  const dir = join(cache, sha);
  const done = (): TrunkLanding => (note === undefined ? { dir, sha } : { dir, sha, note });
  if (existsSync(join(dir, LANDING_MARKER))) {
    touch(join(dir, LANDING_MARKER), now);
    prune(cache, sha, now);
    return done();
  }

  const staging = `${dir}.${process.pid}.${now}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const listed = git(["ls-tree", "--name-only", sha]);
    const trees = git(["ls-tree", "-d", "--name-only", sha]);
    if (listed.status !== 0 || trees.status !== 0) return { problem: `could not list main's scripts/ (${sha}): ${(listed.stderr || trees.stderr).trim()}` };
    const folders = new Set(lines(trees.stdout));
    const files = lines(listed.stdout).filter((name) => !folders.has(name));
    // A private index, so neither the lane's index nor its working tree is touched.
    const env = { GIT_INDEX_FILE: join(staging, ".index") };
    const read = git(["read-tree", sha], env);
    if (read.status !== 0) return { problem: `could not read main's scripts/ (${sha}): ${read.stderr.trim()}` };
    const prefix = `${join(staging, "scripts").split("\\").join("/")}/`;
    const out = git(["checkout-index", "--force", `--prefix=${prefix}`, "--", ...files], env);
    if (out.status !== 0) return { problem: `could not unpack main's scripts/ (${sha}): ${out.stderr.trim()}` };
    rmSync(env.GIT_INDEX_FILE, { force: true });
    writeFileSync(join(staging, LANDING_MARKER), `${sha}\n`);
    try {
      renameSync(staging, dir);
    } catch (error) {
      // Another lane unpacked the same version first: its copy is identical.
      if (!existsSync(join(dir, LANDING_MARKER))) return { problem: `could not place main's landing code at ${dir}: ${String(error)}` };
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  prune(cache, sha, now);
  return done();
}

function lines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function touch(path: string, now: number): void {
  try {
    utimesSync(path, now / 1000, now / 1000);
  } catch {
    // Only the pruning reads the time; a copy pruned too early is unpacked again when next needed.
  }
}

/** Remove the copies of older versions that no run has started from for an hour. */
function prune(cache: string, keep: string, now: number): void {
  let names: string[];
  try {
    names = readdirSync(cache);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === keep) continue;
    const marker = join(cache, name, LANDING_MARKER);
    try {
      const at = existsSync(marker) ? statSync(marker).mtimeMs : statSync(join(cache, name)).mtimeMs;
      if (now - at > KEEP_MS) rmSync(join(cache, name), { recursive: true, force: true });
    } catch {
      // A copy another run is removing or using; the next landing tries again.
    }
  }
}

/** What a verify:fast receipt records and how lane:close finds the one that covers a tree (`ReuseKey`). */
const RECEIPT_MODULE = "scripts/verify-receipt.ts";

/** The modules that decide how a lane lands; a lane that changes one lands with its own copy. */
const LANDING_MODULES = ["scripts/lane-close.ts", "scripts/land.ts", "scripts/landing-code.ts", "scripts/github.ts", RECEIPT_MODULE] as const;

/**
 * Why the lane at `laneRoot` cannot merge through the landing code at `metaUrl` yet, or null. Only main's
 * copy can disagree with the lane: lane:close merges on a receipt it reads with its own
 * `verify-receipt.ts`, while the receipt comes from the lane's verify:fast. When the two files differ,
 * the lane writes receipts in a form main's copy may not match, and no pass can let it merge. On
 * 2026-11-08 a lane branched before receipts recorded their tree passed a 40-minute verify:fast and was
 * then refused with "the files changed while verify:fast ran". Line endings are not a difference.
 */
export function receiptsBehind(metaUrl: string, laneRoot: string): string | null {
  if (!isLandingCopy(metaUrl)) return null;
  const read = (dir: string): string | null => {
    try {
      return readFileSync(join(dir, RECEIPT_MODULE), "utf8").replace(/\r\n/g, "\n");
    } catch {
      return null;
    }
  };
  if (read(codeDir(metaUrl)) === read(laneRoot)) return null;
  return `this lane's ${RECEIPT_MODULE} is older than main's, so main's landing code cannot read what its verify:fast records`;
}

/**
 * Where `lane:close` should run from: null to carry on here (this already is main's landing code, main
 * predates running from a copy, or this lane changes the landing code itself), else the copy of main's
 * `lane-close.ts` to hand the run to.
 */
export function trunkLaneClose(
  metaUrl: string,
  checkout: string,
  git: LandingGit,
  log: (line: string) => void,
): { script: string } | { problem: string } | null {
  if (isLandingCopy(metaUrl)) return null;
  // Set only by scripts/checkout-ready.test.ts: on a PR run's depth-1 merge checkout the fetch
  // below pulls main's whole history (33 s measured), past that test's 20 s budget. Setting it
  // makes lane:close run this checkout's own landing code.
  if (process.env["JG_LANDING_LOCAL"] === "1") return null;
  const trunk = unpackTrunkLanding(checkout, git);
  if ("problem" in trunk) return trunk;
  if (trunk.note !== undefined) log(`lane:close: ${trunk.note}`);
  const base = git(["merge-base", "HEAD", "origin/main"]);
  if (base.status === 0 && base.stdout.trim().length > 0) {
    const own = git(["diff", "--name-only", base.stdout.trim(), "--", ...LANDING_MODULES]);
    const changed = lines(own.stdout);
    if (own.status === 0 && changed.length > 0) {
      log(`lane:close: this lane changes the landing code (${changed.join(", ")}), so it lands with its own copy`);
      return null;
    }
  }
  // main's code from before this file existed cannot run from a copy (it would act on the copy):
  // this lane's code is then the newer landing code.
  if (!existsSync(join(trunk.dir, "scripts", "landing-code.ts"))) return null;
  return { script: join(trunk.dir, "scripts", "lane-close.ts") };
}

/** Run `git` in `cwd`, with extra environment variables. */
export function gitIn(cwd: string): LandingGit {
  return (args, env) => {
    const ran = spawnSync("git", args, { cwd, encoding: "utf8", env: env === undefined ? process.env : { ...process.env, ...env } });
    return { status: ran.status ?? 1, stdout: ran.stdout ?? "", stderr: ran.stderr ?? "" };
  };
}
