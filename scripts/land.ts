// Push a lane's branch and open or reuse its PR, so landing is not a hand-assembled sequence:
//   bun run lane:close                      # verify:fast --landing, this, then the merge
//   bun scripts/land.ts --commit            # stage, commit, push, open
//   bun scripts/land.ts --title "Menus" --body-file .scratch/body.md
//   bun scripts/land.ts                     # release.ts calls it this way
//
// `--commit` is what lets a lane end with one command: it stages this worktree's changes (tracked and
// new - ignored files such as `.scratch/` stay out), prints every path it will commit, and refuses the
// ones a lane did not author: scratch artifacts, a path git ignores, a lockfile staged without its
// `package.json` manifest, and a new `changes/` fragment whose name is not part of the branch's name.
// The commit message comes from that fragment, which is written from the newest commit message when
// the diff has none. `--allow <path>` keeps one refused file on purpose. Nothing to commit is not an
// error: the landing runs as it does without the flag.
//
// It refuses on the base branch or (without `--commit`) a dirty tree, pushes, and reuses an open PR or opens one
// (body: --body-file when given, else the `changes/` fragment this branch's own diff adds, else the
// branch's commit messages, whole). It never waits and never merges: `lane:close` merges once its local
// receipt covers the pushed head.
//
// A branch behind its base is pushed as it stands when it merges cleanly (`git merge-tree`): GitHub
// merges it, and a rebase would only change the tree the lane verified. A branch that conflicts is
// rebased here, every conflict with one right answer resolved (generated files regenerated, the lane's
// note, suite reports, lines both sides only added: `generated-rebase.ts`), and lane:close verifies the
// rebased tree before it merges.
//
// `changes/` is shared by every lane on a branch's base, so a fragment there is only this PR's when
// `git diff origin/<base>...HEAD` adds it; land names the ones it skips, since a body built from a
// stranger's note claims work the diff does not contain. A body given on the command line is the
// author's, so it wins over the fragment and is written over a reused PR's old body (#2200).
//
// The branch land pushed is land's to rewrite: land force-pushes a rebase with a lease on that branch,
// and only after its own push in this run succeeded; a branch it did not push is refused (#2120).
//
// The lock covers only the push, rebase and PR for a branch and a base: every worktree of the repo
// shares it (one file in the git directory), and each wait on it is printed.
// Exit codes: 0 pushed with its PR open, 1 verify failed, 3 could not land (a refused branch, a dirty
// tree, a conflict the rebase could not resolve).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { bendsSection, findBends, withBends } from "./bends";
import { FRAGMENT_PATTERN } from "./changelog-fragments";
import { apiNoteBullets, engineSeamLine, noteMessages, renderChangeNote } from "./change-note";
import { needsRegenerate, rebaseResolvingGenerated, regenerateAndCommit } from "./generated-rebase";
import { assertCheckoutReady } from "./checkout-ready";
import { landingRoot } from "./landing-code";
import { BRANCH_GONE, checkoutGitHub, retryOutages, sleepSync, type GitHub } from "./github";
import { printHelpIfAsked } from "./script-help";
import { isVerbose } from "./verbosity";

const LAND_USAGE = {
  summary: "push this branch and open or reuse its PR; lane:close merges it",
  usage: "bun scripts/land.ts [-m <message> ...] [--title <title>] [--body-file <path>] [--verify <command>] [--base <branch>] [--commit] [--allow <path>]",
  flags: [
    { flag: "-m, --message <text>", detail: "with --commit: what changed, in plain words; repeatable. `Fixed: ...`, `Added: ...`, `Removed: ...`, `Migrate: ...` pick the changelog heading (default Changed). Writes changes/<branch>.md" },
    { flag: "--title <title>", detail: "PR title when land opens a PR" },
    { flag: "--body-file <path>", detail: "PR body from this file; wins over a changes/ fragment" },
    { flag: "--verify <command>", detail: "command to run before the hand-off, e.g. \"bun run verify:fast\"" },
    { flag: "--base <branch>", detail: "branch to land into (default: v0)" },
    { flag: "--commit", detail: "stage and commit this worktree's changes first, with the changes/ fragment as the message" },
    { flag: "--allow <path>", detail: "commit a path the --commit guards refuse; repeatable" },
  ],
  example: 'bun scripts/land.ts --title "Menus" --body-file .scratch/body.md',
  exits: [
    "0 pushed, with its PR open",
    "1 --verify failed",
    "3 could not land (refused branch, dirty tree, unresolvable conflict, no PR)",
    "78 this checkout has no node_modules - run bun install, or bun run agent:bootstrap",
  ],
} as const;

const root = landingRoot(import.meta.url);

export const EXIT_LANDED = 0;
export const EXIT_VERIFY_FAILED = 1;
const EXIT_COULD_NOT_MERGE = 3;

export interface LandArgs {
  title?: string;
  bodyFile?: string;
  verify?: string;
  base: string;
  /** Stage and commit this worktree's changes first, so the lane needs no git command after land. */
  commit: boolean;
  /** Paths to commit although a `--commit` guard refuses them; repeatable. */
  allow: string[];
  /** `-m`: the lane's own words for its change note; repeatable. */
  messages: string[];
}

/** `-m`, `--title`, `--body-file`, `--verify`, `--base v0`, `--commit` and `--allow <path>`; anything else is a typo. */
export function parseArgs(argv: readonly string[]): LandArgs {
  const args: LandArgs = { base: "v0", commit: false, allow: [], messages: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--title") args.title = value(argv, (i += 1), arg);
    else if (arg === "--body-file") args.bodyFile = value(argv, (i += 1), arg);
    else if (arg === "--verify") args.verify = value(argv, (i += 1), arg);
    else if (arg === "--base") args.base = value(argv, (i += 1), arg);
    else if (arg === "--commit") args.commit = true;
    else if (arg === "--allow") args.allow.push(value(argv, (i += 1), arg).replace(/\\/g, "/"));
    else if (arg === "-m" || arg === "--message") args.messages.push(value(argv, (i += 1), arg));
    else throw new Error(`unknown argument ${arg}`);
  }
  if (args.base === "main") throw new Error("--base main: main is the released line and moves only through bun run release");
  return args;
}

function value(argv: readonly string[], at: number, flag: string): string {
  const found = argv[at];
  if (found === undefined || found.startsWith("--")) throw new Error(`${flag} needs a value`);
  return found;
}

/**
 * The note file for this PR: the fragment named after the branch, since a fresh checkout gives
 * every fragment the same mtime, else the newest one.
 */
