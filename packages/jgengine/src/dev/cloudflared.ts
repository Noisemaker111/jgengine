import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { quickTunnelHost } from "./shareProxy";

const CLOUDFLARED_VERSION = "2026.12.0";
const MAX_ASSET_BYTES = 128 * 1024 * 1024;
const ASSETS: Record<string, [filename: string, sha256: string]> = {
  "linux-x64": ["cloudflared-linux-amd64", "55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef"],
  "linux-arm64": ["cloudflared-linux-arm64", "113022beb797eb4bb1fa4a32f451aac7ea013dbfad1a55ee22b59c424bf2d373"],
  "darwin-x64": ["cloudflared-darwin-amd64.tgz", "09d1bf18ac1659e14d008e4111be2e312b0227173ace39f96219c8e1fa3bf5a7"],
  "darwin-arm64": ["cloudflared-darwin-arm64.tgz", "898c3fbb9660b56c1badc03e9cb978e9c503c206dc9ce611126da681de726d60"],
  "win32-x64": ["cloudflared-windows-amd64.exe", "d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba"],
};

function checksumMatches(bytes: Uint8Array, checksum: string): boolean {
  return createHash("sha256").update(bytes).digest("hex") === checksum;
}

export async function downloadVerified(
  url: string, checksum: string, signal: AbortSignal,
  download: (url: string, options: { signal: AbortSignal }) => Promise<Response> = fetch,
): Promise<Buffer> {
  const response = await download(url, { signal });
  if (!response.ok || response.body === null) throw new Error("Cloudflare release download unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_ASSET_BYTES) throw new Error("Cloudflare release download is too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = Buffer.concat(chunks);
  if (!checksumMatches(bytes, checksum)) throw new Error("Cloudflare release SHA-256 did not match; refusing to run it");
  return bytes;
}

export async function cloudflaredBinary(scratch: string, signal: AbortSignal): Promise<string> {
  const binary = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
  for (const folder of (process.env["PATH"] ?? "").split(delimiter)) {
    if (!isAbsolute(folder)) continue;
    const file = join(folder, binary);
    try {
      await access(file, constants.X_OK);
      if ((await stat(file)).isFile()) return file;
    } catch {
      continue;
    }
  }
  const asset = ASSETS[`${process.platform}-${process.arch}`];
  if (asset === undefined) throw new Error("No automatic cloudflared install for this platform; install it on PATH and retry");
  const [file, checksum] = asset;
  const xdg = process.env["XDG_CACHE_HOME"];
  const local = process.env["LOCALAPPDATA"];
  const base = process.platform === "win32" && local !== undefined && isAbsolute(local) ? local :
    xdg !== undefined && isAbsolute(xdg) ? xdg : join(homedir(), ".cache");
  const cache = join(base, "jgengine", "cloudflared", CLOUDFLARED_VERSION);
  const cached = join(cache, file);
  let cachedBytes: Buffer | undefined;
  try {
    if ((await stat(cached)).size <= MAX_ASSET_BYTES) cachedBytes = await readFile(cached);
  } catch {
    cachedBytes = undefined;
  }
  if (cachedBytes === undefined || !checksumMatches(cachedBytes, checksum)) {
    console.error(`jgengine dev: downloading and verifying cloudflared ${CLOUDFLARED_VERSION}…`);
    cachedBytes = await downloadVerified(
      `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/${file}`,
      checksum, AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
    );
    await mkdir(cache, { recursive: true, mode: 0o700 });
    const temporary = await mkdtemp(join(cache, ".download-"));
    try {
      const destination = join(temporary, file);
      await writeFile(destination, cachedBytes, { mode: 0o700 });
      await rename(destination, cached);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  signal.throwIfAborted();
  const destination = join(scratch, binary);
  if (file.endsWith(".tgz")) {
    const extracted = spawnSync("/usr/bin/tar", ["-xOzf", "-", "cloudflared"], {
      input: cachedBytes, maxBuffer: MAX_ASSET_BYTES, timeout: 10_000,
    });
    if (extracted.status !== 0 || extracted.stdout.byteLength === 0) throw new Error("Could not unpack the verified cloudflared release");
    cachedBytes = extracted.stdout;
  }
  await writeFile(destination, cachedBytes, { mode: 0o700, flag: "wx" });
  return destination;
}

export function cloudflaredEnvironment(scratch: string, inherited = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { HOME: scratch, USERPROFILE: scratch, XDG_CONFIG_HOME: scratch };
  for (const key of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG"]) {
    if (inherited[key] !== undefined) env[key] = inherited[key];
  }
  return env;
}

export function quickTunnelHostname(line: string): string | undefined {
  const match = /(?:^|\s)https:\/\/([^\s]+)(?:\s|$)/.exec(line);
  const host = match?.[1];
  return host !== undefined && quickTunnelHost(host) ? host : undefined;
}

export async function startQuickTunnel(binary: string, scratch: string, origin: string) {
  const config = join(scratch, "quick-tunnel.yml");
  await writeFile(config, "{}\n", { mode: 0o600, flag: "wx" });
  const child = spawn(binary, [
    "tunnel", "--config", config, "--no-autoupdate", "--protocol", "http2",
    "--metrics", "127.0.0.1:0", "--url", origin,
  ], { cwd: scratch, env: cloudflaredEnvironment(scratch), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let publishHostname!: (value: string | undefined) => void;
  const hostname = new Promise<string | undefined>((resolve) => { publishHostname = resolve; });
  let running = true;
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => {
      running = false;
      publishHostname(undefined);
      resolve();
    });
  });
  child.on("error", () => publishHostname(undefined));
  for (const stream of [child.stdout, child.stderr]) {
    let pending = "";
    stream.setEncoding("utf8");
    stream.on("data", (text: string) => {
      const lines = (pending + text).split("\n");
      pending = (lines.pop() ?? "").slice(-8_192);
      for (const line of lines) {
        const host = quickTunnelHostname(line);
        if (host !== undefined) publishHostname(host);
      }
    });
  }
  return {
    hostname,
    closed,
    kill: () => { if (running) child.kill("SIGKILL"); },
    async stop() {
      if (!running) return;
      child.kill("SIGTERM");
      const deadline = setTimeout(() => child.kill("SIGKILL"), 2_000);
      try {
        await closed;
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

export async function waitForPublicHealth(host: string, healthPath: string, signal: AbortSignal): Promise<void> {
  if (!quickTunnelHost(host)) throw new Error("Invalid Quick Tunnel hostname");
  while (!signal.aborted) {
    try {
      const response = await fetch(`https://${host}${healthPath}`, {
        method: "HEAD", redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(3_000)]),
      });
      if (response.status === 204 && response.headers.get("x-jgengine-share") === healthPath) return;
    } catch {
      signal.throwIfAborted();
    }
    await delay(500, undefined, { signal });
  }
  signal.throwIfAborted();
}
