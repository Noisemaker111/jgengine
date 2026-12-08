// Plan, deploy or destroy this repo's Cloudflare stack (alchemy.run.ts) for a stage: `bun run cloudflare plan`, or `bun run cloudflare deploy try1` for a throwaway copy.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { CLOUDFLARE_ACCOUNT } from "../apps/web/worker.settings";
import { printHelpIfAsked } from "./script-help";

const CLOUDFLARE_USAGE = {
  summary: "plan, deploy or destroy jgengine.com, llmville and the preview Pages project (alchemy.run.ts) on one stage",
  usage: "bun run cloudflare <plan|deploy|destroy> [stage] [alchemy flags]",
  example: "bun run cloudflare plan",
  flags: [
    { flag: "stage", detail: "prod (default) is the live site; any other name is a throwaway copy with its own Workers and Pages project" },
    { flag: "alchemy flags", detail: "passed through, e.g. --include Site to deploy one resource" },
  ],
};

const ACTIONS = ["plan", "deploy", "destroy"] as const;
type Action = (typeof ACTIONS)[number];

export interface CloudflareCommand {
  action: Action;
  stage: string;
  extra: string[];
}

/** Reads `<action> [stage] [flags]`; refuses destroying production, which is done by hand. */
export function parseCloudflareArgs(argv: readonly string[]): CloudflareCommand {
  const [action, ...rest] = argv;
  if (!ACTIONS.includes(action as Action)) throw new Error(`Unknown action ${action ?? "(none)"}: use ${ACTIONS.join(", ")}.`);
  const stage = rest[0] !== undefined && !rest[0].startsWith("-") ? rest.shift()! : "prod";
  if (!/^[a-z][a-z0-9-]{0,20}$/.test(stage)) throw new Error(`Stage ${stage} must be lowercase letters, digits and dashes (it becomes part of Worker names).`);
  if (action === "destroy" && stage === "prod") throw new Error("Refused: taking jgengine.com down is done by hand, not by this script.");
  return { action: action as Action, stage, extra: rest };
}

/** The Alchemy CLI call for a parsed command; plan never prompts, deploy and destroy never ask twice. */
export function alchemyArgs({ action, stage, extra }: CloudflareCommand): string[] {
  return [action, "--stage", stage, "--no-input", ...(action === "plan" ? [] : ["--yes"]), ...extra];
}

/**
 * The asset check every site upload runs first, the way wrangler ran it from the built wrangler.json: a build with
 * missing models, LUTs or HDRIs never goes live (2026-11-10, issue #3114). Only a deploy uploads.
 */
export function checkBeforeUpload({ action }: CloudflareCommand): string[] | undefined {
  return action === "deploy" ? ["scripts/check-site-assets.ts", "--before-upload"] : undefined;
}

/** CI sets CLOUDFLARE_API_TOKEN; a PC borrows wrangler's login (Alchemy's own profile holds none). */
function cloudflareToken(root: string): string {
  if (process.env["CLOUDFLARE_API_TOKEN"]) return process.env["CLOUDFLARE_API_TOKEN"];
  const login = spawnSync("bunx", ["wrangler", "auth", "token", "--json"], { cwd: join(root, "apps", "web"), encoding: "utf8", shell: process.platform === "win32" });
  const start = (login.stdout ?? "").indexOf("{");
  const token = login.status === 0 && start >= 0 ? (JSON.parse(login.stdout.slice(start)) as { token?: string }).token : undefined;
  if (!token) throw new Error("No Cloudflare login: set CLOUDFLARE_API_TOKEN or run `bunx wrangler login` in apps/web. Nothing was changed.");
  return token;
}

if (import.meta.main) {
  if (printHelpIfAsked("cloudflare", CLOUDFLARE_USAGE)) process.exit(0);
  const root = fileURLToPath(new URL("..", import.meta.url));
  const command = parseCloudflareArgs(process.argv.slice(2));
  // The site is uploaded as built (it needs this machine's game models); `bun run deploy:site` builds and checks it first.
  if (command.action !== "destroy" && !existsSync(join(root, "apps", "web", "dist", "server", "index.js"))) {
    console.error("cloudflare: apps/web/dist is not built. Run `bun run deploy:site` for production, or `bun --cwd=apps/web run build:checked` first. Nothing was changed.");
    process.exit(1);
  }
  const check = checkBeforeUpload(command);
  if (check && spawnSync(process.execPath, check, { cwd: root, stdio: "inherit" }).status !== 0) process.exit(1);
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: CLOUDFLARE_ACCOUNT, CLOUDFLARE_API_TOKEN: cloudflareToken(root) };
  const cli = join(root, "node_modules", "alchemy", "bin", "cli.js");
  const result = spawnSync(process.execPath, [cli, ...alchemyArgs(command)], { cwd: root, env, stdio: "inherit" });
  process.exit(result.status ?? 1);
}