export function pickFragment(
  files: readonly { path: string; text: string; mtimeMs: number }[],
  branch?: string,
): { path: string; text: string } | null {
  if (branch !== undefined) {
    const named = files.find((file) => basename(file.path) === `${branch.replace(/\//g, "-")}.md`);
    if (named !== undefined) return { path: named.path, text: named.text };
  }
  const sorted = [...files].sort((a, b) => b.mtimeMs - a.mtimeMs || b.path.localeCompare(a.path));
  const newest = sorted[0];
  return newest === undefined ? null : { path: newest.path, text: newest.text };
}

export interface FragmentFile {
  path: string;
  text: string;
  mtimeMs: number;
}

/** Every `changes/` fragment in this checkout, including other lanes' notes that share the directory. */
function fragmentFiles(dir = join(root, "changes")): FragmentFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((name) => FRAGMENT_PATTERN.test(`changes/${name}`)).map((name) => {
    const path = join(dir, name);
    return { path, text: readFileSync(path, "utf8"), mtimeMs: statSync(path).mtimeMs };
  });
}

/**
 * Split the fragments on disk into the ones this branch's own diff adds and the strangers'. A
 * fragment is named after nothing and shared through `changes/`, so another lane's note sits in the
 * same directory; the diff is the only thing that says which notes describe this PR.
 */
export function ownFragments(
  files: readonly FragmentFile[],
  added: readonly string[],
): { own: FragmentFile[]; ignored: FragmentFile[] } {
  const mine = new Set(
    added.filter((path) => FRAGMENT_PATTERN.test(path.trim())).map((path) => basename(path.trim())),
  );
  return {
    own: files.filter((file) => mine.has(basename(file.path))),
    ignored: files.filter((file) => !mine.has(basename(file.path))),
  };
}

/**
 * The body a branch with no fragment gets: its own commit messages, whole, never another lane's
 * note. Each subject is a bullet and its body sits under it, so a line the author wrote into a
 * commit (an engine seam, a root cause) reaches the PR.
 */
export function commitsBody(messages: readonly string[]): string {
  const clean = messages.map((message) => message.trim()).filter((message) => message.length > 0);
  if (clean.length === 0) return "";
  const bullets = clean.map((message) => {
    const [subject, ...rest] = message.split("\n");
    const body = rest.map((line) => line.trimEnd()).join("\n").trim();
    return body.length === 0 ? `- ${subject!.trim()}` : `- ${subject!.trim()}\n\n${body.replace(/^/gm, "  ")}`;
  });
  return ["Changed on this branch:", ...bullets].join("\n");
}

/** Paths this branch adds or changes against `origin/<base>`, as git reports them. */
function diffPaths(base: string, git: Git = (args) => run("git", args)): string[] {
  const result = git(["diff", "--name-only", `origin/${base}...HEAD`]);
  return result.status === 0 ? result.stdout.split("\n").map((line) => line.trim()).filter(Boolean) : [];
}

/**
 * Paths this branch adds against `origin/<base>`. A note is this PR's only when the branch adds it: a
 * branch that edits other lanes' notes (a repo-wide rename) must not take their title and body.
 */
export function addedOnBranch(base: string, git: Git = (args) => run("git", args)): string[] {
  const result = git(["diff", "--name-only", "--diff-filter=A", `origin/${base}...HEAD`]);
  return result.status === 0 ? result.stdout.split("\n").map((line) => line.trim()).filter(Boolean) : [];
}

/** Git trailers a commit carries for git, never for a reader of the note. */
const TRAILER = /^(?:co-authored-by|signed-off-by|reviewed-by|change-id):/i;

/**
 * Whole commit messages as change-note lines: each subject and each body line is one `-m` message,
 * so a body line the author wrote (`Closes #12`, a root cause) reaches the note the way `-m` would.
 */
export function noteLines(messages: readonly string[]): string[] {
  const out: string[] = [];
  for (const message of messages) {
    for (const raw of message.split("\n")) {
      const line = raw.trim().replace(/^[-*]\s+/, "");
      if (line !== "" && !TRAILER.test(line)) out.push(line);
    }
  }
  return out;
}

/** A record separator between whole messages; git writes `%x1e` as the byte, and a message never holds one. */
const MESSAGE_END = "\u001e";

/** This branch's commit messages against `origin/<base>`, subject and body, newest first. */
function branchCommits(base: string, git: Git = (args) => run("git", args)): string[] {
  const result = git(["log", "--format=%B%x1e", `origin/${base}..HEAD`]);
  if (result.status !== 0) return [];
  return result.stdout
    .split(MESSAGE_END)
    .map((message) => message.replace(/\r\n/g, "\n").trim())
    .filter((message) => message.length > 0);
}

/** An explicit body file wins; the fragment fills in only when land was given no body. */
export function chooseBody(sources: {
  fragment?: string | null;
  bodyFile?: string | null;
  summary: string;
}): string {
  const bodyFile = sources.bodyFile?.trim() ?? "";
  if (bodyFile.length > 0) return bodyFile;
  const fragment = sources.fragment?.trim() ?? "";
  if (fragment.length > 0) return fragment;
  return sources.summary.trim();
}

export interface PrBody {
  text: string;
  /** True when the text came from `--body-file`, so land may write it over an open PR's body. */
  explicit: boolean;
  /** The "Bends" section read from the diff (`scripts/bends.ts`), "" for none; a reused PR's body gets it too. */
  bends?: string;
}

/**
 * The body for this PR: `--body-file` if land was given one, else the branch's own `changes/`
 * fragment (one its diff adds), else its commit messages, else a one-line summary. A fragment another
 * lane left in the shared directory is named and skipped, so the body never claims work the diff lacks.
 */
export function landBody(options: {
  /** `messages`: this run's `-m` lines, which rewrote the note, so a reused PR's body is rewritten too. */
  args: Pick<LandArgs, "base" | "bodyFile"> & { messages?: readonly string[] };
  branch: string;
  summary: string;
  read?: (path: string) => string;
  files?: () => readonly FragmentFile[];
  /** Paths this branch's diff against origin/<base> adds; a fragment not among them is not this PR's. */
  added?: () => readonly string[];
  /** This branch's commit messages, whole. */
  commits?: () => readonly string[];
  log?: (line: string) => void;
}): PrBody {
  const { args, branch, summary } = options;
  const read = options.read ?? ((path: string) => readFileSync(path, "utf8"));
  const log = options.log ?? (() => {});
  const bodyFile = args.bodyFile === undefined ? null : read(args.bodyFile);
  if ((bodyFile?.trim() ?? "").length > 0) return { text: chooseBody({ bodyFile, summary }), explicit: true };

  const files = (options.files ?? (() => fragmentFiles()))();
  const added = (options.added ?? (() => addedOnBranch(args.base)))();
  const { own, ignored } = ownFragments(files, added);
  // Other lanes' notes sit in the shared directory on every branch; naming them is detail.
  for (const file of isVerbose() ? ignored : []) {
    log(`ignoring changes/${basename(file.path)}: this branch's diff against origin/${args.base} does not add it`);
  }
  const fragment = pickFragment(own, branch);
  if (fragment !== null) return { text: fragment.text.trim(), explicit: (args.messages?.length ?? 0) > 0 };

  const messages = (options.commits ?? (() => branchCommits(args.base)))();
  const commits = commitsBody(messages);
  if (commits.length > 0) {
    log(`no changes/ fragment in this branch's diff; body carries its ${messages.length} commit message(s)`);
    return { text: commits, explicit: false };
  }
  return { text: summary.trim(), explicit: false };
}

