import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, request, type IncomingHttpHeaders, type RequestOptions } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

import { cloudflaredEnvironment, downloadVerified, quickTunnelHostname, startQuickTunnel } from "./cloudflared";
import { devArgs } from "./index";
import { shareFileGuard } from "./shareFiles";
import { openShareProxy, publicPath, type ShareOrigin } from "./shareProxy";

const hostname = "fixture-test.trycloudflare.com";
const publicOrigin = `https://${hostname}`;
const pkg = fileURLToPath(new URL("../../", import.meta.url));

function localRequest(url: string | URL, options: RequestOptions = {}) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = request(url, { agent: false, ...options }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { body += chunk; });
      res.once("error", reject);
      res.once("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.setTimeout(2_000, () => req.destroy(new Error("Loopback request timed out")));
    req.once("error", reject);
    req.end();
  });
}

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
  const download = async () => new Response(bytes);
  const url = "https://fixture.invalid/release";
  const signal = AbortSignal.timeout(2_000);
  const expected = createHash("sha256").update(bytes).digest("hex");
  expect(await downloadVerified(url, expected, signal, download)).toEqual(bytes);
  await expect(downloadVerified(url, "0".repeat(64), signal, download)).rejects.toThrow("SHA-256");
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
    "/ordinary.txt:private", "/preview/@fs/C:/folder/ordinary.txt%3aprivate",
  ]) expect(publicPath(path)).toBeNull();
  expect(publicPath("/@vite/client")).toBe("/@vite/client");
  expect(publicPath("/@fs/C:/Project%20Name/src/game.ts?t=1")).toBe("/@fs/C:/Project Name/src/game.ts");
  expect(publicPath("/preview/@id/__x00__virtual:game-public", "/preview/")).toBe("/preview/@id/__x00__virtual:game-public");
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
  const target = { port, base: "/preview/" };
  const proxy = await openShareProxy(() => target);
  try {
    const fetchProxy = (path: string, options?: RequestOptions) => localRequest(new URL(path, proxy.url), options);
    expect((await fetchProxy("/")).status).toBe(421);
    proxy.setHostname(hostname);
    expect((await fetchProxy("/", { headers: { host: `${hostname}.example.org` } })).status).toBe(421);
    expect((await fetchProxy("/__jgengine/server", { headers: { host: hostname } })).status).toBe(404);
    for (const route of ["/__open-in-editor", "/preview/__OPEN-in-editor/", "/preview/%5f_open-in-editor", "/preview/__open-in-editor.json"]) {
      expect((await fetchProxy(`${route}?file=fixture.js`, { headers: { host: hostname } })).status).toBe(404);
    }
    expect((await fetchProxy("/", { method: "POST", headers: { host: hostname } })).status).toBe(405);
    expect(forwarded).toBeUndefined();
    const health = await fetchProxy(proxy.healthPath, { method: "HEAD", headers: { host: hostname } });
    expect(health.status).toBe(204);
    expect(health.headers["x-jgengine-share"]).toBe(proxy.healthPath);
    const response = await fetchProxy("/", { headers: {
      host: hostname, cookie: "secret=dummy", authorization: "Bearer dummy", "x-forwarded-host": "wrong.example",
      "cf-access-jwt-assertion": "dummy",
    } });
    expect(response.body).toBe("playing");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(forwarded?.host).toBe(`127.0.0.1:${port}`);
    for (const header of ["authorization", "cookie", "x-forwarded-host", "cf-access-jwt-assertion"]) {
      expect(forwarded?.[header]).toBeUndefined();
    }
  } finally {
    await proxy.close();
    await new Promise<void>((resolve) => origin.close(() => resolve()));
  }
});

