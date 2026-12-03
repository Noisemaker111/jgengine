import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { ignoreGeneratedFiles, writeBackendProject } from "../backend";
import type { ProjectBackend } from "../projectConfig";

/** Where `jgengine dev` keeps the generated Worker, its local secret and its local data. */
export const LOCAL_BACKEND_DIR = join(".jgengine", "backend");

/**
 * Generate `.jgengine/backend/` for `jgengine dev`: the Worker project, a `.dev.vars` holding a random
 * `JG_AUTH_SECRET` (created once and kept, so local sessions survive restarts) and a `.gitignore` entry
 * for `.jgengine`. Returns the Wrangler config path.
 */
export function prepareLocalBackend(root: string, id: string, backend: ProjectBackend): string {
  const dir = join(root, LOCAL_BACKEND_DIR);
  const config = writeBackendProject({ root, entry: backend.entry, name: id, outDir: dir });
  const vars = join(dir, ".dev.vars");
  const existing = existsSync(vars) ? readFileSync(vars, "utf8") : "";
  if (!/^JG_AUTH_SECRET=/m.test(existing)) {
    const separator = existing === "" || existing.endsWith("\n") ? "" : "\n";
    writeFileSync(vars, `${existing}${separator}JG_AUTH_SECRET=${randomBytes(32).toString("base64url")}\n`, { mode: 0o600 });
  }
  ignoreGeneratedFiles(root);
  return config;
}

async function freeLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error("could not reserve a loopback port for the backend");
  return address.port;
}

export type LocalBackend = { url: string; stop(): Promise<void> };

/**
 * Run `wrangler dev` for the generated config on a free loopback port, with local data in
 * `.jgengine/backend/state`, and resolve once `GET /_jg/deployment` answers as a Cloudflare backend.
 */
export async function startLocalBackend(root: string, config: string, wrangler: string, signal: AbortSignal): Promise<LocalBackend> {
  const port = await freeLoopbackPort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn("node", [
    wrangler, "dev", "--config", config, "--ip", "127.0.0.1", "--port", String(port),
    "--persist-to", join(root, LOCAL_BACKEND_DIR, "state"), "--show-interactive-dev-session=false",
  ], {
    cwd: join(root, LOCAL_BACKEND_DIR),
    env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
    stdio: ["ignore", "inherit", "inherit"],
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  let running = true;
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => {
      running = false;
      resolve();
    });
  });
  child.once("error", () => { running = false; });
  const kill = (signal: NodeJS.Signals) => {
    if (!running || child.pid === undefined) return;
    try {
      if (process.platform === "win32") child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch {
      return;
    }
  };
  const onExit = () => kill("SIGKILL");
  process.once("exit", onExit);
  const stop = async () => {
    kill("SIGTERM");
    const deadline = setTimeout(() => kill("SIGKILL"), 5_000);
    try {
      await closed;
    } finally {
      clearTimeout(deadline);
      process.off("exit", onExit);
    }
  };
  try {
    const timeout = AbortSignal.timeout(90_000);
    for (;;) {
      if (!running) throw new Error("wrangler dev exited before the backend answered; see its output above");
      if (timeout.aborted) throw new Error(`the backend did not answer at ${url}/_jg/deployment within 90 seconds`);
      signal.throwIfAborted();
      try {
        const response = await fetch(`${url}/_jg/deployment`, { signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]) });
        const body = await response.json().catch(() => null) as { backend?: unknown } | null;
        if (response.ok && body?.backend === "cloudflare") return { url, stop };
      } catch {
        signal.throwIfAborted();
      }
      await delay(250, undefined, { signal }).catch(() => undefined);
    }
  } catch (error) {
    await stop();
    throw error;
  }
}