/** The commit subject a fragment gives: its first bullet, as one line. */
export function fragmentSubject(text: string): string {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    const oneLine = trimmed.replace(/^[-*]\s+/, "").replace(/\s+/g, " ").trim();
    if (oneLine.length === 0) continue;
    return oneLine.length > 100 ? `${oneLine.slice(0, 97).trimEnd()}...` : oneLine;
  }
  return "";
}

/** The fragment's bullets without its `###` headings, as a commit body. */
export function fragmentBody(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0 && !/^#{2,3}\s/.test(line.trim()))
    .join("\n")
    .trim();
}

/** The generated API surfaces (`.claude/skills/<skill>/api.md`) a diff changed. */
const API_SURFACE = /^\.claude\/skills\/[^/]+\/api\.md$/;

/**
 * Changelog bullets for the exports this diff added and removed, read from the generated api.md files.
 * "Before" is the branch point, not the base's tip: against the tip, every export another PR added
 * to v0 since read as removed here, and every one it dropped as added (#2708).
 */
function apiChangesIn(
  changed: readonly string[],
  base: string,
  runGit: Git,
  readFile: (path: string) => string,
): { added: string[]; removed: string[] } {
  const surfaces = changed.filter((path) => API_SURFACE.test(path));
  if (surfaces.length === 0) return { added: [], removed: [] };
  const forked = runGit(["merge-base", `origin/${base}`, "HEAD"]);
  const from = forked.status === 0 && forked.stdout.trim().length > 0 ? forked.stdout.trim() : `origin/${base}`;
  const before = surfaces
    .map((path) => {
      const shown = runGit(["show", `${from}:${path}`]);
      return shown.status === 0 ? shown.stdout : "";
    })
    .join("\n");
  const after = surfaces.map((path) => readFile(path)).join("\n");
  return apiNoteBullets(before, after);
}

/** What `--commit` did, so the landing can print it and a test can read it. */
export interface LaneCommitOutcome {
  kind: "committed" | "clean" | "failed";
  /** The fragment the message and the PR body come from. */
  fragment?: string;
  subject?: string;
  /** True when this run wrote the fragment because the branch's diff had none. */
  created?: boolean;
  code?: number;
  why?: string;
  /** The paths this run refused to commit, so a caller can print them all. */
  refused?: CommitGuard[];
}

/** One staged path `--commit` will not take, and the rule that stopped it. */
export interface CommitGuard {
  path: string;
  why: string;
}

