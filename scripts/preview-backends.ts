import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { assertPreviewWorkerName, generateBackendFiles, PREVIEW_WORKER_PREFIX, previewWorkerName, writeBackendProject } from "../packages/jgengine/src/backend";
import { deployPreviewWorker, runCommand, toolEnvironment } from "../packages/jgengine/src/deploy";
import { PROJECT_CONFIG_FILE, readProjectConfig } from "../packages/jgengine/src/projectConfig";
import { addPreviewBackends } from "./repo-preview";

const repoRoot = resolve(import.meta.dirname, "..");
const wrangler = join(repoRoot, "apps", "web", "node_modules", "wrangler", "bin", "wrangler.js");
const BUNDLE = "worker.js";
const INDEX = "games.json";

/** Every game in `games/` whose jgengine.json declares a backend. */
export function backendGames(gamesDir = join(repoRoot, "games")): { id: string; root: string; entry: string }[] {
  return readdirSync(gamesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(gamesDir, entry.name, PROJECT_CONFIG_FILE)))
    .flatMap((entry) => {
      const root = join(gamesDir, entry.name);
      const config = readProjectConfig(root);
      return config.backend === undefined ? [] : [{ id: config.id, root, entry: config.backend.entry }];
    });
}

/**
 * Bundle each game's backend Worker into `<out>/<game>/worker.js` without deploying it. This runs in the
 * untrusted build job, which has no Cloudflare credentials; the publish job deploys the bundle as it is.
 */
function bundle(out: string): void {
  const games = backendGames();
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, INDEX), JSON.stringify(games.map((game) => game.id)));
  for (const game of games) {
    const project = writeBackendProject({ root: game.root, entry: game.entry, name: `${PREVIEW_WORKER_PREFIX}${game.id}`, outDir: join(out, game.id, "project") });
    const status = spawnSync("node", [wrangler, "deploy", "--dry-run", "--outdir", join(out, game.id), "--config", project], {
      cwd: join(out, game.id, "project"), stdio: "inherit", env: { ...toolEnvironment(process.env), CI: "true", WRANGLER_SEND_METRICS: "false" },
    }).status;
    if (status !== 0 || !existsSync(join(out, game.id, BUNDLE))) throw new Error(`could not bundle the ${game.id} backend`);
    console.log(`bundled the ${game.id} backend`);
  }
}

/**
 * Deploy each bundled backend as `jgengine-preview-<game>-<branch>` and record the Workers in the preview's
 * `__preview.json`, so the games on that preview connect to them.
 */
async function deploy(bundles: string, branch: string, assets: string): Promise<void> {
  const account = process.env["CLOUDFLARE_ACCOUNT_ID"];
  const token = process.env["JGENGINE_PREVIEW_CF_WORKERS_TOKEN"];
  const subdomain = process.env["JGENGINE_PREVIEW_CF_WORKERS_SUBDOMAIN"];
  if (!account || !/^[a-f0-9]{32}$/.test(account) || !token || !subdomain || !/^[a-z0-9-]+$/.test(subdomain)) {
    throw new Error("set CLOUDFLARE_ACCOUNT_ID, JGENGINE_PREVIEW_CF_WORKERS_TOKEN and JGENGINE_PREVIEW_CF_WORKERS_SUBDOMAIN");
  }
  const backends: Record<string, string> = {};
  for (const game of JSON.parse(readFileSync(join(bundles, INDEX), "utf8")) as string[]) {
    const name = previewWorkerName(game, branch);
    const { config } = generateBackendFiles({ name, entryImport: "./worker.js" });
    const configPath = join(bundles, game, "wrangler.json");
    writeFileSync(configPath, `${JSON.stringify({ ...config, main: BUNDLE, no_bundle: true }, null, 2)}\n`);
    const url = `https://${name}.${subdomain}.workers.dev`;
    await deployPreviewWorker({ request: fetch, run: runCommand }, configPath, { name, url, token }, account, wrangler, toolEnvironment(process.env));
    backends[game] = url;
  }
  if (Object.keys(backends).length > 0) addPreviewBackends(assets, backends);
}

/** Delete the preview Workers of a closed pull request: every `jgengine-preview-<game>-pr-<n>` script. */
async function cleanup(pr: string): Promise<void> {
  const account = process.env["CLOUDFLARE_ACCOUNT_ID"];
  const token = process.env["JGENGINE_PREVIEW_CF_WORKERS_TOKEN"];
  if (!account || !/^[a-f0-9]{32}$/.test(account) || !token || !/^[1-9][0-9]*$/.test(pr)) throw new Error("set CLOUDFLARE_ACCOUNT_ID and JGENGINE_PREVIEW_CF_WORKERS_TOKEN, and pass a PR number");
  const scripts = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts`;
  const headers = { Authorization: `Bearer ${token}` };
  const listed = await fetch(scripts, { headers });
  const body = await listed.json() as { success?: boolean; result?: { id?: unknown }[] };
  if (!listed.ok || body.success !== true || !Array.isArray(body.result)) throw new Error(`Cloudflare could not list Worker scripts (HTTP ${listed.status})`);
  for (const script of body.result) {
    const name = typeof script.id === "string" ? script.id : "";
    if (!name.startsWith(PREVIEW_WORKER_PREFIX) || !name.endsWith(`-pr-${pr}`)) continue;
    assertPreviewWorkerName(name);
    const removed = await fetch(`${scripts}/${name}?force=true`, { method: "DELETE", headers });
    if (!removed.ok) throw new Error(`Cloudflare did not delete ${name} (HTTP ${removed.status})`);
    console.log(`deleted ${name}`);
  }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "bundle" && args.length === 1) bundle(resolve(args[0]!));
  else if (command === "deploy" && args.length === 3) await deploy(resolve(args[0]!), args[1]!, resolve(args[2]!));
  else if (command === "cleanup" && args.length === 1) await cleanup(args[0]!);
  else {
    console.error("usage: bun scripts/preview-backends.ts bundle <out> | deploy <bundles> <branch> <preview-assets> | cleanup <pr>");
    process.exit(1);
  }
}
