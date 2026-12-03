import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runDeploy } from "./deploy";

const project = "test-game-preview";
const account = "0123456789abcdef0123456789abcdef";
const token = "preview-token-for-test";
const playtestUrl = "https://abc123.test-game-preview-abc.pages.dev";
const remote = { name: project, production_branch: "no-production", subdomain: "test-game-preview-abc.pages.dev", domains: ["test-game-preview-abc.pages.dev"], source: null };
const preview = { type: "pages-deploy-detailed", version: 1, pages_project: project, environment: "preview", production_branch: "no-production", url: playtestUrl };
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "jgengine-deploy-test-"));
  writeFileSync(join(root, "jgengine.json"), JSON.stringify({ name: "Test Game", id: "test-game", template: "3d", engine: ["core"] }));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
  writeFileSync(join(root, "package-lock.json"), "{}");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function fixture({
  target = remote as unknown,
  targetAtUpload = target,
  build = (dir: string) => writeFileSync(join(dir, "index.html"), "<title>game</title>"),
  status = 200,
  installStatus = 0,
  uploadStatus = 0,
  receipt = preview,
} = {}) {
  const requests: { url: string; auth: string | null }[] = [];
  const commands: { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; stdio: string }[] = [];
  const steps: string[] = [];
  const policy: Record<string, string> = {};
  const result = {
    cwd: root,
    env: {
      JGENGINE_PREVIEW_CF_ACCOUNT_ID: account,
      JGENGINE_PREVIEW_CF_API_TOKEN: token,
      JGENGINE_PREVIEW_CF_PROJECT: project,
      CLOUDFLARE_API_TOKEN: "unrelated-token",
      CLOUDFLARE_API_BASE_URL: "https://unused.example",
      GITHUB_TOKEN: "unrelated-github-token",
      AWS_SECRET_ACCESS_KEY: "unrelated-aws-key",
      VITE_GAME_SECRET: "unrelated-vite-value",
      NPM_CONFIG_USERCONFIG: "unrelated-npmrc-location",
      PATH: "test-path",
      NPM_CONFIG_CACHE: "test-cache",
      NODE_ENV: "development",
    },
    request: (async (url, init) => {
      steps.push("check");
      requests.push({ url: String(url), auth: new Headers(init?.headers).get("Authorization") });
      return Response.json({ success: status === 200, result: requests.length === 1 ? target : targetAtUpload }, { status });
    }) as typeof fetch,
    run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, stdio: string) {
      commands.push({ command, args, cwd, env, stdio });
      if (command === "npm" && args[0] === "install") {
        steps.push("install");
        if (installStatus !== 0) return installStatus;
        const wrangler = join(cwd, "node_modules", "wrangler");
        mkdirSync(join(wrangler, "bin"), { recursive: true });
        writeFileSync(join(wrangler, "package.json"), JSON.stringify({ version: "4.127.1" }));
        writeFileSync(join(wrangler, "bin", "wrangler.js"), "");
        return 0;
      }
      if (command === "node" && args[1] === "deploy") {
        steps.push("worker");
        return 0;
      }
      if (command !== "node") {
        steps.push("build");
        const output = args.at(-1)!.replace(/^"|"$/g, "");
        mkdirSync(output);
        build(output);
        return 0;
      }
      steps.push("upload");
      for (const file of ["_headers", "robots.txt", "index.html"]) policy[file] = readFileSync(join(cwd, "site", file), "utf8");
      writeFileSync(env["WRANGLER_OUTPUT_FILE_PATH"]!, `${JSON.stringify({ type: "pages-deploy", version: 1, pages_project: project, url: playtestUrl })}\n${JSON.stringify(receipt)}\n`);
      return uploadStatus;
    },
  };
  return { result, requests, commands, policy, steps };
}