const LOCKFILES = new Set(["bun.lock", "bun.lockb", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"]);
const MANIFESTS = new Set(["package.json"]);
/** Anything a run leaves behind rather than authors: scratch folders, edited captures, logs, temp files. */
const SCRATCH_PATH = /^(?:\.scratch(?:\/|-)|.*(?:\.out|\.log|\.tmp|\.orig|\.rej)$)|^(?:tmp|\.cache)\//;

/**
 * Paths a lane's commit must not take on its own. Every rule is stated, so a refusal is a fact to
 * read rather than a taste to argue with:
 *
 *  - scratch artifacts (`.scratch/`, `.scratch-*`, `*.out`, `*.log`, `*.tmp`, `tmp/`) are evidence,
 *    never work;
 *  - a path git ignores is not part of the repository at all;
 *  - a lockfile without its manifest is not this lane's dependency change, it is drift from the
 *    node_modules this checkout shares;
 *  - a newly added `changes/` fragment whose name is not part of the branch's name is someone
 *    else's note or a leftover a test wrote.
 *
 * `allow` names the paths the author wants anyway.
 */
export function commitGuards(options: {
  staged: readonly string[];
  added: readonly string[];
  ignored: readonly string[];
  branch: string;
  allow?: readonly string[] | undefined;
}): CommitGuard[] {
  const allowed = new Set(options.allow ?? []);
  const staged = new Set(options.staged.map(normalizePath));
  const added = new Set(options.added.map(normalizePath));
  const ignored = new Set(options.ignored.map(normalizePath));
  const branchName = options.branch.replace(/\//g, "-");
  const refusal: CommitGuard[] = [];
  for (const path of staged) {
    if (allowed.has(path)) continue;
    const name = basename(path);
    if (ignored.has(path)) refusal.push({ path, why: "git ignores this path, so it is not part of the repository" });
    else if (SCRATCH_PATH.test(path)) refusal.push({ path, why: "a run's own artifact, not authored work" });
    else if (LOCKFILES.has(name) && ![...staged].some((other) => MANIFESTS.has(basename(other)))) {
      refusal.push({ path, why: `a lockfile staged without its package.json manifest: this checkout's shared install, not this lane` });
    } else if (added.has(path) && /^changes\/.+\.md$/.test(path) && !branchName.includes(name.replace(/\.md$/, ""))) {
      refusal.push({ path, why: `a new changes/ fragment whose name is not part of ${options.branch}, so this lane did not write it` });
    }
  }
  return refusal;
}

function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, "/");
}

export interface CommitOptions {
  base: string;
  branch: string;
  git: Git;
  /** The checkout the git runs in; the repo root by default. */
  checkout?: string;
  /** Paths the author wants committed although a guard refuses them. */
  allow?: readonly string[];
  /** `-m` messages: added to the note the branch already has, or the note is written from them. */
  messages?: readonly string[];
  /** Fragments in this checkout, `changes/` by default. */
  files?: () => readonly FragmentFile[];
  read?: (path: string) => string;
  write?: (path: string, text: string) => void;
  log?: (line: string) => void;
  /** Where the refusals go; stdout by default, so the list is read before anything is committed. */
  refuse?: (line: string) => void;
}

/**
 * Stage this worktree, print how many paths it will commit (every one under --verbose or when one is refused), refuse the ones a lane did not author, then
 * commit with the branch's change note as the message. The note is written (`scripts/change-note.ts`)
 * from the `-m` messages when there are any, else kept when the branch already has one (a lane closed
 * twice), else written from the branch's commit messages, bodies included; the written note also lists the exported
 * API the diff added or removed and, for a game change, its engine seam. So the message, the PR body
 * and `changes/` cannot disagree. Another lane's fragment in the shared directory is never used.
 */
export function commitLane(options: CommitOptions): LaneCommitOutcome {
  const { base, branch, git: runGit } = options;
  const checkout = options.checkout ?? root;
  const read = options.read ?? ((path: string) => readFileSync(path, "utf8"));
  const write = options.write ?? ((path: string, text: string) => writeFileSync(path, text));
  const log = options.log ?? (() => {});
  const refuse = options.refuse ?? log;

  const dirty = runGit(["status", "--porcelain"]);
  if (dirty.status !== 0) return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: `git status failed: ${details(dirty)}` };
  const messages = (options.messages ?? []).filter((message) => message.trim().length > 0);
  // A clean tree with -m lines still adds them to the note: a re-close is how a lane adds to its PR.
  // Rewording a line is an edit to changes/<branch>.md, then a close without -m.
  if (dirty.stdout.trim().length === 0 && messages.length === 0) return { kind: "clean" };

  const staged = runGit(["add", "-A"]);
  if (staged.status !== 0) return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: `git add failed: ${details(staged)}` };

  const stagedPaths = lines(runGit(["diff", "--name-only", "--cached"])).map(normalizePath);
  const addedPaths = lines(runGit(["diff", "--name-status", "--cached", "--diff-filter=A"]))
    .map((line) => normalizePath(line.split("\t").slice(-1)[0] ?? ""))
    .filter(Boolean);
  const ignoredPaths = stagedPaths.length === 0 ? [] : lines(runGit(["check-ignore", "--", ...stagedPaths]));
  const blocked = commitGuards({
    staged: stagedPaths,
    added: addedPaths,
    ignored: ignoredPaths,
    branch,
    allow: options.allow,
  });

  // Every path is listed when one is refused, or under --verbose; a clean commit prints its count.
  const listPaths = blocked.length > 0 || isVerbose();
  log(`committing ${stagedPaths.length} file(s)${listPaths ? ":" : ""}`);
  if (listPaths) for (const path of stagedPaths) log(`  ${blocked.some((entry) => entry.path === path) ? "refused" : "commit "} ${path}`);
  if (blocked.length > 0) {
    for (const entry of blocked) refuse(`land: refusing ${entry.path}: ${entry.why}`);
    refuse("land: nothing was committed; the files above are staged. Unstage one with");
    refuse("land:   git restore --staged <path>");
    refuse("land: or keep it on purpose with: bun run lane:close --allow <path>");
    return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: `refused ${blocked.length} file(s) this lane did not author`, refused: blocked };
  }

  // The branch's own commits, newest first and never HEAD: on a lane with no commit yet HEAD is the
  // base's merge commit, and its subject would become this lane's message, PR title and changelog line.
  const commits = branchCommits(base, runGit);
  const summary = firstLine(commits[0] ?? "");
  const changed = [...new Set([...diffPaths(base, runGit), ...stagedPaths].map(normalizePath))];
  const added = [...new Set([...addedOnBranch(base, runGit), ...addedPaths].map(normalizePath))];
  const candidates = new Set(added.map((path) => basename(path)));
  const files = options.files ?? (() => fragmentFiles());
  const own = files().filter((file) => candidates.has(basename(file.path)));
  const existing = pickFragment(own, branch);
  // New -m lines add to the note the branch already has; they never replace it.
  const noteLinesFromMessages = existing === null ? messages : [...noteMessages(existing.text), ...messages];
  let fragment = messages.length > 0 ? null : existing;
  let created = false;

  if (fragment === null && messages.length === 0 && commits.length === 0) {
    refuse('land: this branch has no commit and no -m message; close again with -m "<what changed, in plain words>"');
    return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: "no -m message and no commit of this branch to write the change note from" };
  }

  if (fragment === null) {
    const path = join(checkout, "changes", `${branch.replace(/\//g, "-")}.md`);
    // The whole message, not just its subject: a body line the author wrote (a root cause, an
    // engine seam) is the note, and dropping it is how a required line went missing from PRs.
    const text = renderChangeNote({
      messages: messages.length > 0 ? noteLinesFromMessages : noteLines(commits),
      api: apiChangesIn(changed, base, runGit, (file) => {
        try {
          return read(join(checkout, file));
        } catch {
          return "";
        }
      }),
      seam: engineSeamLine(changed),
    });
    if (!/^- \S/m.test(text)) {
      refuse('land: the -m messages are all PR-only lines (Closes, Prevention, Root cause); add one saying what changed, e.g. -m "Wolves hunt in packs"');
      return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: "the change note has no changelog line" };
    }
    try {
      mkdirSync(dirname(path), { recursive: true });
      write(path, text);
    } catch (error) {
      return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: `could not write ${path}: ${String(error)}` };
    }
    const added = runGit(["add", "--", relative(checkout, path).replace(/\\/g, "/")]);
    if (added.status !== 0) {
      return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: `git add ${path} failed: ${details(added)}` };
    }
    fragment = { path, text };
    created = true;
    log(`wrote ${basename(path)} from ${messages.length > 0 ? "the -m messages" : "the branch's commit messages"}`);
  }

  // The -m lines may say what the note already says: then there is nothing to commit.
  if (runGit(["diff", "--cached", "--quiet"]).status === 0) return { kind: "clean" };
  const subject = fragmentSubject(fragment.text) || summary;
  const body = fragmentBody(fragment.text);
  const committed = runGit(body.length > 0 ? ["commit", "-m", subject, "-m", body] : ["commit", "-m", subject]);
  if (committed.status !== 0) {
    return { kind: "failed", code: EXIT_COULD_NOT_MERGE, why: `git commit failed: ${details(committed)}` };
  }
  return {
    kind: "committed",
    fragment: relative(checkout, fragment.path).replace(/\\/g, "/"),
    subject,
    created,
  };
}

function lines(result: Run): string[] {
  return result.status === 0 ? result.stdout.split("\n").map((line) => line.trim()).filter(Boolean) : [];
}

/** A branch is landable when it is not the base and has nothing uncommitted. */
export function landRefusal(branch: string, dirty: string, base: string): string | null {
  if (branch === base) return `refusing to land ${branch}: land a task branch into ${base}, never ${branch} itself.`;
  if (dirty.trim().length > 0) return "refusing to land a dirty tree: pass --commit, or commit or stash first.";
  return null;
}

/**
 * A path's refusal, or null. `--commit` cleans the tree itself, so the dirty check is only for a
 * landing that was not asked to commit.
 */
export function refusalFor(args: LandArgs, branch: string, status: string): string | null {
  return landRefusal(branch, args.commit ? "" : status, args.base);
}

