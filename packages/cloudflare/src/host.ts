import type { UserIdentity } from "./functions";
import { AUTH_PATH, DEPLOYMENT_PATH, parseClientFrame, type CallKind, type ErrorPayload, type ServerFrame } from "./protocol";
import { BackendRuntime, FunctionNotFoundError, type AccountSession, type BackendDefinition } from "./runtime";
import type { SqlDriver } from "./store";
import { BackendError, stringifyValue } from "./values";

export type HostSocket = { send(text: string): void; close(code?: number, reason?: string): void };

type Subscription = { name: string; args: unknown; tables: Set<string>; last: string | null };

type Connection = {
  socket: HostSocket;
  identity: UserIdentity | null;
  subscriptions: Map<number, Subscription>;
  /** Frames for this socket run one at a time, so replies keep request order. */
  queue: Promise<void>;
};

const MAX_FRAME_BYTES = 1 << 20;
const MAX_SUBSCRIPTIONS = 512;

export const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-max-age": "86400",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS_HEADERS } });
}

export function errorPayload(error: unknown): ErrorPayload {
  if (error instanceof BackendError) return { message: error.message, data: error.data };
  return { message: error instanceof Error ? error.message : String(error) };
}

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  return header?.startsWith("Bearer ") ? header.slice(7).trim() || null : null;
}

/**
 * A backend runtime with its sockets, subscriptions and HTTP routes, independent of where it runs:
 * the World Durable Object wraps it, and tests drive it directly.
 */
export class BackendHost {
  readonly runtime: BackendRuntime;
  private readonly connections = new Set<Connection>();
  private readonly dirty = new Set<string>();
  private flushing: Promise<void> | null = null;
  private readonly setAlarm: (time: number | null) => void;
  private readonly version: string;
  private readonly now: () => number;
  private armedFor: number | null = null;

  constructor(definition: BackendDefinition, options: { sql: SqlDriver; secret: string; setAlarm: (time: number | null) => void; version?: string; now?: () => number }) {
    this.setAlarm = options.setAlarm;
    this.version = options.version ?? "dev";
    this.now = options.now ?? Date.now;
    this.runtime = new BackendRuntime(definition, {
      sql: options.sql,
      secret: options.secret,
      now: this.now,
      onCommit: (tables) => {
        for (const table of tables) this.dirty.add(table);
        if (tables.has("_scheduled_functions")) this.arm();
      },
    });
    this.runtime.init();
    this.arm();
  }

  /** Points the alarm at the next due job. */
  arm(): void {
    const next = this.runtime.nextWakeAt();
    if (next === this.armedFor) return;
    this.armedFor = next;
    this.setAlarm(next === null ? null : Math.max(next, this.now()));
  }

  private activity(): void {
    const wasIdle = this.runtime.isIdle();
    this.runtime.touch();
    if (wasIdle) {
      this.armedFor = null;
      this.arm();
    }
  }

  async alarm(): Promise<void> {
    this.armedFor = null;
    if (this.connections.size > 0) this.runtime.touch();
    await this.runtime.runDueJobs();
    await this.flush();
    this.arm();
  }

  /** Re-runs every subscription that read a table written since the last flush, and sends changed results. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing.then(() => (this.dirty.size > 0 ? this.flush() : undefined));
    if (this.dirty.size === 0) return Promise.resolve();
    const tables = new Set(this.dirty);
    this.dirty.clear();
    this.flushing = (async () => {
      for (const connection of this.connections) {
        for (const [id, subscription] of connection.subscriptions) {
          if (![...subscription.tables].some((table) => tables.has(table))) continue;
          await this.evaluate(connection, id, subscription);
        }
      }
    })().finally(() => {
      this.flushing = null;
    });
    return this.flushing.then(() => (this.dirty.size > 0 ? this.flush() : undefined));
  }

  private send(connection: Connection, frame: ServerFrame): void {
    try {
      connection.socket.send(stringifyValue(frame));
    } catch {
      this.connections.delete(connection);
    }
  }

  private async evaluate(connection: Connection, id: number, subscription: Subscription): Promise<void> {
    let frame: ServerFrame;
    try {
      const result = await this.runtime.query(subscription.name, subscription.args, connection.identity);
      subscription.tables = result.tables;
      frame = { t: "value", id, value: result.value };
    } catch (error) {
      frame = { t: "value", id, error: errorPayload(error) };
    }
    const text = stringifyValue(frame);
    if (text === subscription.last || !connection.subscriptions.has(id)) return;
    subscription.last = text;
    this.send(connection, frame);
  }

  /** Attaches an accepted socket; feed its text frames to `message`. */
  connect(socket: HostSocket): { message(text: string): void; close(): void } {
    const connection: Connection = { socket, identity: null, subscriptions: new Map(), queue: Promise.resolve() };
    this.connections.add(connection);
    this.activity();
    return {
      message: (text) => {
        connection.queue = connection.queue.then(() => this.handle(connection, text)).catch((error: unknown) => {
          console.error("sync frame failed", error);
        });
      },
      close: () => {
        this.connections.delete(connection);
      },
    };
  }

