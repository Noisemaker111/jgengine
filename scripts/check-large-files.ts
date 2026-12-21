/**
 * Keeps big files out of git. Every clone downloads every blob ever committed, so one stray capture,
 * proof tarball or model dump costs every agent and CI run forever, even after it is deleted.
 *
 * It measures what the next commit would store, not the worktree: each blob in the index, plus every
 * untracked file that is not ignored (the landing adds those). A file over the limit fails unless
 * `scripts/large-files-allow.txt` names it. That list is the committed asset packs and fonts that were
 * already over the limit when this check landed; it only shrinks. Screenshots and proofs belong on
 * the PR (attach them), and asset packs belong in the `packs` release mirror (scripts/mirror-assets.ts).
 * Every verify:fast runs it, whatever the diff touched.
 *
 *   bun run check large-files
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { fileURLToPath } from "node:url";

const LIMIT_BYTES = 1024 * 1024;
const ALLOW_REL = "scripts/large-files-allow.txt";

const root = fileURLToPath(new URL("..", import.meta.url));

function git(args: string[], input?: string): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", input, maxBuffer: 256 * 1024 * 1024 });
}

const allowed = new Set(
  readFileSync(join(root, ALLOW_REL), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#")),
);

const sizes = new Map<string, number>();

const staged = git(["ls-files", "-s", "-z"])
  .split("\0")
  .filter((entry) => entry !== "")
  .map((entry) => {
    const [meta, path] = entry.split("\t") as [string, string];
    const [mode, oid] = meta.split(" ") as [string, string];
    return { mode, oid, path };
  })
  .filter(({ mode }) => mode !== "160000" && mode !== "120000");
const blobSizes = git(["cat-file", "--batch-check=%(objectsize)"], staged.map(({ oid }) => oid).join("\n") + "\n").split("\n");
staged.forEach(({ path }, i) => sizes.set(path, Number(blobSizes[i])));

for (const path of git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0")) {
  if (path === "") continue;
  const stat = lstatSync(join(root, path));
  if (stat.isFile()) sizes.set(path, stat.size);
}

const offenders = [...sizes]
  .filter(([path, size]) => size > LIMIT_BYTES && !allowed.has(path))
  .map(([path, size]) => `  ${path} (${(size / 1024 / 1024).toFixed(1)} MiB)`);

if (offenders.length > 0) {
  console.error(
    `\nFiles over ${LIMIT_BYTES / 1024 / 1024} MiB headed into git (${offenders.length}):\n${offenders.join("\n")}\n\n` +
      "Every clone downloads every committed blob forever, even after the file is deleted.\n" +
      "Screenshots, recordings and proofs: attach them to the PR instead of committing them.\n" +
      "Asset packs: serve them from the packs release mirror (scripts/mirror-assets.ts).\n" +
      `If the file truly must be in the tree, add its path to ${ALLOW_REL} and say why in the PR.\n`,
  );
  process.exit(1);
}

console.log(`check-large-files: clean — nothing over ${LIMIT_BYTES / 1024 / 1024} MiB headed into git outside ${ALLOW_REL}`);
