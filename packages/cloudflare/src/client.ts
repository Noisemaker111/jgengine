import { getFunctionName, type AnyFunctionReference, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "./functions";
import { parseValue, stringifyValue } from "./values";
import { SYNC_PATH, type CallKind, type ClientFrame, type ErrorPayload, type ServerFrame } from "./protocol";

type SocketLike = {
  readyState: number;
  send(text: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
};

/**
 * Where a game's backend is: `VITE_JG_BACKEND_URL` when the build set it, else the URL the preview
 * publisher wrote to `/__preview.json` under `backends[gameId]`, else null (no backend: offline).
 */
export async function resolveBackendUrl(gameId: string, configured: string | undefined, fetchJson: (path: string) => Promise<unknown> = async (path) => (await fetch(path)).json()): Promise<string | null> {
  if (configured) return configured;
  try {
    const manifest = (await fetchJson("/__preview.json")) as { backends?: Record<string, unknown> } | null;
    const url = manifest?.backends?.[gameId];
    return typeof url === "string" && /^https:\/\//.test(url) ? url : null;
  } catch {
    return null;
  }
}

export type ClientOptions = {
  webSocket?: (url: string) => SocketLike;
  /** Called for a call that fails with no handler, and for transport problems. */
  onError?: (message: string) => void;
};

/** An error thrown by a backend function; `data` is what the function passed to `BackendError`. */
export class BackendCallError extends Error {
  readonly data: unknown;
  constructor(payload: ErrorPayload) {
    super(payload.message);
    this.name = "BackendCallError";
    this.data = payload.data;
  }
}

type Watcher = { name: string; args: unknown; key: string; listeners: Set<() => void>; result: { value: unknown } | { error: BackendCallError } | undefined };

export type Watch<T> = {
  onUpdate(listener: () => void): () => void;
  localQueryResult(): T | undefined;
};

type Pending = { resolve(value: unknown): void; reject(error: Error): void; frame: ClientFrame & { t: "call" } };

/**
 * One connection to a backend: reactive query subscriptions plus calls, over a single WebSocket that
 * reconnects with backoff and resubscribes. Queries retry across a reconnect; a mutation or action in
 * flight when the socket drops fails, because it may or may not have run.
 */
export class BackendClient {
  readonly url: string;
  private readonly options: ClientOptions;
  private socket: SocketLike | null = null;
  private open = false;
  private closed = false;
  private retry = 0;
  private nextId = 1;
  private readonly watchers = new Map<number, Watcher>();
  private readonly watcherByKey = new Map<string, number>();
  private readonly pending = new Map<number, Pending>();
  private token: string | null = null;
  private fetchToken: (() => Promise<string | null>) | null = null;
  private authListeners = new Set<(authenticated: boolean) => void>();
  private authState: { known: boolean; subject: string | null } = { known: true, subject: null };
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(url: string, options: ClientOptions = {}) {
    this.url = url.replace(/\/+$/, "");
    this.options = options;
    this.connect();
  }

  private socketUrl(): string {
    return `${this.url.replace(/^http/, "ws")}${SYNC_PATH}`;
  }

  private connect(): void {
    if (this.closed) return;
    const socket = this.options.webSocket ? this.options.webSocket(this.socketUrl()) : (new WebSocket(this.socketUrl()) as unknown as SocketLike);
    this.socket = socket;
    socket.onopen = () => {
      this.open = true;
      this.retry = 0;
      this.write({ t: "auth", token: this.token });
      for (const [id, watcher] of this.watchers) this.write({ t: "sub", id, name: watcher.name, args: watcher.args });
      for (const pending of this.pending.values()) this.write(pending.frame);
    };
    socket.onmessage = (event) => {
      if (typeof event.data === "string") this.receive(parseValue<ServerFrame>(event.data));
    };
    socket.onclose = () => this.dropped();
    socket.onerror = () => {};
  }

  private dropped(): void {
    this.open = false;
    this.socket = null;
    for (const [id, pending] of this.pending) {
      if (pending.frame.kind === "query") continue;
      this.pending.delete(id);
      pending.reject(new Error("Connection to the game server was lost; try again"));
    }
    if (this.closed) return;
    const delay = Math.min(10_000, 250 * 2 ** this.retry) * (0.75 + Math.random() * 0.5);
    this.retry += 1;
    this.timer = setTimeout(() => this.connect(), delay);
  }

  private write(frame: ClientFrame): void {
    if (this.open && this.socket) this.socket.send(stringifyValue(frame));
  }

  private receive(frame: ServerFrame): void {
    switch (frame.t) {
      case "auth":
        this.setAuthState({ known: true, subject: frame.subject });
        return;
      case "value": {
        const watcher = this.watchers.get(frame.id);
        if (!watcher) return;
        watcher.result = "error" in frame ? { error: new BackendCallError(frame.error) } : { value: frame.value };
        for (const listener of watcher.listeners) listener();
        return;
      }
      case "result": {
        const pending = this.pending.get(frame.id);
        if (!pending) return;
        this.pending.delete(frame.id);
        if ("error" in frame) pending.reject(new BackendCallError(frame.error));
        else pending.resolve(frame.value);
        return;
      }
      case "pong":
        return;
    }
  }

  private setAuthState(state: { known: boolean; subject: string | null }): void {
    this.authState = state;
    for (const listener of this.authListeners) listener(state.subject !== null);
  }

  /** Uses `fetchToken` for this connection's identity; call again after signing in or out. */
  async setAuth(fetchToken: () => Promise<string | null>, onChange?: (authenticated: boolean) => void): Promise<void> {
    this.fetchToken = fetchToken;
    if (onChange) this.authListeners.add(onChange);
    this.setAuthState({ known: false, subject: null });
    this.token = await fetchToken();
    if (this.token === null) this.setAuthState({ known: true, subject: null });
    this.write({ t: "auth", token: this.token });
  }

  clearAuth(): void {
    this.fetchToken = null;
    this.token = null;
    this.setAuthState({ known: true, subject: null });
    this.write({ t: "auth", token: null });
  }

  /** Re-reads the token from the last `setAuth` source, after a refresh. */
  async refreshAuth(): Promise<void> {
    if (!this.fetchToken) return;
    this.token = await this.fetchToken();
    this.write({ t: "auth", token: this.token });
  }

  authStatus(): { isLoading: boolean; subject: string | null } {
    return { isLoading: !this.authState.known, subject: this.authState.subject };
  }

  onAuthChange(listener: (authenticated: boolean) => void): () => void {
    this.authListeners.add(listener);
    return () => this.authListeners.delete(listener);
  }

  watchQuery<R extends FunctionReference<"query">>(reference: R, args: FunctionArgs<R>): Watch<FunctionReturnType<R>> {
    const name = getFunctionName(reference as AnyFunctionReference);
    const key = `${name}\u0000${stringifyValue(args ?? {})}`;
    return {
      onUpdate: (listener) => {
        let id = this.watcherByKey.get(key);
        if (id === undefined) {
          id = this.nextId++;
          this.watchers.set(id, { name, args: args ?? {}, key, listeners: new Set(), result: undefined });
          this.watcherByKey.set(key, id);
          this.write({ t: "sub", id, name, args: args ?? {} });
        }
        const watcher = this.watchers.get(id)!;
        watcher.listeners.add(listener);
        return () => {
          watcher.listeners.delete(listener);
          if (watcher.listeners.size > 0) return;
          this.watchers.delete(id!);
          this.watcherByKey.delete(key);
          this.write({ t: "unsub", id: id! });
        };
      },
      localQueryResult: () => {
        const id = this.watcherByKey.get(key);
        const result = id === undefined ? undefined : this.watchers.get(id)?.result;
        if (result === undefined) return undefined;
        if ("error" in result) throw result.error;
        return result.value as FunctionReturnType<R>;
      },
    };
  }

  private call(kind: CallKind, reference: AnyFunctionReference, args: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("The backend client is closed"));
    const id = this.nextId++;
    const frame = { t: "call" as const, id, kind, name: getFunctionName(reference), args: args ?? {} };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, frame });
      this.write(frame);
    });
  }

  query<R extends FunctionReference<"query">>(reference: R, args: FunctionArgs<R>): Promise<FunctionReturnType<R>> {
    return this.call("query", reference as AnyFunctionReference, args) as Promise<FunctionReturnType<R>>;
  }

  mutation<R extends FunctionReference<"mutation">>(reference: R, args: FunctionArgs<R>): Promise<FunctionReturnType<R>> {
    return this.call("mutation", reference as AnyFunctionReference, args) as Promise<FunctionReturnType<R>>;
  }

  action<R extends FunctionReference<"action">>(reference: R, args: FunctionArgs<R>): Promise<FunctionReturnType<R>> {
    return this.call("action", reference as AnyFunctionReference, args) as Promise<FunctionReturnType<R>>;
  }

  connectionState(): { isWebSocketConnected: boolean } {
    return { isWebSocketConnected: this.open };
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.socket?.close();
    this.socket = null;
    this.open = false;
    for (const pending of this.pending.values()) pending.reject(new Error("The backend client is closed"));
    this.pending.clear();
  }
}
