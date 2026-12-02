/**
 * Keeps big files out of git. Every clone downloads every blob ever committed, so one stray capture,
 * proof tarball or model dump costs every agent and CI run forever, even after it is deleted.
 *
 * A tracked file over the limit fails unless `scripts/large-files-allow.txt` names it. That list is the
 * committed asset packs and fonts that were already over the limit when this check landed; it only
 * shrinks. Screenshots and proofs belong in the PR (attach them), and asset packs belong in the
 * `packs` release mirror (scripts/mirror-assets.ts), not in the tree.
 *
 *   bun run check large-files
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { landingRoot } from "./landing-code";

const LIMIT_BYTES = 1024 * 1024;
const ALLOW_REL = "scripts/large-files-allow.txt";

const root = landingRoot(import.meta.url);
const allowed = new Set(
  readFileSync(join(root, ALLOW_REL), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#")),
);
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter((path) => path !== "");

const offenders: string[] = [];
for (const path of tracked) {
  let size: number;
  try {
    const stat = lstatSync(join(root, path));
    if (!stat.isFile()) continue;
    size = stat.size;
  } catch {
    continue;
  }
  if (size > LIMIT_BYTES && !allowed.has(path)) offenders.push(`  ${path} (${(size / 1024 / 1024).toFixed(1)} MiB)`);
}

if (offenders.length > 0) {
  console.error(
    `\nFiles over ${LIMIT_BYTES / 1024 / 1024} MiB tracked in git (${offenders.length}):\n${offenders.join("\n")}\n\n` +
      "Every clone downloads every committed blob forever, even after the file is deleted.\n" +
      "Screenshots, recordings and proofs: attach them to the PR instead of committing them.\n" +
      "Asset packs: serve them from the packs release mirror (scripts/mirror-assets.ts).\n" +
      `If the file truly must be in the tree, add its path to ${ALLOW_REL} and say why in the PR.\n`,
  );
  process.exit(1);
}

console.log(`check-large-files: clean — no tracked file over ${LIMIT_BYTES / 1024 / 1024} MiB outside ${ALLOW_REL}`);
