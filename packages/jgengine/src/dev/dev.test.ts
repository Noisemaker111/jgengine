import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

import { cloudflaredEnvironment, downloadVerified, quickTunnelHostname, startQuickTunnel } from "./cloudflared";
import { devArgs } from "./index";
import { openShareProxy, publicPath } from "./shareProxy";

const hostname = "fixture-test.trycloudflare.com";
const publicOrigin = `https://${hostname}`;

test("dev is local unless --share is passed and rejects invalid arguments", () => {
  expect(devArgs([])).toEqual({ share: false });
  expect(devArgs(["--share", "project dir", "--port", "4321"])).toEqual({
    share: true, dir: "project dir", port: 4321,
  });
  for (const args of [["--port"], ["--port", "65536"], ["--port", "1.5"], ["--host"], ["one", "two"]]) {
    expect(() => devArgs(args)).toThrow();
  }
});

test("only an exact HTTPS Quick Tunnel hostname is accepted", () => {
  expect(quickTunnelHostname(`INF |  ${publicOrigin}  |`)).toBe(hostname);
  for (const url of [
    `http://${hostname}`, `${publicOrigin}:443`, `${publicOrigin}/other`,
    `${publicOrigin}.example.org`, `https://user@${hostname}`, "https://trycloudflare.com",
  ]) {
    expect(quickTunnelHostname(url)).toBeUndefined();
  }
});

test("Quick Tunnel processes are isolated from saved configs and inherited credentials", () => {
  expect(cloudflaredEnvironment("/isolated", {
    HOME: "/user", PATH: "/bin", TUNNEL_TOKEN: "dummy", CF_API_TOKEN: "dummy", GOOGLE_APPLICATION_CREDENTIALS: "dummy",
    HTTPS_PROXY: "http://a:b@example.test", LD_PRELOAD: "dummy", XDG_CONFIG_HOME: "/user/config",
  })).toEqual({ HOME: "/isolated", USERPROFILE: "/isolated", XDG_CONFIG_HOME: "/isolated", PATH: "/bin" });
});

test("a release download is usable only when its pinned SHA-256 matches", async () => {
  const bytes = Buffer.from("fixture executable");
  const origin = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(bytes) });
  try {
    const expected = createHash("sha256").update(bytes).digest("hex");
    expect(await downloadVerified(origin.url.href, expected, AbortSignal.timeout(2_000))).toEqual(bytes);
    await expect(downloadVerified(origin.url.href, "0".repeat(64), AbortSignal.timeout(2_000))).rejects.toThrow("SHA-256");
  } finally {
    await origin.stop(true);
  }
});

test.skipIf(process.platform === "win32")("stopping a live share terminates cloudflared", async () => {
  const root = await mkdtemp(join(tmpdir(), "jgengine-tunnel-test-"));
  const binary = join(root, "cloudflared");
  await writeFile(binary, `#!/bin/sh\necho "INF |  ${publicOrigin}  |" >&2\nexec sleep 300\n`, { mode: 0o700 });
  const tunnel = await startQuickTunnel(binary, root, "http://127.0.0.1:9876");
  try {
    expect(await tunnel.hostname).toBe(hostname);
  } finally {
    await tunnel.stop();
    await rm(root, { recursive: true, force: true });
  }
  await tunnel.closed;
});

test("private files and dev controls are denied even on encoded paths", () => {
  for (const path of [
    "/.env", "/.env.production", "/@fs/project/.git/config", "/src/%2eDev.vars.local",
    "/public/.env.txt", "/public/.npmrc", "/public/.yarnrc.yml", "/public/ssl/private.PEM", "/public/.env.",
    "/public/.ssh/id_ed25519", "/__jgengine/server", "/%5f%5fjgengine/save", "/src/%2e%2e/index.html",
    "/%252eenv", "/%2f.env", "/.env%5cunsafe", "//localhost/private", "/invalid%",
  ]) expect(publicPath(path)).toBeNull();
  expect(publicPath("/@vite/client")).toBe("/@vite/client");
  expect(publicPath("/@fs/C:/Project%20Name/src/game.ts?t=1")).toBe("/@fs/C:/Project Name/src/game.ts");
});

