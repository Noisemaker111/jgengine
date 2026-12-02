import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";

import { findDuplicateShots } from "./shotProvenance";

/**
 * Publish PR screenshots to the `pr-shots` branch of the separate archive repository
 * (Noisemaker111/jgengine-pr-shots) without touching this checkout.
 *
 * The archive lives outside jgengine because every clone downloads every blob a branch ever held:
 * as a jgengine branch it was ~1.6 GiB of a 2.2 GiB clone. Uploading PNGs through the GitHub
 * contents API means hand-carrying ~80 KB of base64 as a tool argument, which mangles reliably, so
 * this builds the commit in a throwaway bare repository on top of a depth-1, blob-less fetch of the
 * archive (trees only, a few MB) and pushes it. The push uses your global git credentials and
 * identity, since the scratch repository has no config of its own. `PR_SHOTS_REMOTE` overrides the
 * archive URL. Prints the raw.githubusercontent URLs to paste into a PR body.
 *
 *   bun run pr:shots shots/foo-play.png shots/foo-ui.png
 *   bun run pr:shots --branch claude/123-thing --dir claude/123-thing shots/*.png
 *   bun run pr:shots --dry shots/foo.png        # print URLs, push nothing
 */

const ARCHIVE_REPO = "Noisemaker111/jgengine-pr-shots";
const ARCHIVE_URL = process.env["PR_SHOTS_REMOTE"] ?? `https://github.com/${ARCHIVE_REPO}.git`;
const ARCHIVE_BRANCH = "pr-shots";

interface Args {
  files: string[];
  allowIdentical: boolean;
  dir: string | null;
  branch: string | null;
  message: string | null;
  dry: boolean;
}

function git(args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync("git", args, { encoding: "utf8", env: env ?? process.env }).trim();
}

function tryGit(args: string[]): string | null {
  try {
    return git(args);
  } catch {
    return null;
  }
}

function parseArgs(argv: string[]): Args {
  const files: string[] = [];
  let allowIdentical = false;
  let dir: string | null = null;
  let branch: string | null = null;
  let message: string | null = null;
  let dry = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--dir") dir = argv[++i] ?? null;
    else if (arg === "--branch") branch = argv[++i] ?? null;
    else if (arg === "--message" || arg === "-m") message = argv[++i] ?? null;
    else if (arg === "--dry" || arg === "--dry-run") dry = true;
    else if (arg === "--allow-identical") allowIdentical = true;
    else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (arg.startsWith("-")) fail(`unknown flag: ${arg}`);
    else files.push(arg);
  }
  return { files, dir, branch, message, dry, allowIdentical };
}

function printHelp(): void {
  process.stdout.write(
    [
      `Publish PR screenshots to the ${ARCHIVE_BRANCH} branch of ${ARCHIVE_REPO}.`,
      "",
      "  bun run pr:shots <file.png> [more.png ...]",
      "",
      "Flags:",
      "  --branch <name>   PR branch these shots belong to (default: current branch)",
      "  --dir <subdir>    Path under pr-shots/ to store them (default: the branch name)",
      "  -m, --message <s> Commit message (default: derived)",
      "  --dry             Print the raw URLs and do nothing else",
      "  --allow-identical Publish byte-identical images anyway (default: refuse)",
      "",
      "Never touches this checkout: the commit is built in a throwaway bare repository.",
      "Prints the raw.githubusercontent.com URLs to embed in the PR body.",
      "",
    ].join("\n"),
  );
}

function fail(message: string): never {
  process.stderr.write(`pr-shots: ${message}\n`);
  process.exit(1);
}

const parsed = parseArgs(process.argv.slice(2));
if (parsed.files.length === 0) {
  printHelp();
  fail("no files given");
}
for (const file of parsed.files) {
  if (!existsSync(file) || !statSync(file).isFile()) fail(`not a file: ${file}`);
}