test("builds into fresh staging and emits only the actual preview deployment URL", async () => {
  const { result, commands, requests, policy, steps } = fixture({
    build: (dir) => {
      writeFileSync(join(dir, "index.html"), "fresh game");
      writeFileSync(join(dir, "robots.txt"), "Allow: /\n");
      writeFileSync(join(dir, "_headers"), "/*\n  X-Frame-Options: DENY\n  ! X-Robots-Tag\n  x-robots-tag: index\n");
    },
  });
  const stale = join(root, "dist");
  mkdirSync(stale);
  writeFileSync(join(stale, "index.html"), "stale game");
  const nested = join(root, "src");
  mkdirSync(nested);
  result.cwd = nested;
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(await runDeploy(["--preview"], result)).toBe(0);
    expect(log.mock.calls).toEqual([[playtestUrl]]);
  } finally {
    log.mockRestore();
  }
  const request = { url: `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}`, auth: `Bearer ${token}` };
  expect(requests).toEqual([request, request]);
  expect(steps).toEqual(["check", "build", "install", "check", "upload"]);
  const [build, install, upload] = commands;
  const toolEnv = { PATH: "test-path", NPM_CONFIG_CACHE: "test-cache" };
  expect(build).toMatchObject({ command: "npm", cwd: root, args: ["run", "build", "--", "--mode", "preview", "--outDir", expect.any(String)] });
  expect(build?.env).toEqual({ ...toolEnv, NODE_ENV: "production" });
  expect(install).toEqual({ command: "npm", cwd: upload!.cwd, args: ["install", "--no-save", "--package-lock=false", "--ignore-scripts", "--no-audit", "--no-fund", "wrangler@4.127.1"], env: toolEnv, stdio: "inherit" });
  expect(upload).toMatchObject({ command: "node", args: [join(upload!.cwd, "node_modules", "wrangler", "bin", "wrangler.js"), "pages", "deploy", "site", "--force", "--project-name", project, "--branch", "jgengine-preview"], stdio: "ignore" });
  expect(upload?.env).toEqual({ ...toolEnv, CI: "true", WRANGLER_SEND_METRICS: "false", WRANGLER_OUTPUT_FILE_PATH: join(upload!.cwd, "deployment.jsonl"), CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token });
  expect(basename(upload!.cwd)).toStartWith("jgengine-preview-");
  expect(existsSync(upload!.cwd)).toBe(false);
  expect(policy).toEqual({ "index.html": "fresh game", "_headers": "/*\n  X-Frame-Options: DENY\n\n/*\n  X-Robots-Tag: noindex, nofollow\n", "robots.txt": "User-agent: *\nDisallow: /\n" });
  expect(readFileSync(join(stale, "index.html"), "utf8")).toBe("stale game");
});

test("requires explicit preview mode and dedicated credentials and rejects upload overrides", async () => {
  const { result, requests, commands } = fixture();
  for (const argv of [[], ["--prod"], ["--preview", "--branch", "main"], ["--preview", "--project-name", "prod"]]) {
    expect(await runDeploy(argv, result)).toBe(1);
  }
  expect(await runDeploy(["--preview"], { ...result, env: { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } })).toBe(1);
  expect(await runDeploy(["--preview"], { ...result, env: { ...result.env, JGENGINE_PREVIEW_CF_PROJECT: "production" } })).toBe(1);
  expect(requests).toEqual([]);
  expect(commands).toEqual([]);
});

test("refuses inaccessible, Git-connected, malformed and production-target projects before building", async () => {
  for (const options of [
    { status: 403 },
    { target: { ...remote, production_branch: "jgengine-preview" } },
    { target: { ...remote, production_branch: "main" } },
    { target: { ...remote, source: { type: "github" } } },
    { target: { ...remote, subdomain: "some-site.example" } },
    { target: null },
  ]) {
    const { result, commands } = fixture(options);
    expect(await runDeploy(["--preview"], result)).toBe(1);
    expect(commands).toEqual([]);
  }
});

test("refuses incomplete builds, credential files and Pages Workers", async () => {
  for (const file of ["missing", ".env.preview", "_worker.js", ".npmrc", "key.pem", "service-account-key.json"]) {
    const { result, commands } = fixture({ build: dir => {
      if (file === "missing") return;
      writeFileSync(join(dir, "index.html"), "game");
      writeFileSync(join(dir, file), "do not upload");
    } });
    expect(await runDeploy(["--preview"], result)).toBe(1);
    expect(commands.map(entry => entry.command)).toEqual(["npm"]);
  }
});

test("refuses unsafe public files before Vite can copy them to output", async () => {
  const publicDir = join(root, "public");
  mkdirSync(publicDir);
  writeFileSync(join(publicDir, ".netrc"), "do not upload");
  const { result, steps } = fixture();
  expect(await runDeploy(["--preview"], result)).toBe(1);
  expect(steps).toEqual([]);
});

