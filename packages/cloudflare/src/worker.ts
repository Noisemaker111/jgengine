import { BackendHost, CORS_HEADERS } from "./host";
import { SYNC_PATH } from "./protocol";
import type { BackendDefinition } from "./runtime";

/** The slice of the Workers runtime this file uses, typed here so the package needs no Workers type package. */
type SqlStorage = { exec(sql: string, ...params: unknown[]): Iterable<Record<string, unknown>> };
type DurableObjectState = {
  storage: { sql: SqlStorage; setAlarm(time: number): Promise<void>; deleteAlarm(): Promise<void> };
  blockConcurrencyWhile<T>(work: () => Promise<T>): Promise<T>;
};
type WorkerWebSocket = {
  accept(): void;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void;
};
type DurableObjectNamespace = { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };

export type BackendEnv = {
  JG_WORLD: DurableObjectNamespace;
  JG_AUTH_SECRET?: string;
  JG_VERSION?: string;
};

declare const WebSocketPair: { new (): { 0: WorkerWebSocket; 1: WorkerWebSocket } };

/**
 * The Worker and World Durable Object for one backend. The generated entry is
 * `const { worker, WorldObject } = createBackendWorker(definition); export { WorldObject }; export default worker;`.
 */
export function createBackendWorker(definition: BackendDefinition) {
  class WorldObject {
    private readonly state: DurableObjectState;
    private readonly env: BackendEnv;
    private host: BackendHost | null = null;

    constructor(state: DurableObjectState, env: BackendEnv) {
      this.state = state;
      this.env = env;
    }

    private start(): BackendHost {
      if (this.host) return this.host;
      const secret = this.env.JG_AUTH_SECRET;
      if (!secret) throw new Error("JG_AUTH_SECRET is not set for this Worker");
      const storage = this.state.storage;
      this.host = new BackendHost(definition, {
        sql: { exec: (sql, ...params) => [...storage.sql.exec(sql, ...params)] },
        secret,
        version: this.env.JG_VERSION ?? "dev",
        setAlarm: (time) => {
          void (time === null ? storage.deleteAlarm() : storage.setAlarm(time));
        },
      });
      return this.host;
    }

    async fetch(request: Request): Promise<Response> {
      let host: BackendHost;
      try {
        host = this.start();
      } catch (error) {
        return new Response(error instanceof Error ? error.message : String(error), { status: 500, headers: CORS_HEADERS });
      }
      if (new URL(request.url).pathname !== SYNC_PATH) return host.fetch(request);
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
      const pair = new WebSocketPair();
      const server = pair[1];
      server.accept();
      const connection = host.connect(server);
      server.addEventListener("message", (event) => {
        if (typeof event.data === "string") connection.message(event.data);
      });
      server.addEventListener("close", () => connection.close());
      server.addEventListener("error", () => connection.close());
      return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }

    async alarm(): Promise<void> {
      await this.start().alarm();
    }
  }

  const worker = {
    async fetch(request: Request, env: BackendEnv): Promise<Response> {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
      return env.JG_WORLD.get(env.JG_WORLD.idFromName("world")).fetch(request);
    },
  };

  return { worker, WorldObject };
}
