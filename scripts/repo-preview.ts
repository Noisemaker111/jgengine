import { lstatSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const runtimeRoutes = [
  "/api/github-proxy",
  "/api/github-contributions",
  "/llms.txt",
  "/llms-full.txt",
  "/agents.md",
];

const forbiddenRoots = new Set(["_worker.js", "_redirects", "_routes.json", "functions", "wrangler.toml", "wrangler.json", "wrangler.jsonc"]);
const maxFileBytes = 25 * 1024 * 1024;

export function preparePreview(directory: string, branch: string, commit: string): void {
  if (!/^(main|pr-[1-9][0-9]*)$/.test(branch) || !/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error("Expected preview branch main or pr-<number> and a full commit SHA");
  }
  if (!lstatSync(directory).isDirectory()) throw new Error("Expected a real preview asset directory");
  let count = 0;
  function visit(dir: string): void {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (dir === directory && forbiddenRoots.has(name)) throw new Error(`Unexpected deployment control file: ${name}`);
      const entry = lstatSync(path);
      if (entry.isDirectory()) visit(path);
      else {
        if (!entry.isFile()) throw new Error(`Not a regular file: ${path}`);
        if (entry.size > maxFileBytes) throw new Error(`Exceeds the Pages 25 MiB asset limit: ${path}`);
        count++;
      }
    }
  }
  visit(directory);
  if (count + 4 > 20_000) throw new Error("Exceeds the Pages 20,000 asset limit");
  const expected = ["index.html", "games.html", "play/index.html"];
  if (branch === "main") expected.push("previews.html");
  for (const name of expected) {
    if (!lstatSync(join(directory, name)).isFile()) throw new Error(`Missing preview entry: ${name}`);
  }
  writeFileSync(join(directory, "__preview.json"), JSON.stringify({ branch, commit }));
  writeFileSync(join(directory, "_headers"), [
    "/*",
    "  X-Robots-Tag: noindex, nofollow",
    "/assets/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "/play/assets/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "/play/*",
    "  Content-Security-Policy: connect-src 'self' blob: http://127.0.0.1:3210 http://127.0.0.1:3211 ws://127.0.0.1:3210 ws://127.0.0.1:4625",
    "/__preview.json",
    "  Cache-Control: no-store",
    "  Access-Control-Allow-Origin: *",
    "",
  ].join("\n"));
  writeFileSync(join(directory, "_routes.json"), JSON.stringify({ version: 1, include: runtimeRoutes, exclude: [] }));
  writeFileSync(join(directory, "robots.txt"), "User-agent: *\nDisallow: /\n");
}

if (import.meta.main) {
  const [directory, branch, commit] = process.argv.slice(2);
  if (directory === undefined || branch === undefined || commit === undefined) {
    console.error("Usage: bun scripts/repo-preview.ts <built client directory> <branch> <commit>");
    process.exit(1);
  }
  preparePreview(resolve(directory), branch, commit);
}
