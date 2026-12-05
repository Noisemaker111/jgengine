import { rmSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import type { Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { aborted } from "node:util";

import { cloudflaredBinary, startQuickTunnel, waitForPublicHealth } from "./cloudflared";
import { shareFileGuard, type ShareFileConfig } from "./shareFiles";
import { openShareProxy, type ShareOrigin } from "./shareProxy";

const USAGE = "usage: jgengine dev [dir] [--port <n>] [--share]";
const SHARE_MODE = "JGENGINE_DEV_SHARE";
const PRIVATE_FILES = [
  ".env", ".env.*", ".dev.vars", ".dev.vars.*", ".*", "**/.git/**", "**/.wrangler/**",
  "**/.ssh/**", "**/.aws/**", "*.{crt,pem,key,p12,pfx,cer,der}", "**/id_{rsa,ed25519,ecdsa,dsa}*",
];

type DevArgs = { dir?: string; port?: number; share: boolean };
type ViteServer = {
  config: ShareFileConfig & { server: { https?: unknown } };
  httpServer: Server | null;
  listen(): Promise<unknown>;
  close(): Promise<void>;
};
type Vite = { createServer(config: object): Promise<ViteServer> };
type ShareConfig = {
  envDir?: string | false;
  envPrefix?: string | string[];
  legacy?: Record<string, unknown>;
  server?: {
    fs?: { deny?: string[]; strict?: boolean };
    [key: string]: unknown;
  };
};

export function devArgs(argv: string[]): DevArgs {
  const options: DevArgs = { share: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--share") options.share = true;
    else if (arg === "--port") {
      const raw = argv[++i] ?? "";
      const port = Number(raw);
      if (!/^\d+$/.test(raw) || port < 1 || port > 65_535) throw new Error("--port needs an integer from 1 to 65535");
      options.port = port;
    } else if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
    else if (options.dir !== undefined) throw new Error("expected at most one project directory");
    else options.dir = arg;
  }
  return options;
}

async function share(getOrigin: () => ShareOrigin | undefined, base: string, signal: AbortSignal): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), "jgengine-share-"));
  const proxy = await openShareProxy(getOrigin).catch(async (error: unknown) => {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  });
  let tunnel: Awaited<ReturnType<typeof startQuickTunnel>> | undefined;
  const onExit = () => {
    tunnel?.kill();
    try { rmSync(scratch, { recursive: true, force: true }); } catch { return; }
  };
  process.once("exit", onExit);
  try {
    const binary = await cloudflaredBinary(scratch, signal);
    signal.throwIfAborted();
    tunnel = await startQuickTunnel(binary, scratch, proxy.url);
    const disconnected = new AbortController();
    void tunnel.closed.then(() => disconnected.abort());
    const assigned = AbortSignal.any([signal, disconnected.signal, AbortSignal.timeout(45_000)]);
    const hostname = await Promise.race([tunnel.hostname, aborted(assigned, tunnel).then(() => undefined)]);
    if (hostname === undefined) {
      throw new Error(assigned.reason?.name === "TimeoutError"
        ? "cloudflared timed out before a Quick Tunnel was assigned"
        : "cloudflared stopped before a Quick Tunnel was assigned");
    }
    proxy.setHostname(hostname);
    console.log("jgengine dev: Quick Tunnel assigned; waiting for public DNS and HTTPS…");
    const timeout = AbortSignal.timeout(120_000);
    try {
      await waitForPublicHealth(hostname, proxy.healthPath, AbortSignal.any([signal, disconnected.signal, timeout]));
    } catch (error) {
      if (timeout.aborted) throw new Error("Quick Tunnel did not become reachable over public HTTPS within two minutes");
      if (disconnected.signal.aborted) throw new Error("cloudflared stopped before the public URL was reachable");
      throw error;
    }
    console.log(`jgengine dev: shared at https://${hostname}${getOrigin()?.base ?? base}`);
    console.error("Public link: anyone with the URL can view the dev page and its client source. Stop this command to close it.");
    await Promise.race([tunnel.closed, aborted(signal, tunnel)]);
    if (!signal.aborted) console.error("jgengine dev: the Quick Tunnel disconnected; local development is still running.");
  } finally {
    await Promise.all([proxy.close(), tunnel?.stop()]);
    await rm(scratch, { recursive: true, force: true });
    process.off("exit", onExit);
  }
}

type AgentsModule = { AGENTS_PLUGIN_NAME: string; agents(): { configureServer(server: unknown): void } };

async function agentsPlugins(root: string, projectRequire: NodeRequire, share: boolean): Promise<object[]> {
  if (share) return [];
  const manifest = await readFile(join(root, "package.json"), "utf8").then((text) => JSON.parse(text) as Record<string, unknown>).catch(() => ({}) as Record<string, unknown>);
  const listed = ["dependencies", "devDependencies"].some((field) => Object.hasOwn((manifest[field] ?? {}) as object, "@jgengine/agents"));
  if (!listed) return [];
  try {
    const mod = await import(pathToFileURL(projectRequire.resolve("@jgengine/agents/vite")).href) as AgentsModule;
    const plugin = mod.agents();
    let own = true;
    return [{
      name: `${mod.AGENTS_PLUGIN_NAME}-auto`,
      apply: "serve",
      configResolved(config: { plugins: readonly { name: string }[] }) {
        own = !config.plugins.some((p) => p.name === mod.AGENTS_PLUGIN_NAME);
      },
      configureServer(server: unknown) {
        if (own) plugin.configureServer(server);
      },
    }];
  } catch {
    console.error("jgengine dev: @jgengine/agents is a dependency but could not be loaded, so the agents feed is off.");
    return [];
  }
}

