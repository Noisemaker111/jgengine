import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runDeploy } from "./deploy";

const project = "test-game-preview";
const account = "0123456789abcdef0123456789abcdef";
const token = "preview-token-for-test";
const playtestUrl = "https://abc123.test-game-preview-abc.pages.dev";
const remote = { name: project, production_branch: "no-production", subdomain: "test-game-preview-abc.pages.dev", source: null };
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
  build = (dir: string) => writeFileSync(join(dir, "index.html"), "<title>game</title>"),
  status = 200,
  uploadStatus = 0,
  receipt = preview,
} = {}) {
  const requests: { url: string; auth: string | null }[] = [];
  const commands: { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; stdio: string }[] = [];
  const policy: Record<string, string> = {};
  const result = {
    cwd: root,
    env: {
      JGENGINE_PREVIEW_CF_ACCOUNT_ID: account,
      JGENGINE_PREVIEW_CF_API_TOKEN: token,
      JGENGINE_PREVIEW_CF_PROJECT: project,
      CLOUDFLARE_API_TOKEN: "unrelated-token",
      CLOUDFLARE_API_BASE_URL: "https://unused.example",
      NODE_ENV: "development",
    },
    request: (async (url, init) => {
      requests.push({ url: String(url), auth: new Headers(init?.headers).get("Authorization") });
      return Response.json({ success: status === 200, result: target }, { status });
    }) as typeof fetch,
    run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, stdio: string) {
      commands.push({ command, args, cwd, env, stdio });
      if (command !== "npx") {
        const output = args.at(-1)!.replace(/^"|"$/g, "");
        mkdirSync(output);
        build(output);
        return 0;
      }
      for (const file of ["_headers", "robots.txt", "index.html"]) policy[file] = readFileSync(join(cwd, "site", file), "utf8");
      writeFileSync(env["WRANGLER_OUTPUT_FILE_PATH"]!, `${JSON.stringify({ type: "pages-deploy", version: 1, pages_project: project, url: playtestUrl })}\n${JSON.stringify(receipt)}\n`);
      return uploadStatus;
    },
  };
  return { result, requests, commands, policy };
}

test("builds into fresh staging and emits only the actual preview deployment URL", async () => {
  const { result, commands, requests, policy } = fixture({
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
  expect(requests).toEqual([{ url: `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}`, auth: `Bearer ${token}` }]);
  const [build, upload] = commands;
  expect(build).toMatchObject({ command: "npm", cwd: root, args: ["run", "build", "--", "--mode", "preview", "--outDir", expect.any(String)] });
  expect(build?.env).toEqual({ NODE_ENV: "production" });
  expect(upload).toMatchObject({ command: "npx", args: ["--yes", "wrangler@4.127.1", "pages", "deploy", "site", "--force", "--project-name", project, "--branch", "jgengine-preview"], stdio: "ignore" });
  expect(upload?.env).toEqual({ CI: "true", WRANGLER_SEND_METRICS: "false", WRANGLER_OUTPUT_FILE_PATH: join(upload!.cwd, "deployment.jsonl"), CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token });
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
  for (const file of ["missing", ".env.preview", "_worker.js"]) {
    const { result, commands } = fixture({ build: dir => {
      if (file === "missing") return;
      writeFileSync(join(dir, "index.html"), "game");
      writeFileSync(join(dir, file), "do not upload");
    } });
    expect(await runDeploy(["--preview"], result)).toBe(1);
    expect(commands.map(entry => entry.command)).toEqual(["npm"]);
  }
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
