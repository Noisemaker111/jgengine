import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { findUp, readPackageJson } from "./pkg";
import { PROJECT_CONFIG_FILE, readProjectConfig } from "./projectConfig";

const USAGE = `usage: jgengine deploy --preview
Build and upload the current scaffolded game to Cloudflare Pages (preview only).
Set JGENGINE_PREVIEW_CF_ACCOUNT_ID, JGENGINE_PREVIEW_CF_API_TOKEN and JGENGINE_PREVIEW_CF_PROJECT.
Use an existing Direct Upload project ending in -preview with production branch no-production.`;
const PREVIEW_BRANCH = "jgengine-preview";
const PRODUCTION_BRANCH = "no-production";
const WRANGLER_VERSION = "4.127.1";
const PROJECT_NAME = /^(?=.{9,63}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?-preview$/;
const PAGES_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pages\.dev$/;
const RUNTIME_ENV = /^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR|XDG_CACHE_HOME|BUN_INSTALL_CACHE_DIR|NPM_CONFIG_CACHE)$/i;
const UNSAFE_ASSET = /^(?:(?:\.env|\.dev\.vars)(?:\.|$)|\.(?:git|ssh|aws|azure|kube|config|gnupg|npmrc|netrc|git-credentials|gcloud|secrets)$|id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$|(?:credentials|secrets|service[-_]account(?:[-_]key)?|application_default_credentials)\.json$)|\.(?:pem|key|p12|pfx|kdbx)$/i;
const WINDOWS = process.platform === "win32";

function runCommand(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, stdio: "inherit" | "ignore") {
  return spawnSync(command, args, { cwd, env, stdio, shell: WINDOWS && command !== "node" }).status;
}

async function previewHost(request: typeof fetch, account: string, token: string, name: string): Promise<string> {
  let response: Response;
  try {
    response = await request(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${name}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("could not reach the Cloudflare Pages API to verify the preview project");
  }
  if (!response.ok) {
    throw new Error(`Cloudflare could not verify the preview project (HTTP ${response.status}); check its name, account and token`);
  }
  const body = await response.json().catch(() => null) as { success?: boolean; result?: Record<string, unknown> } | null;
  const project = body?.result;
  if (body?.success !== true || project?.["name"] !== name ||
      typeof project["subdomain"] !== "string" || !PAGES_HOST.test(project["subdomain"])) {
    throw new Error("Cloudflare did not confirm the expected Pages project and pages.dev address; no upload attempted");
  }
  if (project["production_branch"] !== PRODUCTION_BRANCH || project["source"] != null) {
    throw new Error(`the project must use Direct Upload and have production branch ${PRODUCTION_BRANCH}; no upload attempted`);
  }
  if (!Array.isArray(project["domains"]) || project["domains"].length !== 1 || project["domains"][0] !== project["subdomain"]) {
    throw new Error("the preview project must have only its default pages.dev domain; no upload attempted");
  }
  return project["subdomain"];
}

function validateAssetTree(dir: string, label: string): void {
  const root = lstatSync(dir, { throwIfNoEntry: false });
  if (root === undefined) return;
  if (!root.isDirectory()) throw new Error(`${label} must be a directory, not a symlink or file`);
  const pending = [dir];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    for (const asset of readdirSync(folder, { withFileTypes: true })) {
      if ((!asset.isFile() && !asset.isDirectory()) || UNSAFE_ASSET.test(asset.name) ||
          (folder === dir && asset.name.toLowerCase() === "_worker.js")) {
        throw new Error(`${label} contains a symlink, a credentials file or a Pages Worker; only static game assets may be uploaded`);
      }
      if (asset.isDirectory()) pending.push(join(folder, asset.name));
    }
  }
}

function prepareAssets(dir: string): void {
  validateAssetTree(dir, "preview output");
  if (!lstatSync(join(dir, "index.html"), { throwIfNoEntry: false })?.isFile()) {
    throw new Error("the build did not produce a static index.html in the preview output directory");
  }
  const headers = join(dir, "_headers");
  const existing = existsSync(headers) ? readFileSync(headers, "utf8") : "";
  const rules = existing.split(/\r?\n/).filter(line => !/^\s*(?:!\s*)?x-robots-tag\s*(?::|$)/i.test(line)).join("\n").trimEnd();
  writeFileSync(headers, `${rules ? `${rules}\n\n` : ""}/*\n  X-Robots-Tag: noindex, nofollow\n`);
  writeFileSync(join(dir, "robots.txt"), "User-agent: *\nDisallow: /\n");
}