test.skipIf(process.platform === "win32")("Vite share blocks symlink escapes but serves approved workspace sources", async () => {
  const fixture = await mkdtemp(join(await realpath(tmpdir()), "jgengine-files-test-"));
  const root = join(fixture, "game");
  const workspace = join(fixture, "sdk");
  const external = join(fixture, "external");
  const publicDir = join(root, "public");
  await Promise.all([mkdir(publicDir, { recursive: true }), mkdir(workspace), mkdir(external)]);
  const sentinel = join(external, "sentinel.txt");
  const source = join(workspace, "approved.txt");
  const privateFile = join(root, ".env");
  await Promise.all([
    writeFile(sentinel, "external fixture sentinel"),
    writeFile(source, "approved workspace source"),
    writeFile(privateFile, "benign fake environment"),
    writeFile(join(root, "index.html"), "<p>safe fixture</p>"),
    writeFile(join(publicDir, "normal.txt"), "normal public file"),
  ]);
  const publicRootLink = join(root, "linked-public");
  await Promise.all([
    symlink(sentinel, join(root, "root-leak.txt")),
    symlink(sentinel, join(root, "html-leak.html")),
    symlink(sentinel, join(publicDir, "public-leak.txt")),
    symlink(privateFile, join(publicDir, "private-leak.txt")),
    symlink(external, join(root, "directory-leak")),
    symlink(external, publicRootLink),
    symlink(source, join(root, "approved-link.txt")),
  ]);
  const vite = await createServer({
    configFile: false, root, base: "/preview/", server: { host: "127.0.0.1", port: 0, fs: { allow: [root, workspace] } },
  });
  let proxy: Awaited<ReturnType<typeof openShareProxy>> | undefined;
  try {
    await vite.listen();
    const origin: ShareOrigin = {
      port: (vite.httpServer!.address() as AddressInfo).port,
      base: vite.config.base,
      allowFile: await shareFileGuard(vite.config),
    };
    proxy = await openShareProxy(() => origin);
    proxy.setHostname(hostname);
    const get = (path: string) => localRequest(`${proxy!.url}/preview${path}`, { headers: { host: hostname } });
    for (const path of [
      "/root-leak.txt", "/html-leak", "/public-leak.txt", "/private-leak.txt",
      "/directory-leak/sentinel.txt", `/@fs/${join(root, "root-leak.txt")}`, `/@fs/${sentinel}`,
    ]) {
      const res = await get(path);
      expect(res.status).toBe(404);
      expect(res.body).not.toContain("sentinel");
    }
    for (const path of ["/approved-link.txt", `/@fs/${source}`]) {
      expect((await get(path)).body).toBe("approved workspace source");
    }
    expect((await get("/normal.txt")).body).toBe("normal public file");
    expect((await get("/")).body).toContain("safe fixture");
    const guard = await shareFileGuard({ ...vite.config, publicDir: publicRootLink });
    expect(await guard("/preview/sentinel.txt")).toBe(false);
  } finally {
    await proxy?.close();
    await vite.close();
    await rm(fixture, { recursive: true, force: true });
  }
}, 8_000);

