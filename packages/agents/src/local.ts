import type { AdapterContext, AgentEventInput } from "./feed";

export interface FileEntry {
  path: string;
  name: string;
  isDirectory: boolean;
  mtimeMs: number;
  size: number;
}

export interface SqliteReader {
  all(sql: string, ...params: Array<string | number>): Array<Record<string, unknown>>;
  close(): void;
}

export interface FileHost {
  readonly home: string;
  join(...parts: string[]): string;
  list(dir: string): Promise<FileEntry[]>;
  stat(path: string): Promise<FileEntry | null>;
  read(path: string, start: number, end: number): Promise<Uint8Array>;
  sqlite(path: string): Promise<SqliteReader | null>;
}

export interface LocalAdapterOptions {
  host?: FileHost;
  root?: string;
  text?: boolean;
  pollMs?: number;
  rescanMs?: number;
  activeWithinMs?: number;
  idleAfterMs?: number;
}

const RESCAN_MS = 10_000;

export const LOCAL_DEFAULTS = { pollMs: 1000, activeWithinMs: 6 * 3600_000, idleAfterMs: 3 * 60_000 };

export async function resolveHost(host: FileHost | undefined): Promise<FileHost> {
  if (host !== undefined) return host;
  const { nodeFileHost } = await import("./nodeHost");
  return nodeFileHost();
}

export function basename(path: string): string {
  const parts = path.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] ?? path;
}

const PROGRAMS_WITH_SUBCOMMAND = new Set([
  "git", "gh", "bun", "npm", "pnpm", "npx", "bunx", "node", "python", "python3", "uv", "cargo", "go", "docker",
  "yarn", "dotnet", "java", "gradle", "wrangler", "kubectl", "make",
]);