export async function runDev(argv: string[]): Promise<number> {
  if (argv.some((arg) => arg === "-h" || arg === "--help")) {
    console.log(`${USAGE}\n  --share  Open a public, temporary Cloudflare Quick Tunnel; no account needed.\n           Only share projects whose client source and GET/HEAD routes are safe to publish.\n           If the tunnel fails, the local Vite server keeps running.\n           On a Vite restart, the public hostname stays the same. If you change the\n           Vite base, update the path in your link. If Vite cannot restart, rerun dev.`);
    return 0;
  }
  let options: DevArgs;
  try {
    options = devArgs(argv);
  } catch (error) {
    console.error(`jgengine dev: ${(error as Error).message}\n${USAGE}`);
    return 1;
  }

  const previousDir = process.cwd();
  const root = resolve(options.dir ?? previousDir);
  if (!(await stat(root).catch(() => undefined))?.isDirectory()) {
    console.error("jgengine dev: project directory not found.");
    return 1;
  }
  let vite: Vite;
  const projectRequire = createRequire(join(root, "package.json"));
  try {
    vite = await import(pathToFileURL(projectRequire.resolve("vite")).href) as Vite;
  } catch {
    console.error("jgengine dev: could not load the project's Vite. Install its dependencies and use a Node version that Vite supports.");
    return 1;
  }
  const previousShareMode = process.env[SHARE_MODE];
  const stop = new AbortController();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const shutdown = () => stop.abort();
  for (const signal of signals) process.on(signal, shutdown);
  let server: ViteServer | undefined;
  let listener: Server | undefined;
  let origin: ShareOrigin | undefined;
  const getOrigin = () => listener?.listening ? origin : undefined;
  try {
    process.chdir(root);
    if (options.share) process.env[SHARE_MODE] = "1";
    server = await vite.createServer({
      root,
      server: { host: "127.0.0.1", ...(options.port === undefined ? {} : { port: options.port, strictPort: true }) },
      plugins: [
        {
          name: "jgengine-dev-lifetime",
          closeServer({ reason }: { reason: "restart" | "close" }) {
            if (reason === "close") shutdown();
          },
        },
        ...(await agentsPlugins(root, projectRequire, options.share)),
        ...(options.share ? [{
          name: "jgengine-share-safety",
          enforce: "post",
          config(config: ShareConfig) {
            config.envDir = false;
            config.envPrefix = [];
            config.legacy = { ...config.legacy, skipWebSocketTokenCheck: false };
            config.server = {
              ...config.server, host: "127.0.0.1", allowedHosts: [], https: false, open: false, cors: false,
              proxy: {}, hmr: true, ws: {}, forwardConsole: false,
              ...(origin === undefined ? {} : { port: origin.port }),
              fs: { ...config.server?.fs, strict: true, deny: [...PRIVATE_FILES, ...(config.server?.fs?.deny ?? [])] },
            };
          },
          async configureServer(vite: ViteServer) {
            const http = vite.httpServer;
            if (http === null) return;
            const base = vite.config.base;
            const allowFile = await shareFileGuard(vite.config);
            http.once("listening", () => {
              const address = http.address();
              if (address === null || typeof address === "string" || address.address !== "127.0.0.1") return;
              if (origin !== undefined && (origin.port !== address.port || origin.base !== base)) {
                console.log(`jgengine dev: Vite now serves http://127.0.0.1:${address.port}${base}; the share hostname is unchanged.`);
              }
              listener = http;
              origin = { port: address.port, base, allowFile };
            });
          },
        }] : []),
      ],
    });
    if (stop.signal.aborted) return 0;
    await server.listen();
    const address = server.httpServer?.address();
    if (address === null || address === undefined || typeof address === "string" || address.address !== "127.0.0.1") {
      console.error("jgengine dev: expected Vite to listen on IPv4 loopback.");
      return 1;
    }
    const protocol = server.config.server.https ? "https" : "http";
    const base = server.config.base;
    console.log(`jgengine dev: local at ${protocol}://127.0.0.1:${address.port}${base}`);
    if (options.share && !stop.signal.aborted) {
      try {
        if (protocol !== "http") throw new Error("The Vite config did not allow a loopback HTTP origin");
        await share(getOrigin, base, stop.signal);
      } catch (error) {
        if (!stop.signal.aborted) {
          const reason = (error as Error).message;
          console.error(`jgengine dev: couldn't open a Quick Tunnel (${reason}); local development is still running.`);
        }
      }
    }
    if (!stop.signal.aborted) await new Promise<void>((resolve) => stop.signal.addEventListener("abort", () => resolve(), { once: true }));
    return 0;
  } catch (error) {
    if (stop.signal.aborted) return 0;
    console.error("jgengine dev: local Vite server failed to start.", error);
    return 1;
  } finally {
    try {
      await server?.close();
    } finally {
      for (const signal of signals) process.off(signal, shutdown);
      if (previousShareMode === undefined) delete process.env[SHARE_MODE];
      else process.env[SHARE_MODE] = previousShareMode;
      process.chdir(previousDir);
    }
  }
}