// A before/after pair that is the same image is the loudest possible "nothing changed",
// and it is invisible in a PR body — both embeds render the same picture.
if (!parsed.allowIdentical) {
  const duplicates = findDuplicateShots(parsed.files.map((path) => ({ path, bytes: readFileSync(path) })));
  for (const group of duplicates) {
    process.stderr.write(`pr-shots: these are the same image, byte for byte: ${group.join(", ")}\n`);
  }
  if (duplicates.length > 0) {
    fail(
      "refusing to publish duplicate images — a before/after pair that never changed proves nothing. " +
        "Re-capture, or pass --allow-identical if the repetition is intended.",
    );
  }
}

const symbolicHead = tryGit(["symbolic-ref", "-q", "HEAD"]);
const branch =
  parsed.branch ??
  (symbolicHead !== null
    ? symbolicHead.replace(/^refs\/heads\//, "")
    : fail("detached HEAD — pass --branch <name> so shots land under the right PR dir"));
const subdir = (parsed.dir ?? branch).replace(/^\/+|\/+$/g, "");
const rawUrl = (name: string): string =>
  `https://raw.githubusercontent.com/${ARCHIVE_REPO}/${ARCHIVE_BRANCH}/${ARCHIVE_BRANCH}/${subdir}/${name}`;

const uploads = parsed.files.map((file) => ({
  file,
  name: basename(file),
  path: `${ARCHIVE_BRANCH}/${subdir}/${basename(file)}`,
}));

/**
 * Markdown that actually renders in a PR body for this file type. Images —
 * including animated PNG/GIF/WebP clips from `drive --record` — embed inline
 * via GitHub's camo proxy. Raw video files never play inline on GitHub (only
 * cookie-gated drag-and-drop attachments do), so they get a labeled download
 * link; prefer the animated-PNG record path for inline evidence.
 */
function embedMarkdown(name: string): string {
  const stem = name.replace(/\.[^.]+$/, "");
  const ext = name.slice(stem.length).toLowerCase();
  if ([".mp4", ".webm", ".mov"].includes(ext)) return `[▶ ${name} (download to play)](${rawUrl(name)})`;
  return `![${stem}](${rawUrl(name)})`;
}

if (parsed.dry) {
  for (const { name } of uploads) process.stdout.write(`${rawUrl(name)}\n`);
  process.exit(0);
}

const scratch = mkdtempSync(join(tmpdir(), "pr-shots-"));
const scratchEnv: NodeJS.ProcessEnv = { ...process.env, GIT_DIR: scratch, GIT_INDEX_FILE: join(scratch, "index"), GIT_NO_LAZY_FETCH: "1" };
for (const name of ["GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE"]) delete scratchEnv[name];

let commit: string;
try {
  git(["init", "-q", "--bare", scratch], scratchEnv);
  git(["remote", "add", "archive", ARCHIVE_URL], scratchEnv);
  git(["config", "remote.archive.promisor", "true"], scratchEnv);
  git(["config", "remote.archive.partialclonefilter", "blob:none"], scratchEnv);
  git(["fetch", "-q", "--depth=1", "--filter=blob:none", "archive", ARCHIVE_BRANCH], scratchEnv);
  const baseCommit = git(["rev-parse", "FETCH_HEAD"], scratchEnv);
  git(["read-tree", baseCommit], scratchEnv);
  for (const { file, path } of uploads) {
    const blob = git(["hash-object", "-w", "--path", path, file], scratchEnv);
    git(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], scratchEnv);
  }
  // The archive's blobs were never fetched; plain write-tree would download all of them to check they exist.
  const tree = git(["write-tree", "--missing-ok"], scratchEnv);
  commit = git(["commit-tree", tree, "-p", baseCommit, "-m", parsed.message ?? `Add PR shots for ${subdir}`], scratchEnv);
  git(["push", "-q", "archive", `${commit}:refs/heads/${ARCHIVE_BRANCH}`], scratchEnv);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

process.stdout.write(`pushed ${uploads.length} shot(s) to ${ARCHIVE_REPO} ${ARCHIVE_BRANCH} (${commit.slice(0, 8)})\n\n`);
for (const { name } of uploads) process.stdout.write(`${embedMarkdown(name)}\n`);
