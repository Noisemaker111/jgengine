import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { prepareLocalBackend, startLocalBackend } from "./backend";
import { runDev } from "./index";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function withGame(run: (game: string, monorepo: string) => Promise<void> | void, packages?: string) {
  return async () => {
    const monorepo = realpathSync(mkdtempSync(join(tmpdir(), "jgengine-backend-test-")));
    try {
      if (packages === undefined) {
        for (const pkg of ["cloudflare", "core"]) {
          write(join(monorepo, "packages", pkg, "package.json"), JSON.stringify({ name: `@jgengine/${pkg}` }));
          write(join(monorepo, "packages", pkg, "src", "index.ts"), "export {};\n");
        }
      } else symlinkSync(packages, join(monorepo, "packages"), "dir");
      const game = join(monorepo, "games", "fixture");
      write(join(game, "jgengine.json"), JSON.stringify({ name: "Fixture", id: "fixture", engine: ["core", "cloudflare"], backend: { entry: "backend/index.ts" } }));
      write(join(game, "package.json"), JSON.stringify({ name: "fixture", type: "module" }));
      write(join(game, "tsconfig.json"), JSON.stringify({ compilerOptions: { paths: { "@fixture/game/*": ["./packages/game/src/*"], "@jgengine/core/*": ["../elsewhere/*"] } } }));
      write(join(game, "backend", "index.ts"), 'import { defineBackend, defineSchema } from "@jgengine/cloudflare/server";\nexport default defineBackend({ schema: defineSchema({}), functions: {} });\n');
      await run(game, monorepo);
    } finally {
      rmSync(monorepo, { recursive: true, force: true });
    }
  };
}

test("dev generates the Worker project with tsconfig paths to engine and game source", withGame((game) => {
  const config = prepareLocalBackend(game, "fixture", { entry: "backend/index.ts" });
  const dir = join(game, ".jgengine", "backend");
  expect(config).toBe(join(dir, "wrangler.json"));
  const wrangler = JSON.parse(readFileSync(config, "utf8")) as Record<string, unknown>;
  expect(wrangler).toMatchObject({ name: "fixture", main: "worker.ts", tsconfig: "tsconfig.json" });
  expect(wrangler["alias"]).toBeUndefined();
  expect(readFileSync(join(dir, "worker.ts"), "utf8")).toContain('import definition from "../../backend/index.ts";');
  const { compilerOptions } = JSON.parse(readFileSync(join(dir, "tsconfig.json"), "utf8")) as { compilerOptions: { paths: Record<string, string[]> } };
  expect(compilerOptions.paths).toEqual({
    "@jgengine/cloudflare": ["../../../../packages/cloudflare/src/index.ts"],
    "@jgengine/cloudflare/*": ["../../../../packages/cloudflare/src/*"],
    "@jgengine/core": ["../../../../packages/core/src/index.ts"],
    "@jgengine/core/*": ["../../../../packages/core/src/*"],
    "@fixture/game/*": ["../../packages/game/src/*"],
  });
}));

test("dev keeps one local auth secret and ignores .jgengine once", withGame((game) => {
  writeFileSync(join(game, ".gitignore"), "node_modules");
  prepareLocalBackend(game, "fixture", { entry: "backend/index.ts" });
  const vars = join(game, ".jgengine", "backend", ".dev.vars");
  const first = readFileSync(vars, "utf8");
  expect(first).toMatch(/^JG_AUTH_SECRET=[A-Za-z0-9_-]{43}\n$/);
  prepareLocalBackend(game, "fixture", { entry: "backend/index.ts" });
  expect(readFileSync(vars, "utf8")).toBe(first);
  expect(readFileSync(join(game, ".gitignore"), "utf8")).toBe("node_modules\n.jgengine/\n");
  expect(() => prepareLocalBackend(game, "fixture", { entry: "backend/missing.ts" })).toThrow("does not exist");
}));

test("dev refuses --share for a game with a backend before generating anything", withGame(async (game) => {
  const error = console.error;
  const messages: string[] = [];
  console.error = (message: string) => { messages.push(message); };
  try {
    expect(await runDev([game, "--share"])).toBe(1);
  } finally {
    console.error = error;
  }
  expect(messages.join("\n")).toContain("--share is not available for games with a backend");
  expect(existsSync(join(game, ".jgengine"))).toBe(false);
}));

const wrangler = (() => {
  try {
    return join(dirname(createRequire(join(repo, "apps", "web", "package.json")).resolve("wrangler/package.json")), "bin", "wrangler.js");
  } catch {
    return undefined;
  }
})();

test.skipIf(wrangler === undefined || process.platform === "win32")("wrangler dev serves the engine-source backend on loopback and stops with dev", withGame(async (game) => {
  const config = prepareLocalBackend(game, "fixture", { entry: "backend/index.ts" });
  const backend = await startLocalBackend(game, config, wrangler!, AbortSignal.timeout(60_000));
  try {
    expect(backend.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await (await fetch(`${backend.url}/_jg/deployment`)).json()).toMatchObject({ backend: "cloudflare" });
    const guest = await fetch(`${backend.url}/_jg/auth/guest`, { method: "POST" });
    expect(guest.status).toBe(200);
    expect(existsSync(join(game, ".jgengine", "backend", "state"))).toBe(true);
  } finally {
    await backend.stop();
  }
  await expect(fetch(`${backend.url}/_jg/deployment`)).rejects.toThrow();
}, join(repo, "packages")), 90_000);