export function commandHead(command: string): string {
  let c = command.trim();
  c = c.replace(/^(cd\s+("[^"]*"|\S+)\s*(&&|;)\s*)+/, "");
  c = c.replace(/^([A-Z_][A-Z0-9_]*=\S+\s+)+/, "");
  const tokens = c.split(/\s+/).filter(Boolean);
  const first = tokens[0];
  if (first === undefined) return "shell";
  const program = (basename(first.replace(/^["']|["']$/g, "")) || first).toLowerCase();
  const sub = tokens[1]?.replace(/^["']|["']$/g, "");
  if (!PROGRAMS_WITH_SUBCOMMAND.has(program) || sub === undefined || sub.startsWith("-")) return program.slice(0, 40);
  const runTarget = ["bun", "npm", "pnpm", "yarn"].includes(program) && sub === "run" ? tokens[2] : undefined;
  return `${program} ${runTarget === undefined ? sub : `run ${runTarget}`}`.slice(0, 60);
}

export function toolLabel(name: string, input: unknown, text: boolean): string {
  const args = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const command = args["command"] ?? args["cmd"];
  const commandText = Array.isArray(command) ? command.join(" ") : typeof command === "string" ? command : undefined;
  if (commandText !== undefined) return text ? commandText : commandHead(commandText);
  const file = args["file_path"] ?? args["filePath"] ?? args["path"] ?? args["notebook_path"];
  if (typeof file === "string") return `${name} ${basename(file)}`;
  const url = args["url"];
  if (typeof url === "string") {
    try {
      return `${name} ${new URL(url).hostname}`;
    } catch {
      return name;
    }
  }
  if (text && typeof args["pattern"] === "string") return `${name} ${args["pattern"]}`;
  const kind = args["subagent_type"];
  return typeof kind === "string" ? `${name} ${kind}` : name;
}

export function toMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e11 ? value : value * 1000;
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

export function condense(events: AgentEventInput[]): AgentEventInput[] {
  const spawns = new Map<string, AgentEventInput>();
  const statuses = new Map<string, AgentEventInput>();
  const activities = new Map<string, AgentEventInput>();
  const rest: AgentEventInput[] = [];
  for (const event of events) {
    if (event.type === "spawn") spawns.set(event.id, { ...spawns.get(event.id), ...event });
    else if (event.type === "status") statuses.set(event.id, event);
    else if (event.type === "activity") activities.set(event.id, event);
    else if (event.type === "despawn") {
      spawns.delete(event.id);
      statuses.delete(event.id);
      activities.delete(event.id);
    } else rest.push(event);
  }
  const alive = (event: AgentEventInput) => spawns.has(event.id);
  return [...spawns.values(), ...[...statuses.values()].filter(alive), ...[...activities.values()].filter(alive), ...rest.filter(alive)];
}

export class SessionClock {
  private readonly lastSeen = new Map<string, { at: number; working: boolean }>();

  constructor(private readonly context: AdapterContext, private readonly idleAfterMs: number, private readonly activeWithinMs: number) {}

  touch(id: string, at: number, working: boolean): void {
    this.lastSeen.set(id, { at: Math.max(at, this.lastSeen.get(id)?.at ?? 0), working });
  }

  has(id: string): boolean {
    return this.lastSeen.has(id);
  }

  sweep(now: number): void {
    for (const [id, seen] of this.lastSeen) {
      if (now - seen.at > this.activeWithinMs) {
        this.lastSeen.delete(id);
        this.context.emit({ type: "despawn", id, parentId: null, model: null });
      } else if (seen.working && now - seen.at > this.idleAfterMs) {
        seen.working = false;
        this.context.emit({ type: "status", id, parentId: null, model: null, status: "idle" });
      }
    }
  }
}

export function track(clock: SessionClock, events: AgentEventInput[], fallbackTs: number): void {
  for (const event of events) {
    if (event.type === "despawn") continue;
    const working = event.type === "status" ? event.status === "working" : event.type === "activity" ? event.activity.kind !== "turn_end" : undefined;
    if (working !== undefined || event.type === "spawn") clock.touch(event.id, event.ts ?? fallbackTs, working ?? false);
  }
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

export interface JsonlFile {
  path: string;
  mtimeMs: number;
  size: number;
}

export interface JsonlParser {
  feed(record: unknown): AgentEventInput[];
}

export async function tailJsonl(options: {
  context: AdapterContext;
  host: FileHost;
  pollMs: number;
  rescanMs?: number | undefined;
  activeWithinMs: number;
  idleAfterMs: number;
  now?: () => number;
  files(): Promise<JsonlFile[]>;
  parser(path: string): JsonlParser;
}): Promise<void> {
  const { context, host } = options;
  const now = options.now ?? Date.now;
  const clock = new SessionClock(context, options.idleAfterMs, options.activeWithinMs);
  const open = new Map<string, { offset: number; mtimeMs: number; parser: JsonlParser }>();
  const decoder = new TextDecoder();
  let lastScan = -Infinity;
  while (!context.signal.aborted) {
    let files: JsonlFile[];
    if (now() - lastScan >= (options.rescanMs ?? RESCAN_MS)) {
      lastScan = now();
      files = await options.files().catch((error: unknown) => {
        context.notice(`could not list sessions: ${(error as Error).message}`);
        return [] as JsonlFile[];
      });
    } else {
      const stats = await Promise.all([...open.keys()].map((path) => host.stat(path)));
      files = stats.filter((entry): entry is FileEntry => entry !== null);
    }
    for (const file of files) {
      if (now() - file.mtimeMs > options.activeWithinMs) {
        open.delete(file.path);
        continue;
      }
      let state = open.get(file.path);
      const backfill = state === undefined || now() - state.mtimeMs > options.activeWithinMs;
      if (state === undefined || backfill || file.size < state.offset) {
        state = { offset: 0, mtimeMs: file.mtimeMs, parser: options.parser(file.path) };
        open.set(file.path, state);
      }
      state.mtimeMs = file.mtimeMs;
      if (file.size === state.offset) continue;
      const bytes = await host.read(file.path, state.offset, file.size).catch(() => null);
      if (bytes === null) continue;
      const lastNewline = bytes.lastIndexOf(10);
      if (lastNewline < 0) continue;
      state.offset += lastNewline + 1;
      const events: AgentEventInput[] = [];
      for (const line of decoder.decode(bytes.subarray(0, lastNewline)).split("\n")) {
        if (line.trim() === "") continue;
        let record: unknown;
        try {
          record = JSON.parse(line);
        } catch {
          continue;
        }
        events.push(...state.parser.feed(record));
      }
      const out = backfill ? condense(events) : events;
      track(clock, out, file.mtimeMs);
      for (const event of out) context.emit(event);
    }
    clock.sweep(now());
    await sleep(options.pollMs, context.signal);
  }
}

export async function pollSqlite(options: {
  context: AdapterContext;
  host: FileHost;
  path: string;
  label: string;
  pollMs: number;
  activeWithinMs: number;
  idleAfterMs: number;
  now?: () => number;
  read(db: SqliteReader, backfill: boolean): AgentEventInput[];
}): Promise<void> {
  const { context, host } = options;
  const now = options.now ?? Date.now;
  const clock = new SessionClock(context, options.idleAfterMs, options.activeWithinMs);
  let backfill = true;
  let missingNoticed = false;
  while (!context.signal.aborted) {
    let db: SqliteReader | null = null;
    try {
      db = await host.sqlite(options.path);
      if (db === null) {
        if (!missingNoticed) context.notice(`no ${options.label} database found on this machine`);
        missingNoticed = true;
      } else {
        const events = options.read(db, backfill);
        const out = backfill ? condense(events) : events;
        backfill = false;
        track(clock, out, now());
        for (const event of out) context.emit(event);
      }
    } catch (error) {
      context.notice(`could not read the ${options.label} database: ${(error as Error).message}`);
      await sleep(options.pollMs * 10, context.signal);
    } finally {
      db?.close();
    }
    clock.sweep(now());
    await sleep(options.pollMs, context.signal);
  }
}

export function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