test.skipIf(process.platform === "win32")("refuses symlinked public files and a symlinked public directory before build", async () => {
  const publicDir = join(root, "public");
  const credentials = join(root, ".env.local");
  writeFileSync(credentials, "do not upload");
  mkdirSync(publicDir);
  symlinkSync(credentials, join(publicDir, "looks-like-art.png"));
  const { result, steps } = fixture();
  expect(await runDeploy(["--preview"], result)).toBe(1);
  expect(steps).toEqual([]);
  rmSync(publicDir, { recursive: true });
  symlinkSync(root, publicDir, "dir");
  expect(await runDeploy(["--preview"], result)).toBe(1);
  expect(steps).toEqual([]);
});

test("rechecks after build and tool install and skips upload if project settings changed", async () => {
  for (const targetAtUpload of [
    { ...remote, production_branch: "jgengine-preview" },
    { ...remote, source: { type: "github" } },
    { ...remote, subdomain: "changed.pages.dev" },
  ]) {
    const { result, steps, commands } = fixture({ targetAtUpload });
    expect(await runDeploy(["--preview"], result)).toBe(1);
    expect(steps).toEqual(["check", "build", "install", "check"]);
    expect(existsSync(commands[1]!.cwd)).toBe(false);
  }
});

test("failed Wrangler installation never launches an authenticated subprocess", async () => {
  const { result, steps, commands } = fixture({ installStatus: 1 });
  expect(await runDeploy(["--preview"], result)).toBe(1);
  expect(steps).toEqual(["check", "build", "install"]);
  expect(existsSync(commands[1]!.cwd)).toBe(false);
});

test.skipIf(process.platform === "win32")("refuses symlinks instead of uploading files outside the build", async () => {
  const { result, commands } = fixture({ build: dir => {
    writeFileSync(join(dir, "index.html"), "game");
    symlinkSync(join(root, "package.json"), join(dir, "outside"));
  } });
  expect(await runDeploy(["--preview"], result)).toBe(1);
  expect(commands).toHaveLength(1);
});