/** `42s`, `2m30s`, `1h05m`: how long a landing, or a wait, took. */
export function duration(ms: number): string {
  if (ms <= 0) return "0s";
  if (ms < 1000) return "<1s";
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

/** One queue behind another landing's lock, kept so a landing can report what it actually lost. */
export interface LockWait {
  /** The branch of the landing this one queued behind. */
  holder: string;
  waitedMs: number;
}

function totalWait(waits: readonly LockWait[]): number {
  return waits.reduce((sum, wait) => sum + wait.waitedMs, 0);
}

/**
 * The line that makes a landing's throughput measurable: wall time split into the work it did and
 * the time it lost queueing, since only the second is contention rather than the branch's own cost.
 */
export function formatTiming(elapsedMs: number, waits: readonly LockWait[]): string {
  const waited = totalWait(waits);
  const worked = Math.max(0, elapsedMs - waited);
  const longest = waits.reduce<LockWait | null>((best, wait) => (best === null || wait.waitedMs > best.waitedMs ? wait : best), null);
  let queued = "waited 0s for the lock";
  if (longest !== null) {
    const who =
      waits.length === 1
        ? `held by ${longest.holder}`
        : `${waits.length} waits, longest ${duration(longest.waitedMs)} held by ${longest.holder}`;
    queued = `waited ${duration(waited)} for the lock (${who})`;
  }
  return `worked ${duration(worked)}, ${queued}`;
}

export interface LandLock {
  branch: string;
  pid: number;
  startedAt: number;
}

/** A lock nobody refreshed for this long is broken even if its pid still answers. */
export const LOCK_STALE_MS = 30 * 60_000;
/** How often a waiting landing looks again once it has been queueing a while. */
const LOCK_POLL_MS = 500;
/** The first seconds of a wait poll this fast, so a short hold costs a short wait, not a whole poll. */
const LOCK_POLL_FAST_MS = 50;
const LOCK_FAST_WINDOW_MS = 5_000;
const LOCK_UNREADABLE_GRACE_MS = 5_000;

/** The one lock file for a repo, in its git directory so every worktree shares it. */
export function lockPath(gitCommonDir: string): string {
  return join(gitCommonDir, "land.lock");
}

export function parseLock(text: string): LandLock | null {
  try {
    const parsed = JSON.parse(text) as Partial<LandLock>;
    const { branch, pid, startedAt } = parsed;
    if (typeof branch !== "string" || typeof pid !== "number" || typeof startedAt !== "number") return null;
    return { branch, pid, startedAt };
  } catch {
    return null;
  }
}

export function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Why the lock at `path` can be taken anyway, or null while its holder is still landing. */
export function staleReason(
  lock: LandLock | null,
  mtimeMs: number,
  now: number,
  alive: (pid: number) => boolean,
): string | null {
  if (lock === null) {
    return now - mtimeMs >= LOCK_UNREADABLE_GRACE_MS ? "unreadable lock file" : null;
  }
  if (!alive(lock.pid)) return `pid ${lock.pid} is gone`;
  if (now - lock.startedAt >= LOCK_STALE_MS) return `older than ${LOCK_STALE_MS / 60_000} minutes`;
  return null;
}

export interface LockOptions {
  path: string;
  branch: string;
  pid?: number;
  now?: () => number;
  alive?: (pid: number) => boolean;
  wait?: (ms: number) => void;
  log?: (line: string) => void;
}

export interface HeldLock {
  release: () => void;
  /** What this acquisition queued behind, or null when it took the lock straight away. */
  wait: LockWait | null;
}

/**
 * Wait for the repo's landing lock, then hold it until `release` runs.
 * A holder that died, or that has held the lock past 30 minutes, is broken with a warning.
 */
export function acquireLock(options: LockOptions): HeldLock {
  const { path, branch } = options;
  const pid = options.pid ?? process.pid;
  const now = options.now ?? Date.now;
  const alive = options.alive ?? pidIsAlive;
  const wait = options.wait ?? sleepSync;
  const log = options.log ?? ((line: string) => console.log(`land: ${line}`));
  const startedAt = now();
  let announced: string | null = null;
  let waitedSince: number | null = null;
  let waitedOn: string | null = null;

  const release = (): void => {
    const held = readLockFile(path);
    if (held !== null && held.pid !== pid) {
      log(`lock at ${path} is held by pid ${held.pid}; leaving it alone`);
      return;
    }
    rmSync(path, { force: true });
  };

  for (;;) {
    try {
      writeFileSync(path, `${JSON.stringify({ branch, pid, startedAt })}\n`, { flag: "wx" });
      if (waitedSince === null) return { release, wait: null };
      const waitedMs = now() - waitedSince;
      const holder = waitedOn ?? "an unreadable lock";
      log(`waited ${duration(waitedMs)} for the lock (held by ${holder})`);
      return { release, wait: { holder, waitedMs } };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Windows answers EPERM while the holder's release is still deleting the file: it is the
      // same "someone has the lock" as EEXIST, and the next poll finds it gone.
      if (code !== "EEXIST" && !(code === "EPERM" && process.platform === "win32")) throw error;
    }

    const held = readLockFile(path);
    const mtimeMs = modifiedAt(path, now());
    const reason = staleReason(held, mtimeMs, now(), alive);
    if (reason !== null) {
      const who = held === null ? "the lock" : `${held.branch} (pid ${held.pid})`;
      log(`breaking a stale lock from ${who}: ${reason}`);
      breakStale(path, pid);
      continue;
    }

    waitedSince ??= now();
    waitedOn ??= held === null ? "an unreadable lock" : held.branch;
    const holder = held === null ? "an unreadable lock" : `${held.branch} (pid ${held.pid})`;
    const key = `${held?.pid ?? "unreadable"}:${held?.branch ?? ""}`;
    if (key !== announced) {
      log(`waiting on ${holder} to finish landing`);
      announced = key;
    } else if (now() - waitedSince > LOCK_STALE_MS / 4 && now() - waitedSince < LOCK_STALE_MS / 4 + LOCK_POLL_MS) {
      log(`still waiting on ${holder}`);
    }
    wait(now() - waitedSince < LOCK_FAST_WINDOW_MS ? LOCK_POLL_FAST_MS : LOCK_POLL_MS);
  }
}

function readLockFile(path: string): LandLock | null {
  try {
    return parseLock(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function modifiedAt(path: string, fallback: number): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return fallback;
  }
}

/** Rename before unlinking, so two waiters breaking one stale lock cannot both win. */
function breakStale(path: string, pid: number): void {
  const tombstone = `${path}.${pid}.stale`;
  try {
    renameSync(path, tombstone);
  } catch {
    return;
  }
  rmSync(tombstone, { force: true });
}

/**
 * Run `body` holding the repo's landing lock, and release it on every path out, thrown errors
 * included. The wait it cost is appended to `waits` so the landing can report it.
 */
export function landLocked<T>(options: LockOptions, body: () => T, waits?: LockWait[]): T {
  const held = acquireLock(options);
  if (waits !== undefined && held.wait !== null) waits.push(held.wait);
  try {
    return body();
  } finally {
    held.release();
  }
}

/** The git directory every worktree of this repo shares, or the checkout's own when git says nothing. */
export function gitCommonDir(git: Git): string {
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common.status === 0 && common.stdout.trim().length > 0) {
    const dir = common.stdout.trim();
    return isAbsolute(dir) ? dir : resolve(root, dir);
  }
  const plain = git(["rev-parse", "--git-common-dir"]);
  return resolve(root, plain.stdout.trim() || ".git");
}

export interface Run {
  status: number;
  stdout: string;
  stderr: string;
}

function run(command: string, args: string[], timeout?: number): Run {
  return runAt(root, command, args, timeout);
}

/**
 * Output a command may print before it is cut off. Node's default is 1 MiB, and `git show` of a
 * skill's generated api.md is already past that: cut off, the show fails and every export in the
 * file reads as newly added.
 */
const MAX_OUTPUT = 64 * 1024 * 1024;

export function runAt(cwd: string, command: string, args: string[], timeout?: number, env?: NodeJS.ProcessEnv): Run {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: MAX_OUTPUT,
    stdio: ["ignore", "pipe", "pipe"],
    ...(timeout === undefined ? {} : { timeout }),
    ...(env === undefined ? {} : { env }),
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function git(args: string[], timeout?: number): Run {
  // GIT_EDITOR in the caller's environment overrides `-c core.editor=true` on `rebase --continue`.
  const env = args.includes("core.editor=true") ? { ...process.env, GIT_EDITOR: "true" } : undefined;
  return runAt(root, "git", args, timeout, env);
}

/** Any git command in one checkout; the land test binds this to a throwaway remote. */
export type Git = (args: string[]) => Run;

/**
 * The only force land is allowed: after its own push and rebase, with a lease on the branch it
 * pushed. The lease makes the push fail if anyone else moved that branch in between.
 */
export function forcePushArgs(branch: string): string[] {
  return ["push", `--force-with-lease=${branch}`, "origin", `HEAD:${branch}`];
}

export interface SyncResult {
  rebased: boolean;
  /** Why the branch cannot be pushed and rewritten, or null. */
  refusal: string | null;
}

/** `git` that runs a push or fetch again when GitHub's outage answered it, as the GitHub client does. */
export function retryServerErrors(git: Git, pause: (ms: number) => void = sleepSync): Git {
  return (args) => retryOutages(() => git(args), pause);
}

/**
 * Push the branch; when it conflicts with `origin/<base>`, rebase it and push again. A branch that is
 * only behind is left as the lane verified it, since GitHub merges it cleanly. Land owns a branch only
 * once its own push succeeds; a branch that already exists on the remote with commits this checkout
 * lacks is refused rather than overwritten.
 */
export function syncOntoBase(options: {
  branch: string;
  base: string;
  git: Git;
  /** Runs a generator in this checkout; a rebase that resolved generated files reruns them. */
  exec?: (command: readonly string[]) => Run;
  /** Waits between tries of a command GitHub answered with a server error. */
  pause?: (ms: number) => void;
}): SyncResult {
  const { branch, base } = options;
  const runGit = retryServerErrors(options.git, options.pause);
  const exec = options.exec ?? ((command: readonly string[]): Run => run(command[0]!, command.slice(1), 20 * 60_000));

  let pushed = runGit(["push", "-u", "origin", "HEAD"]);
  if (pushed.status !== 0) {
    // A remote tip this branch once held (an earlier land's push, before a rebase the lane then
    // finished) is this lane's own, so it is rewritten with a lease on exactly that tip.
    const remote = runGit(["ls-remote", "origin", `refs/heads/${branch}`]).stdout.trim().split(/\s+/)[0] ?? "";
    const held = runGit(["reflog", "show", "--format=%H", `refs/heads/${branch}`]).stdout.split("\n").map((line) => line.trim());
    if (/^[0-9a-f]{40}$/.test(remote) && held.includes(remote)) {
      pushed = runGit(["push", "-u", `--force-with-lease=${branch}:${remote}`, "origin", `HEAD:${branch}`]);
    }
  }
  if (pushed.status !== 0) {
    return {
      rebased: false,
      refusal:
        `push failed, and land refuses to force-push a branch it did not push: ${details(pushed)}\n` +
        `   Push it once yourself (git push -u origin ${branch}), or start the branch from origin/${base}.`,
    };
  }

  const fetched = runGit(["fetch", "--no-tags", "origin", base]);
  if (fetched.status !== 0) return { rebased: false, refusal: `fetch origin ${base} failed: ${details(fetched)}` };

  const behind = runGit(["rev-list", "--count", `HEAD..origin/${base}`]);
  const count = Number(behind.stdout.trim());
  if (behind.status !== 0 || !Number.isFinite(count)) {
    return { rebased: false, refusal: `could not count commits behind origin/${base}: ${details(behind)}` };
  }
  if (count === 0) return { rebased: false, refusal: null };
  // Behind but mergeable: the merge commit GitHub makes is what v0's own CI then checks.
  // `merge-tree --write-tree` answers 0 for a clean merge and 1 for a conflict; any other answer is a
  // git older than 2.38, which cannot tell, so the branch is rebased as it was before this check.
  const merge = runGit(["merge-tree", "--write-tree", "--quiet", "HEAD", `origin/${base}`]);
  if (merge.status === 0) return { rebased: false, refusal: null };
  if (merge.status !== 1) console.log(`degraded: git cannot test the merge (${details(merge)}); rebasing onto origin/${base}`);

  // A conflict with one right answer (a generated file, the lane's change note, a suite report, lines
  // both sides only added) never stops a landing: it is resolved here, and generated files are regenerated.
  const rebased = rebaseResolvingGenerated(runGit, `origin/${base}`);
  if (!rebased.ok) {
    const files = rebased.conflicts.length > 0 ? ` in ${rebased.conflicts.join(", ")}` : "";
    return {
      rebased: false,
      refusal: `rebase onto origin/${base} hit a conflict${files}: ${rebased.detail}\n   Resolve it, push, and run land again.`,
    };
  }
  if (needsRegenerate(rebased, diffPaths(base, runGit))) {
    const failed = regenerateAndCommit(runGit, exec);
    if (failed !== null) return { rebased: true, refusal: failed };
  }

  const forced = runGit(forcePushArgs(branch));
  if (forced.status !== 0) {
    return { rebased: true, refusal: `push after the rebase failed: ${details(forced)}` };
  }
  return { rebased: true, refusal: null };
}

function details(result: Run): string {
  return (result.stderr || result.stdout).trim();
}

function firstLine(text: string): string {
  return text.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? text.trim();
}

/** Everything a landing reaches outside itself, so the land test can drive the whole sequence. */
export interface LandIo {
  git: Git;
  github: GitHub;
  /** Runs `--verify`; true when the command passed. */
  verify: (command: string) => boolean;
  log: (line: string) => void;
  error: (line: string) => void;
}

function runVerify(command: string): boolean {
  const result =
    process.platform === "win32"
      ? spawnSync("cmd.exe", ["/d", "/s", "/c", command], { cwd: root, stdio: "inherit" })
      : spawnSync("bash", ["-lc", command], { cwd: root, stdio: "inherit" });
  return (result.status ?? 1) === 0;
}

export interface PrRef {
  number: number;
  url: string;
}

/**
 * Replace a PR's body (or rewrite it from the current one) and, when given, its title, leaving each
 * alone when it already reads the same.
 */
function updatePr(
  number: number,
  next: { body: string | ((current: string) => string); title?: string },
  github: GitHub,
  log = (line: string) => console.log(`land: ${line}`),
): boolean {
  const view = github.pull(number);
  if (!view.ok) {
    console.error(`land: reading PR #${number} failed: ${view.error}`);
    return false;
  }
  const current = view.value;
  const body = typeof next.body === "string" ? next.body : next.body(current.body);
  const patch: { body?: string; title?: string } = {};
  if (current.body.trim() !== body.trim()) patch.body = body;
  if (next.title !== undefined && next.title.trim() !== "" && current.title.trim() !== next.title.trim()) patch.title = next.title;
  const changed = [patch.body !== undefined ? "body" : null, patch.title !== undefined ? "title" : null].filter((part) => part !== null).join(" and ");
  if (changed === "") {
    log(`PR #${number} already reads as given`);
    return true;
  }
  const edited = github.editPull(number, patch);
  if (!edited.ok) {
    console.error(`land: could not update PR #${number} ${changed}: ${edited.error}`);
    return false;
  }
  log(`updated PR #${number} ${changed}`);
  return true;
}

/**
 * Reuse the open PR for `branch`, or open one. A reused PR gets the body and title land was given
 * written over its old ones, so a body left from an earlier run cannot keep a check that reads it red
 * and a title cannot describe work the branch no longer is.
 */
export function ensurePr(options: {
  args: Pick<LandArgs, "base" | "title" | "bodyFile">;
  branch: string;
  summary: string;
  body: PrBody;
  github: GitHub;
  log?: (line: string) => void;
}): PrRef | null {
  const { args, branch, summary, body, github } = options;
  const log = options.log ?? ((line: string) => console.log(`land: ${line}`));

  const listed = github.listPulls({ head: branch, base: args.base, state: "open" });
  if (!listed.ok) {
    console.error(`land: listing PRs failed: ${listed.error}`);
    return null;
  }
  const found = listed.value[0];
  if (found !== undefined) {
    const existing = { number: found.number, url: found.url };
    log(`reusing PR #${existing.number} ${existing.url}`);
    // A body land was given (`--body-file`, or `-m` lines that rewrote the note) rewrites the title too,
    // so a re-close never leaves the first run's title over the new description.
    if (body.explicit && !updatePr(existing.number, { body: body.text, title: args.title ?? summary }, github, log)) return null;
    // A reused PR keeps its body, but its Bends section is rewritten from the diff it now carries.
    const bends = body.bends;
    if (!body.explicit && bends !== undefined && !updatePr(existing.number, { body: (current) => withBends(current, bends) }, github, log)) {
      return null;
    }
    return existing;
  }

  const created = github.createPull({ base: args.base, head: branch, title: args.title ?? summary, body: body.text });
  if (!created.ok) {
    console.error(`land: opening the PR failed: ${created.error}`);
    return null;
  }
  log(`opened PR #${created.value.number} ${created.value.url}`);
  return created.value;
}

/**
 * What GitHub says when a merge is refused because the base moved under the PR, so land rebases
 * instead of reporting a conflict the branch may not have. A real conflict also lands here: the
 * rebase is what tells the two apart.
 */
const BASE_MOVED =
  /base branch was modified|base branch requires that the pull request is up to date|not up to date|out of date|branch is behind|merge commit cannot be cleanly created|pull request has merge conflicts/i;

export function baseMoved(detail: string): boolean {
  return BASE_MOVED.test(detail);
}

/** How many times a merge is tried when GitHub answers that the base moved under it. */
export const MERGE_ATTEMPTS = 3;

/**
 * Merge PR `number` only while its head is `headSha`, the commit whose tree was verified, and return
 * the merge commit. A refusal because another merge just moved the base is tried again after a
 * moment; a real conflict comes back as the refusal, for the caller to rebase.
 */
export function mergeVerified(
  github: GitHub,
  number: number,
  headSha: string,
  pause: (ms: number) => void = sleepSync,
): { ok: true; sha: string } | { ok: false; error: string; baseMoved: boolean } {
  let last = "";
  for (let attempt = 1; attempt <= MERGE_ATTEMPTS; attempt += 1) {
    const merged = github.mergePull(number, headSha);
    if (merged.ok) return { ok: true, sha: merged.value.sha };
    last = merged.error;
    if (!baseMoved(last)) return { ok: false, error: firstLine(last), baseMoved: false };
    if (attempt < MERGE_ATTEMPTS) pause(3_000 * attempt);
  }
  return { ok: false, error: firstLine(last), baseMoved: true };
}

/**
 * Branches no landing deletes, whatever merged from them: the bases, releases, the backup and rescue
 * copies people keep on purpose, and the branch the PR screenshots live on.
 */
const KEPT_BRANCH = /^(?:v\d+|main|pr-shots|(?:backup|rescue)\/.+)$/;

/**
 * Why a landed branch stays on origin, or null when it may go: a {@link KEPT_BRANCH}, or a branch an
 * open PR other than `pr` (the one that just landed it) still has as its head. Not knowing the open
 * PRs keeps it too.
 */
export function landedBranchKept(github: GitHub, branch: string, pr?: number): string | null {
  if (KEPT_BRANCH.test(branch)) return "a branch no landing deletes";
  const open = github.listPulls({ head: branch, state: "open" });
  if (!open.ok) return `its open PRs could not be listed: ${firstLine(open.error)}`;
  const other = open.value.find((row) => row.number !== pr);
  return other === undefined ? null : `PR #${other.number} still has it open`;
}

/** What became of a landed lane's head branch; `warn` is a failure the landing reports and survives. */
export interface BranchCleanup {
  kind: "deleted" | "kept" | "warn";
  line: string;
}

/**
 * After GitHub merged PR `pr` at `landedSha`, delete its head `branch` on origin, so a landed lane
 * leaves no branch behind (the repo's "delete head branches" setting is off, and a batch push would
 * skip it anyway). The branch stays when {@link landedBranchKept} keeps it or when it has moved past
 * the commit that landed. A failed delete is a warning, never a failed landing.
 */
export function deleteLandedBranch(github: GitHub, input: { branch: string; landedSha: string; pr?: number }): BranchCleanup {
  const { branch, landedSha, pr } = input;
  const kept = landedBranchKept(github, branch, pr);
  if (kept !== null) return { kind: "kept", line: `kept origin/${branch}: ${kept}` };
  const head = github.branchHead(branch);
  if (!head.ok) return { kind: "warn", line: `could not read origin/${branch} to delete it: ${firstLine(head.error)}` };
  if (head.value === null) return { kind: "kept", line: `origin/${branch} is already gone` };
  if (head.value !== landedSha) return { kind: "kept", line: `kept origin/${branch}: it moved to ${head.value.slice(0, 8)} after ${landedSha.slice(0, 8)} landed` };
  const deleted = github.deleteBranch(branch);
  if (deleted.ok) return { kind: "deleted", line: `deleted origin/${branch}` };
  if (BRANCH_GONE.test(deleted.error)) return { kind: "kept", line: `origin/${branch} is already gone` };
  return { kind: "warn", line: `could not delete origin/${branch}: ${firstLine(deleted.error)}` };
}

/** Push, rebase and open or reuse the PR: the part that needs the lock, and nothing after it. */
function prepare(args: LandArgs, branch: string, io: LandIo): PrRef | number {
  const sync = syncOntoBase({ branch, base: args.base, git: io.git });
  if (sync.refusal !== null) {
    io.error(sync.refusal);
    return EXIT_COULD_NOT_MERGE;
  }
  io.log(`pushed ${branch}${sync.rebased ? ` and rebased it onto origin/${args.base}` : ""}`);

  const summary = io.git(["log", "-1", "--format=%s"]).stdout.trim() || branch;
  const body = landBody({
    args,
    branch,
    summary,
    added: () => addedOnBranch(args.base, io.git),
    commits: () => branchCommits(args.base, io.git),
    log: io.log,
  });
  // A PR names its bends - assertions deleted, tests skipped, checks disabled - read from the diff,
  // so a reviewer who never opens it still sees them. A clean diff adds no section.
  const diff = io.git(["diff", "--no-color", "-M", "-U0", `origin/${args.base}...HEAD`]);
  const bends = diff.status === 0 ? bendsSection(findBends(diff.stdout)) : undefined;
  if (bends !== undefined) io.log(bends === "" ? "Bends: none in the diff" : "Bends: listed in the PR body");
  const withSection = bends === undefined ? body : { ...body, text: withBends(body.text, bends), bends };
  const pr = ensurePr({ args, branch, summary, body: withSection, github: io.github, log: io.log });
  return pr ?? EXIT_COULD_NOT_MERGE;
}

/** What an author reads when land is done: the PR, and who merges it. */
function handOffLines(pr: PrRef): string[] {
  return [pr.url, "lane:close merges it once its verify:fast receipt covers this head"];
}

export interface LandRun {
  args: LandArgs;
  branch: string;
  /** The repo's landing lock file. */
  lock: string;
  io: LandIo;
  /** Where `--commit` reads and writes fragments; the checkout's `changes/` by default. */
  commitIo?: Pick<CommitOptions, "files" | "read" | "write">;
  /** Waits on the lock are appended here, so the caller can print what the landing spent queueing. */
  waits?: LockWait[];
}

/**
 * Land `branch`: push it, open or reuse its PR, and return. The lock is held only around the push,
 * rebase and PR.
 */
export function landBranch(run: LandRun): number {
  const waits = run.waits ?? [];
  const startedAt = Date.now();
  try {
    if (run.args.commit) {
      const committed = commitLane({
        base: run.args.base,
        branch: run.branch,
        git: run.io.git,
        log: run.io.log,
        refuse: run.io.error,
        allow: run.args.allow,
        messages: run.args.messages,
        ...run.commitIo,
      });
      if (committed.kind === "failed") {
        run.io.error(`land: ${committed.why}`);
        return committed.code ?? EXIT_COULD_NOT_MERGE;
      }
      run.io.log(
        committed.kind === "committed"
          ? `committed ${committed.subject} (${committed.fragment})`
          : "nothing to commit; landing what the branch already has",
      );
    }
    return handOff(run, waits);
  } finally {
    run.io.log(formatTiming(Date.now() - startedAt, waits));
  }
}

/** Push, open, verify: everything before the merge. */
function handOff(run: LandRun, waits: LockWait[]): number {
  const { args, branch, io } = run;
  const prepared = landLocked({ path: run.lock, branch, log: io.log }, () => prepare(args, branch, io), waits);
  if (typeof prepared === "number") return prepared;

  if (args.verify !== undefined) {
    io.log(`verify ${args.verify}`);
    if (!io.verify(args.verify)) {
      io.error(`verify failed: ${args.verify}`);
      return EXIT_VERIFY_FAILED;
    }
  }

  for (const line of handOffLines(prepared)) io.log(line);
  return EXIT_LANDED;
}

function main(): void {
  if (printHelpIfAsked("land", LAND_USAGE)) process.exit(EXIT_LANDED);
  assertCheckoutReady("land", root);
  const args = parseArgs(process.argv.slice(2));

  if (args.bodyFile !== undefined && !existsSync(args.bodyFile)) {
    console.error(`land: --body-file ${args.bodyFile} does not exist`);
    process.exit(EXIT_COULD_NOT_MERGE);
  }

  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
  const refusal = refusalFor(args, branch, args.commit ? "" : git(["status", "--porcelain"]).stdout);
  if (refusal !== null) {
    console.error(`land: ${refusal}`);
    process.exit(EXIT_COULD_NOT_MERGE);
  }

  const code = landBranch({
    args,
    branch,
    lock: lockPath(gitCommonDir(git)),
    io: {
      git: (gitArgs) => git(gitArgs, 120_000),
      github: checkoutGitHub(root),
      verify: runVerify,
      log: (line) => console.log(`land: ${line}`),
      error: (line) => console.error(`land: ${line}`),
    },
  });
  process.exit(code);
}

if (import.meta.main) main();