function confirmedPreview(path: string, project: string, host: string): string | undefined {
  try {
    const receipt = readFileSync(path, "utf8").trim().split("\n").reverse().map(line => JSON.parse(line) as Record<string, unknown>)
      .find(entry => entry?.["type"] === "pages-deploy-detailed" && entry["version"] === 1);
    if (receipt?.["pages_project"] === project && receipt["environment"] === "preview" &&
        (receipt["production_branch"] === undefined || receipt["production_branch"] === PRODUCTION_BRANCH) &&
        typeof receipt["url"] === "string") {
      const url = new URL(receipt["url"]);
      if (url.protocol === "https:" && !url.port && url.href === `${url.origin}/` && url.hostname.split(".").slice(1).join(".") === host) {
        return url.origin;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

interface DeployRuntime {
  cwd: string;
  env: NodeJS.ProcessEnv;
  request: typeof fetch;
  run: typeof runCommand;
}

export async function runDeploy(
  argv: string[],
  { cwd, env, request, run }: DeployRuntime = { cwd: process.cwd(), env: process.env, request: fetch, run: runCommand },
): Promise<number> {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }
  if (argv.length !== 1 || argv[0] !== "--preview") {
    console.error(USAGE);
    return 1;
  }
  try {
    const root = findUp(cwd, dir => existsSync(join(dir, PROJECT_CONFIG_FILE)));
    if (root === null || readProjectConfig(root).template === undefined || typeof readPackageJson(join(root, "package.json"))?.scripts?.["build"] !== "string") {
      throw new Error("run this inside a scaffolded game with jgengine.json and a Vite build script");
    }
    const account = env["JGENGINE_PREVIEW_CF_ACCOUNT_ID"];
    const token = env["JGENGINE_PREVIEW_CF_API_TOKEN"];
    const project = env["JGENGINE_PREVIEW_CF_PROJECT"];
    if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token?.trim() || !project || !PROJECT_NAME.test(project)) {
      throw new Error("set JGENGINE_PREVIEW_CF_ACCOUNT_ID and JGENGINE_PREVIEW_CF_API_TOKEN for a dedicated preview account, and JGENGINE_PREVIEW_CF_PROJECT to a Pages project ending in -preview");
    }
    validateAssetTree(join(root, "public"), "the game's public directory");
    const host = await previewHost(request, account, token, project);
    const staging = mkdtempSync(join(tmpdir(), "jgengine-preview-"));
    try {
      const output = join(staging, "site");
      const lockfile = findUp(root, dir => ["bun.lock", "bun.lockb", "pnpm-lock.yaml", "package-lock.json"].some(file => existsSync(join(dir, file))));
      const toolEnv = Object.fromEntries(Object.entries(env).filter(([key]) => RUNTIME_ENV.test(key)));
      const pm = lockfile === null ? (run("bun", ["--version"], root, toolEnv, "ignore") === 0 ? "bun" : "npm")
        : existsSync(join(lockfile, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(lockfile, "package-lock.json")) ? "npm" : "bun";
      if (WINDOWS && /["%\r\n!]/.test(output)) throw new Error("the Windows temp directory is not a safe path for the build");
      const buildArgs = pm === "bun" ? ["--no-env-file", "run", "build"] : ["run", "build", ...(pm === "npm" ? ["--"] : [])];
      const built = run(pm, [...buildArgs, "--mode", "preview", "--outDir", WINDOWS ? `"${output}"` : output], root, { ...toolEnv, NODE_ENV: "production" }, "inherit");
      if (built !== 0) throw new Error(`the game build failed; check that dependencies are installed and ${pm} is on PATH`);
      prepareAssets(output);

      const installed = run("npm", ["install", "--no-save", "--package-lock=false", "--ignore-scripts", "--no-audit", "--no-fund", `wrangler@${WRANGLER_VERSION}`], staging, toolEnv, "inherit");
      if (installed !== 0) throw new Error(`could not install Wrangler ${WRANGLER_VERSION}; check that Node.js 22.12+ and npm are on PATH and npm can reach its registry`);
      const wrangler = join(staging, "node_modules", "wrangler");
      const entry = join(wrangler, "bin", "wrangler.js");
      if (readPackageJson(join(wrangler, "package.json"))?.version !== WRANGLER_VERSION || !existsSync(entry) || !lstatSync(entry).isFile()) {
        throw new Error(`the isolated npm install did not produce Wrangler ${WRANGLER_VERSION}`);
      }
      const receipt = join(staging, "deployment.jsonl");
      const uploadEnv = { ...toolEnv, CI: "true", WRANGLER_SEND_METRICS: "false", WRANGLER_OUTPUT_FILE_PATH: receipt, CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token };
      if (await previewHost(request, account, token, project) !== host) {
        throw new Error("the Cloudflare Pages project's address changed during preparation; no upload attempted");
      }
      console.error(`jgengine deploy: uploading preview to ${host}…`);
      const upload = run("node", [entry, "pages", "deploy", "site", "--force", "--project-name", project, "--branch", PREVIEW_BRANCH], staging, uploadEnv, "ignore");
      if (upload !== 0) throw new Error("Cloudflare Pages upload failed; check Node/npm, the preview account token's Pages permissions and the Pages asset limits");
      const preview = confirmedPreview(receipt, project, host);
      if (!preview) throw new Error("Wrangler did not confirm a Pages preview deployment; check the project's deployments before retrying");
      console.log(preview);
      return 0;
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } catch (error) {
    console.error(`jgengine deploy: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}