test("same-origin Vite HMR crosses the proxy and other WebSockets cannot", async () => {
  const root = await realpath(await mkdtemp(join(pkg, ".dev-hmr-test-")));
  const index = join(root, "index.html");
  const module = join(root, "game.js");
  await writeFile(index, '<script type="module" src="/game.js"></script>');
  await writeFile(module, 'export const game = "before"; if (import.meta.hot) import.meta.hot.accept();');
  const vite = await createServer({
    configFile: false, root, server: { host: "127.0.0.1", port: 0, fs: { allow: [root] }, watch: { usePolling: true } },
  });
  let proxy: Awaited<ReturnType<typeof openShareProxy>> | undefined;
  let socket: WebSocket | undefined;
  try {
    await vite.listen();
    const address = vite.httpServer!.address();
    if (address === null || typeof address === "string") throw new Error("Vite did not listen on TCP");
    let origin: ShareOrigin | undefined = { port: address.port, base: "/", allowFile: await shareFileGuard(vite.config) };
    proxy = await openShareProxy(() => origin);
    proxy.setHostname(hostname);
    const get = (path: string) => localRequest(new URL(path, proxy!.url), { headers: { host: hostname } });
    const client = await get("/@vite/client");
    expect(client.status).toBe(200);
    const token = client.body.match(/const wsToken = "([^"]+)"/)?.[1];
    expect(token).toBeDefined();
    expect((await get("/game.js")).body).toContain("before");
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
    expect((await get("/game.js")).body).toContain("after");
    origin = undefined;
    expect((await get("/game.js")).status).toBe(503);
    await vite.restart();
    const newAddress = vite.httpServer!.address() as AddressInfo;
    origin = { port: newAddress.port, base: vite.config.base, allowFile: await shareFileGuard(vite.config) };
    expect((await get("/game.js")).body).toContain("after");
    const closed = socket.readyState === WebSocket.CLOSED ? Promise.resolve() :
      new Promise<void>((resolve) => socket!.addEventListener("close", () => resolve(), { once: true }));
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
  const root = await mkdtemp(join(pkg, ".dev-share-test-"));
  const bin = join(root, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "cloudflared"), "#!/bin/sh\necho TUNNEL_RAW_LOG_SENTINEL >&2\nexit 1\n", { mode: 0o700 });
  await writeFile(join(root, ".env"), "VITE_FROM_FILE=DO_NOT_SERVE_ME\n");
  const config = join(root, "vite.config.js");
  await writeFile(config, 'export default { envPrefix: ["VITE_"], server: { host: true, headers: {"x-fixture": "before"} } };');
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
    expect((await localRequest(local!)).body).toContain("Still here");
    const module = (await localRequest(new URL("game.js", local))).body;
    expect(module).not.toContain("DO_NOT_SERVE");
    await writeFile(config, 'export default { envPrefix: ["VITE_"], server: { host: true, port: 1, headers: {"x-fixture": "after"} } };');
    let reloaded: string | string[] | undefined;
    for (let i = 0; i < 40 && reloaded !== "after"; i++) {
      const response = await localRequest(local!).catch(() => undefined);
      reloaded = response?.headers["x-fixture"];
      await delay(50);
    }
    expect(reloaded).toBe("after");
    child.kill("SIGINT");
    expect(await child.exited).toBe(0);
    await settled;
    await expect(localRequest(local!)).rejects.toThrow();
  } finally {
    child.kill();
    await child.exited;
    await rm(root, { recursive: true, force: true });
  }
}, 8_000);

test.skipIf(process.platform === "win32")("dev serves the agents feed when the project depends on @jgengine/agents", async () => {
  const firstBytes = (url: URL) => new Promise<string>((resolve, reject) => {
    const req = request(url, { agent: false }, (res) => {
      res.setEncoding("utf8");
      res.once("data", (chunk: string) => { resolve(chunk); req.destroy(); });
      res.once("end", () => resolve(""));
    });
    req.setTimeout(3_000, () => req.destroy(new Error("Loopback request timed out")));
    req.once("error", reject);
    req.end();
  });
  const run = async (dependencies: object) => {
    const root = await mkdtemp(join(pkg, ".dev-agents-test-"));
    await writeFile(join(root, "package.json"), JSON.stringify({ type: "module", dependencies }));
    await writeFile(join(root, "vite.config.js"), "export default {};");
    await writeFile(join(root, "index.html"), "<p>game</p>");
    const home = await mkdtemp(join(tmpdir(), "dev-agents-home-"));
    const child = Bun.spawn({ cmd: [process.execPath, "-e", 'import {runDev} from "./src/dev"; process.exit(await runDev(process.argv.slice(1)));', root], cwd: pkg, stdout: "pipe", stderr: "pipe", env: { ...process.env, HOME: home } });
    let stdout = "";
    try {
      const reader = (async () => { for await (const bytes of child.stdout) stdout += new TextDecoder().decode(bytes); })();
      for (let i = 0; i < 100 && !/http:\/\/127\.0\.0\.1:\d+\//.test(stdout); i++) await delay(50);
      const local = stdout.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
      expect(local).toBeDefined();
      const body = await firstBytes(new URL("__jgengine/agents/feed", local));
      child.kill("SIGINT");
      await child.exited;
      await reader;
      return body;
    } finally {
      child.kill();
      await child.exited;
      await rm(root, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  };
  expect(await run({ "@jgengine/agents": "*" })).toStartWith('data: {"t":"hello","v":1');
  expect(await run({})).not.toContain("data:");
}, 20_000);
