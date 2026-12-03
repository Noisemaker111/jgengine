import type { IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { claudeCode } from "./adapters/claudeCode";
import { codex } from "./adapters/codex";
import { openCode } from "./adapters/opencode";
import { isWebhook } from "./adapters/webhook";
import { AgentFeed, type AgentAdapter } from "./feed";
import { secretEnvValues } from "./redact";

export const AGENTS_ROUTE = "/__jgengine/agents";
export const AGENTS_PLUGIN_NAME = "jgengine-agents";

export interface AgentsPluginOptions {
  adapters?: AgentAdapter[];
  maxEventsPerSecond?: number;
}

type Next = (error?: unknown) => void;
interface DevServer {
  middlewares: { use(route: string, handler: (req: IncomingMessage, res: ServerResponse, next: Next) => void): void };
  httpServer: { once(event: "close", listener: () => void): unknown } | null;
}

export function defaultAdapters(): AgentAdapter[] {
  return [claudeCode(), codex(), openCode()];
}

const sameToken = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

async function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function agentsHandler(options: AgentsPluginOptions = {}) {
  let feed: AgentFeed | null = null;
  const adapters = options.adapters ?? defaultAdapters();
  const ensure = () => {
    if (feed !== null) return feed;
    feed = new AgentFeed({ adapters, secrets: secretEnvValues(process.env), ...(options.maxEventsPerSecond === undefined ? {} : { maxEventsPerSecond: options.maxEventsPerSecond }) });
    feed.start();
    return feed;
  };
  const handle = async (req: IncomingMessage, res: ServerResponse, next: Next): Promise<void> => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (process.env["JGENGINE_DEV_SHARE"] === "1") {
      res.statusCode = 404;
      res.end("The agents feed is off while the dev server is shared.");
      return;
    }
    if (req.method === "GET" && url.pathname === "/feed") {
      const active = ensure();
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-content-type-options": "nosniff" });
      const write = (frame: unknown) => res.write(`data: ${JSON.stringify(frame)}\n\n`);
      const unsubscribe = active.subscribe(write);
      const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 15_000);
      req.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
      return;
    }
    const ingest = url.pathname.match(/^\/ingest\/([a-z0-9-]+)$/);
    if (req.method === "POST" && ingest !== null) {
      const adapter = adapters.find((a) => a.source === ingest[1]);
      const token = String(req.headers["authorization"] ?? "").replace(/^Bearer\s+/i, "");
      if (adapter === undefined || !isWebhook(adapter) || !sameToken(token, adapter.ingestToken)) {
        res.statusCode = 403;
        res.end("forbidden");
        return;
      }
      const body = await readBody(req, 256 * 1024);
      let payload: unknown;
      try {
        payload = body === null ? undefined : JSON.parse(body);
      } catch {
        payload = undefined;
      }
      if (payload === undefined) {
        res.statusCode = 400;
        res.end("expected a JSON event or array of events under 256 KB");
        return;
      }
      const accepted = ensure().ingest(adapter.source, payload);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ accepted }));
      return;
    }
    next();
  };
  return {
    handle: (req: IncomingMessage, res: ServerResponse, next: Next) => {
      handle(req, res, next).catch(() => {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
    },
    get feed() {
      return feed;
    },
    close() {
      feed?.stop();
      feed = null;
    },
  };
}

export function agents(options: AgentsPluginOptions = {}) {
  return {
    name: AGENTS_PLUGIN_NAME,
    apply: "serve" as const,
    configureServer(server: DevServer) {
      const handler = agentsHandler(options);
      server.middlewares.use(AGENTS_ROUTE, handler.handle);
      server.httpServer?.once("close", () => handler.close());
    },
  };
}