test("the public proxy requires the exact host and strips credentials before forwarding", async () => {
  let forwarded: IncomingHttpHeaders | undefined;
  const origin = createHttpServer((req, res) => {
    forwarded = req.headers;
    res.writeHead(200, { "set-cookie": "private=example", "cache-control": "public" }).end("playing");
  });
  origin.listen(0, "127.0.0.1");
  await once(origin, "listening");
  const { port } = origin.address() as AddressInfo;
  const proxy = await openShareProxy(port, "/");
  try {
    const fetchProxy = (path: string, options: RequestInit = {}) => fetch(new URL(path, proxy.url), {
      ...options, signal: AbortSignal.timeout(2_000),
    });
    expect((await fetchProxy("/")).status).toBe(421);
    proxy.setHostname(hostname);
    expect((await fetchProxy("/", { headers: { host: `${hostname}.example.org` } })).status).toBe(421);
    expect((await fetchProxy("/__jgengine/server", { headers: { host: hostname } })).status).toBe(404);
    expect((await fetchProxy("/", { method: "POST", headers: { host: hostname } })).status).toBe(405);
    expect(forwarded).toBeUndefined();
    const health = await fetchProxy(proxy.healthPath, { method: "HEAD", headers: { host: hostname } });
    expect(health.status).toBe(204);
    expect(health.headers.get("x-jgengine-share")).toBe(proxy.healthPath);
    const response = await fetchProxy("/", { headers: {
      host: hostname, cookie: "secret=dummy", authorization: "Bearer dummy", "x-forwarded-host": "wrong.example",
      "cf-access-jwt-assertion": "dummy",
    } });
    expect(await response.text()).toBe("playing");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(forwarded?.host).toBe(`127.0.0.1:${port}`);
    for (const header of ["authorization", "cookie", "x-forwarded-host", "cf-access-jwt-assertion"]) {
      expect(forwarded?.[header]).toBeUndefined();
    }
  } finally {
    await proxy.close();
    await new Promise<void>((resolve) => origin.close(() => resolve()));
  }
});

test("same-origin Vite HMR crosses the proxy and other WebSockets cannot", async () => {
  const root = await mkdtemp(join(tmpdir(), "jgengine-hmr-test-"));
  const index = join(root, "index.html");
  const module = join(root, "game.js");
  await writeFile(index, '<script type="module" src="/game.js"></script>');
  await writeFile(module, 'export const game = "before"; if (import.meta.hot) import.meta.hot.accept();');
  const vite = await createServer({ configFile: false, root, server: { host: "127.0.0.1", port: 0, watch: { usePolling: true } } });
  let proxy: Awaited<ReturnType<typeof openShareProxy>> | undefined;
  let socket: WebSocket | undefined;
  try {
    await vite.listen();
    const address = vite.httpServer!.address();
    if (address === null || typeof address === "string") throw new Error("Vite did not listen on TCP");
    proxy = await openShareProxy(address.port, "/");
    proxy.setHostname(hostname);
    const client = await fetch(new URL("/@vite/client", proxy.url), { headers: { host: hostname } });
    const token = (await client.text()).match(/const wsToken = "([^"]+)"/)?.[1];
    expect(token).toBeDefined();
    const served = await fetch(new URL("/game.js", proxy.url), { headers: { host: hostname } });
    expect(await served.text()).toContain("before");
    const url = proxy.url.replace(/^http/, "ws");
    for (const denied of [
      { path: "/", origin: "https://other.example", protocol: "vite-hmr", token },
      { path: "/other", origin: publicOrigin, protocol: "vite-hmr", token },
      { path: "/", origin: publicOrigin, protocol: "other", token },
      { path: "/", origin: publicOrigin, protocol: "vite-hmr", token: "wrong" },
    ]) {
      const blocked = new WebSocket(`${url}${denied.path}?token=${denied.token}`, {
        protocols: [denied.protocol], headers: { host: hostname, origin: denied.origin },
      });
      try {
        await new Promise<void>((resolve, reject) => {
          blocked.addEventListener("error", () => resolve(), { once: true });
          blocked.addEventListener("open", () => reject(new Error("Disallowed WebSocket opened")), { once: true });
        });
      } finally {
        blocked.terminate();
      }
    }
    socket = new WebSocket(`${url}/?token=${token}`, {
      protocols: ["vite-hmr"], headers: { host: hostname, origin: publicOrigin },
    });
    const update = new Promise<string>((resolve, reject) => {
      socket!.addEventListener("error", () => reject(new Error("Vite HMR WebSocket failed")), { once: true });
      socket!.addEventListener("message", ({ data }) => {
        const payload = JSON.parse(String(data)) as { type: string };
        if (payload.type === "connected") void writeFile(module, 'export const game = "after"; if (import.meta.hot) import.meta.hot.accept();').catch(reject);
        if (payload.type === "update") resolve(String(data));
      });
    });
    expect(await Promise.race([update, delay(3_000).then(() => "no Vite update received")])).toContain("/game.js");
    const updated = await fetch(new URL("/game.js", proxy.url), { headers: { host: hostname } });
    expect(await updated.text()).toContain("after");
    const closed = new Promise<void>((resolve) => socket!.addEventListener("close", () => resolve(), { once: true }));
    await proxy.close();
    proxy = undefined;
    await closed;
  } finally {
    socket?.terminate();
    await proxy?.close();
    await vite.close();
    await rm(root, { recursive: true, force: true });
  }
}, 8_000);