  private async handle(connection: Connection, text: string): Promise<void> {
    this.activity();
    if (text.length > MAX_FRAME_BYTES) {
      connection.socket.close(1009, "Frame too large");
      return;
    }
    const frame = parseClientFrame(text);
    if (!frame) return;
    switch (frame.t) {
      case "ping":
        this.send(connection, { t: "pong" });
        return;
      case "auth": {
        connection.identity = await this.runtime.identify(frame.token);
        this.send(connection, { t: "auth", ok: frame.token === null || connection.identity !== null, subject: connection.identity?.subject ?? null });
        for (const [id, subscription] of connection.subscriptions) await this.evaluate(connection, id, subscription);
        return;
      }
      case "sub": {
        if (connection.subscriptions.size >= MAX_SUBSCRIPTIONS && !connection.subscriptions.has(frame.id)) {
          this.send(connection, { t: "value", id: frame.id, error: { message: "Too many subscriptions on one connection" } });
          return;
        }
        const subscription: Subscription = { name: frame.name, args: frame.args ?? {}, tables: new Set(), last: null };
        connection.subscriptions.set(frame.id, subscription);
        await this.evaluate(connection, frame.id, subscription);
        return;
      }
      case "unsub":
        connection.subscriptions.delete(frame.id);
        return;
      case "call": {
        let reply: ServerFrame;
        try {
          reply = { t: "result", id: frame.id, value: await this.call(frame.kind, frame.name, frame.args ?? {}, connection.identity) };
        } catch (error) {
          reply = { t: "result", id: frame.id, error: errorPayload(error) };
        }
        await this.flush();
        this.send(connection, reply);
        return;
      }
    }
  }

  private async call(kind: CallKind, name: string, args: unknown, identity: UserIdentity | null): Promise<unknown> {
    if (kind === "query") return (await this.runtime.query(name, args, identity)).value;
    if (kind === "mutation") return this.runtime.mutation(name, args, identity);
    if (kind === "action") return this.runtime.action(name, args, identity);
    throw new Error(`Unknown call kind ${String(kind)}`);
  }

  /** Every HTTP request except the socket upgrade. */
  async fetch(request: Request): Promise<Response> {
    this.activity();
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    const url = new URL(request.url);
    try {
      if (url.pathname === DEPLOYMENT_PATH) return json({ backend: "cloudflare", version: this.version });
      if (url.pathname.startsWith(`${AUTH_PATH}/`)) return await this.auth(url.pathname.slice(AUTH_PATH.length + 1), request);
      const identity = await this.runtime.identify(bearer(request));
      const api = /^\/api\/(query|mutation|action)$/.exec(url.pathname);
      if (api && request.method === "POST") {
        const body = (await request.json()) as { path?: unknown; args?: unknown };
        if (typeof body.path !== "string") return json({ status: "error", errorMessage: "path is required" }, 400);
        const value = await this.call(api[1] as CallKind, body.path, body.args ?? {}, identity);
        await this.flush();
        return json({ status: "success", value });
      }
      const response = await this.runtime.http(request, identity);
      await this.flush();
      if (!response) return json({ error: "Not found" }, 404);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(CORS_HEADERS)) if (!headers.has(key)) headers.set(key, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch (error) {
      const status = error instanceof FunctionNotFoundError ? 404 : 400;
      const payload = errorPayload(error);
      return json({ status: "error", errorMessage: payload.message, errorData: payload.data }, status);
    }
  }

  private async auth(action: string, request: Request): Promise<Response> {
    const token = bearer(request);
    const body = request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : "");
    let session: AccountSession | null;
    switch (action) {
      case "guest":
        session = await this.runtime.signInAsGuest(text("name") || undefined);
        break;
      case "sign-up":
        session = await this.runtime.signUp({ email: text("email"), password: text("password"), name: text("name") }, await this.runtime.identify(token));
        break;
      case "sign-in":
        session = await this.runtime.signIn({ email: text("email"), password: text("password") });
        break;
      case "refresh":
        session = token ? await this.runtime.refresh(token) : null;
        if (!session) return json({ error: "Session expired" }, 401);
        break;
      case "sign-out":
        if (token) await this.runtime.signOut(token);
        return json({ ok: true });
      case "session": {
        const identity = await this.runtime.identify(token);
        return identity ? json({ subject: identity.subject, isAnonymous: identity.isAnonymous === true, email: identity.email ?? null, name: identity.name ?? null }) : json({ error: "Not signed in" }, 401);
      }
      default:
        return json({ error: "Not found" }, 404);
    }
    await this.flush();
    return json(session);
  }

  connectionCount(): number {
    return this.connections.size;
  }
}