test("a Wrangler failure or unconfirmed target is not reported as a successful preview", async () => {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    for (const options of [
      { uploadStatus: 1 },
      { receipt: { ...preview, environment: "production" } },
      { receipt: { ...preview, pages_project: "other-preview" } },
      { receipt: { ...preview, url: `https://${remote.subdomain}` } },
      { receipt: { ...preview, url: `${playtestUrl}.example` } },
    ]) {
      const { result, commands } = fixture(options);
      expect(await runDeploy(["--preview"], result)).toBe(1);
      expect(existsSync(commands[1]!.cwd)).toBe(false);
    }
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

const workersToken = "workers-token-for-test";
const workerName = "jgengine-preview-test-game-jgengine-preview";
const workerUrl = `https://${workerName}.preview-account.workers.dev`;

function backendFixture({ secrets = [] as { name: string }[], deployment = { backend: "cloudflare", version: "dev" } as unknown, workerStatus = 0 } = {}) {
  writeFileSync(join(root, "jgengine.json"), JSON.stringify({ name: "Test Game", id: "test-game", template: "3d", engine: ["core", "cloudflare"], backend: { entry: "backend/index.ts" } }));
  mkdirSync(join(root, "backend"));
  writeFileSync(join(root, "backend", "index.ts"), "export default {};\n");
  const base = fixture();
  const secretCalls: { method: string; auth: string | null; body: unknown }[] = [];
  const workerConfigs: Record<string, unknown>[] = [];
  base.result.env = { ...base.result.env, JGENGINE_PREVIEW_CF_WORKERS_TOKEN: workersToken, JGENGINE_PREVIEW_CF_WORKERS_SUBDOMAIN: "preview-account" };
  base.result.request = (async (url, init) => {
    const href = String(url);
    if (href.includes("/pages/projects/")) {
      base.steps.push("check");
      base.requests.push({ url: href, auth: new Headers(init?.headers).get("Authorization") });
      return Response.json({ success: true, result: remote });
    }
    if (href === `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${workerName}/secrets`) {
      const method = init?.method ?? "GET";
      base.steps.push(`secrets ${method}`);
      secretCalls.push({ method, auth: new Headers(init?.headers).get("Authorization"), body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      return Response.json({ success: true, result: method === "GET" ? secrets : null });
    }
    if (href === `${workerUrl}/_jg/deployment`) {
      base.steps.push("verify");
      return Response.json(deployment);
    }
    throw new Error(`unexpected request ${href}`);
  }) as typeof fetch;
  const run = base.result.run;
  base.result.run = (command, args, cwd, env, stdio) => {
    if (command === "node" && args[1] === "deploy") workerConfigs.push(JSON.parse(readFileSync(args[3]!, "utf8")) as Record<string, unknown>);
    const status = run(command, args, cwd, env, stdio);
    return command === "node" && args[1] === "deploy" ? workerStatus : status;
  };
  return { ...base, secretCalls, workerConfigs };
}

test("a game with a backend deploys its preview Worker first and builds the client against it", async () => {
  const { result, commands, steps, secretCalls, workerConfigs } = backendFixture();
  const log = spyOn(console, "log").mockImplementation(() => {});
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(await runDeploy(["--preview"], result)).toBe(0);
    expect(log.mock.calls).toEqual([[playtestUrl]]);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  expect(steps).toEqual(["check", "install", "secrets GET", "worker", "secrets PUT", "verify", "build", "check", "upload"]);
  const [, worker, build, upload] = commands;
  const toolEnv = { PATH: "test-path", NPM_CONFIG_CACHE: "test-cache" };
  expect(worker).toMatchObject({ command: "node", args: [expect.stringMatching(/wrangler\.js$/), "deploy", "--config", join(root, ".jgengine", "preview", "wrangler.json")], cwd: join(root, ".jgengine", "preview") });
  expect(worker?.env).toEqual({ ...toolEnv, CI: "true", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: workersToken });
  expect(workerConfigs[0]).toMatchObject({ name: workerName, main: "worker.ts", tsconfig: "tsconfig.json" });
  expect(readFileSync(join(root, ".jgengine", "preview", "worker.ts"), "utf8")).toContain('import definition from "../../backend/index.ts";');
  expect(build?.env).toEqual({ ...toolEnv, NODE_ENV: "production", VITE_JG_BACKEND_URL: workerUrl });
  expect(upload?.env?.["CLOUDFLARE_API_TOKEN"]).toBe(token);
  expect(secretCalls.map((call) => call.auth)).toEqual([`Bearer ${workersToken}`, `Bearer ${workersToken}`]);
  expect(secretCalls[1]?.body).toMatchObject({ name: "JG_AUTH_SECRET", type: "secret_text", text: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
});

test("a redeploy keeps the Worker's existing auth secret", async () => {
  const { result, steps } = backendFixture({ secrets: [{ name: "JG_AUTH_SECRET" }] });
  const log = spyOn(console, "log").mockImplementation(() => {});
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(await runDeploy(["--preview"], result)).toBe(0);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  expect(steps).not.toContain("secrets PUT");
});

test("a Worker name outside the preview prefix is refused before any network call", async () => {
  for (const name of ["test-game", "jgengine-site", "jgengine-preview-"]) {
    const { result, requests, commands, steps } = backendFixture();
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runDeploy(["--preview"], { ...result, workerName: () => name })).toBe(1);
      expect(error.mock.calls.join("\n")).toContain("Refusing to deploy Worker");
    } finally {
      error.mockRestore();
    }
    expect([requests, commands, steps]).toEqual([[], [], []]);
    rmSync(join(root, "backend"), { recursive: true });
  }
});

test("a game with a backend needs the Workers token and subdomain before any network call", async () => {
  const { result, steps } = backendFixture();
  for (const env of [
    { JGENGINE_PREVIEW_CF_WORKERS_TOKEN: "" },
    { JGENGINE_PREVIEW_CF_WORKERS_SUBDOMAIN: undefined },
    { JGENGINE_PREVIEW_CF_WORKERS_SUBDOMAIN: "evil.example/x" },
  ]) {
    expect(await runDeploy(["--preview"], { ...result, env: { ...result.env, ...env } })).toBe(1);
  }
  expect(steps).toEqual([]);
});

test("a failed Worker deploy or a Worker that is not a JGengine backend stops before the client build", async () => {
  for (const options of [{ workerStatus: 1 }, { deployment: { backend: "convex" } }]) {
    const { result, steps } = backendFixture(options);
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runDeploy(["--preview"], result)).toBe(1);
    } finally {
      error.mockRestore();
    }
    expect(steps).not.toContain("build");
    expect(steps).not.toContain("upload");
    rmSync(join(root, "backend"), { recursive: true });
  }
});