test.skipIf(process.platform === "win32")("a failed tunnel leaves the local server usable without exposing .env", async () => {
  const pkg = fileURLToPath(new URL("../../", import.meta.url));
  const root = await mkdtemp(join(pkg, ".dev-share-test-"));
  const bin = join(root, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "cloudflared"), "#!/bin/sh\necho TUNNEL_RAW_LOG_SENTINEL >&2\nexit 1\n", { mode: 0o700 });
  await writeFile(join(root, ".env"), "VITE_FROM_FILE=DO_NOT_SERVE_ME\n");
  await writeFile(join(root, "vite.config.js"), 'export default { envPrefix: ["VITE_"], server: { host: true } };');
  await writeFile(join(root, "index.html"), '<p>Still here</p><script type="module" src="/game.js"></script>');
  await writeFile(join(root, "game.js"), "console.log(import.meta.env.VITE_FROM_FILE, import.meta.env.VITE_FROM_PARENT);");
  const child = Bun.spawn({
    cmd: [process.execPath, "-e", 'import {runDev} from "./src/dev"; process.exit(await runDev(process.argv.slice(1)));', root, "--share"],
    cwd: pkg, stdout: "pipe", stderr: "pipe",
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`, VITE_FROM_PARENT: "DO_NOT_SERVE_EITHER" },
  });
  const output = { stdout: "", stderr: "" };
  try {
    const collect = async (name: "stdout" | "stderr") => {
      for await (const bytes of child[name]) output[name] += new TextDecoder().decode(bytes);
    };
    const settled = Promise.all([collect("stdout"), collect("stderr")]);
    for (let i = 0; i < 60 && !output.stderr.includes("local development is still running"); i++) {
      await delay(50);
    }
    expect(output.stderr).toContain("local development is still running");
    expect(output.stderr).not.toContain("TUNNEL_RAW_LOG_SENTINEL");
    expect(output.stdout).not.toContain("shared at");
    const local = output.stdout.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    expect(local).toBeDefined();
    expect(await (await fetch(local!)).text()).toContain("Still here");
    const module = await (await fetch(new URL("game.js", local))).text();
    expect(module).not.toContain("DO_NOT_SERVE");
    child.kill("SIGINT");
    expect(await child.exited).toBe(0);
    await settled;
    await expect(fetch(local!)).rejects.toThrow();
  } finally {
    child.kill();
    await child.exited;
    await rm(root, { recursive: true, force: true });
  }
}, 8_000);
