import { redactDeep, redactText } from "./redact";
import {
  AGENT_FEED_VERSION,
  applyEvent,
  parseAgentEvent,
  type AgentEntity,
  type AgentEvent,
  type FeedFrame,
} from "./schema";

export type AgentEventInput = AgentEvent extends infer E ? (E extends AgentEvent ? Omit<E, "source" | "ts"> & { ts?: number } : never) : never;

export interface AdapterContext {
  readonly source: string;
  readonly text: boolean;
  readonly signal: AbortSignal;
  emit(event: AgentEventInput): void;
  notice(message: string): void;
}

export interface AgentAdapter {
  readonly source: string;
  readonly text?: boolean;
  start(context: AdapterContext): void | Promise<void>;
}

export interface AgentFeedOptions {
  adapters: AgentAdapter[];
  secrets?: Iterable<string>;
  maxEventsPerSecond?: number;
  maxEntities?: number;
  now?: () => number;
}

export type FeedListener = (frame: FeedFrame) => void;

const LABEL_MAX = 80;
const NOTICE_MAX = 200;
const LIFECYCLE = new Set<AgentEvent["type"]>(["spawn", "status", "despawn", "link", "quota"]);

export class AgentFeed {
  readonly entities = new Map<string, AgentEntity>();
  private readonly listeners = new Set<FeedListener>();
  private readonly secrets: string[];
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly abort = new AbortController();
  private readonly maxRate: number;
  private readonly maxEntities: number;
  private readonly now: () => number;
  private readonly textBySource = new Map<string, boolean>();
  private seq = 0;
  private started = false;

  constructor(private readonly options: AgentFeedOptions) {
    this.secrets = [...(options.secrets ?? [])].filter((s) => s.length >= 6);
    this.maxRate = options.maxEventsPerSecond ?? 60;
    this.maxEntities = options.maxEntities ?? 2000;
    this.now = options.now ?? Date.now;
  }

  addSecret(value: string): void {
    if (value.length >= 6 && !this.secrets.includes(value)) this.secrets.push(value);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    for (const adapter of this.options.adapters) this.startAdapter(adapter);
  }

  stop(): void {
    this.abort.abort();
    this.listeners.clear();
  }

  subscribe(listener: FeedListener): () => void {
    listener({ t: "hello", v: AGENT_FEED_VERSION, seq: this.seq, entities: [...this.entities.values()].map((e) => structuredClone(e)) });
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  ingest(source: string, payload: unknown): number {
    const items = Array.isArray(payload) ? payload : [payload];
    let accepted = 0;
    for (const item of items) {
      const event = parseAgentEvent({ ts: this.now(), ...(item as object), source });
      if (event === null) continue;
      this.publish(event, this.textBySource.get(source) ?? false);
      accepted += 1;
    }
    return accepted;
  }

  registerIngestSource(source: string, text = false): void {
    this.textBySource.set(source, text);
    this.publish({ type: "spawn", kind: "source", name: source, id: source, parentId: null, source, model: null, ts: this.now() }, text);
  }

  private startAdapter(adapter: AgentAdapter): void {
    const text = adapter.text ?? false;
    const source = adapter.source;
    this.textBySource.set(source, text);
    const context: AdapterContext = {
      source,
      text,
      signal: this.abort.signal,
      emit: (input) => {
        if (this.abort.signal.aborted) return;
        const event = parseAgentEvent({ ts: this.now(), ...input, source });
        if (event !== null) this.publish(event, text);
      },
      notice: (message) => this.notice(source, message),
    };
    this.publish({ type: "spawn", kind: "source", name: source, id: source, parentId: null, source, model: null, ts: this.now() }, text);
    try {
      Promise.resolve(adapter.start(context)).catch((error: unknown) => this.notice(source, `stopped: ${errorMessage(error)}`));
    } catch (error) {
      this.notice(source, `stopped: ${errorMessage(error)}`);
    }
  }

  private notice(source: string, message: string): void {
    this.send({ t: "notice", source: redactText(source, this.secrets), message: redactText(message, this.secrets).slice(0, NOTICE_MAX) });
  }

  private allow(event: AgentEvent): boolean {
    if (LIFECYCLE.has(event.type)) return true;
    const now = this.now();
    const bucket = this.buckets.get(event.source) ?? { tokens: this.maxRate, at: now };
    bucket.tokens = Math.min(this.maxRate, bucket.tokens + ((now - bucket.at) / 1000) * this.maxRate);
    bucket.at = now;
    this.buckets.set(event.source, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  private publish(raw: AgentEvent, text: boolean): void {
    if (!this.allow(raw)) return;
    if (raw.type === "spawn" && !this.entities.has(raw.id) && this.entities.size >= this.maxEntities) return;
    if (raw.type !== "spawn" && raw.type !== "quota" && !this.entities.has(raw.id)) return;
    let event = raw;
    if (event.type === "activity") {
      const activity = event.activity;
      if (activity.kind === "reply_chunk" && !text && activity.text !== undefined) {
        event = { ...event, activity: { kind: "reply_chunk", chars: activity.chars } };
      }
      if (activity.kind === "tool_call") {
        event = { ...event, activity: { ...activity, label: (activity.label || activity.name).slice(0, LABEL_MAX) } };
      }
    }
    if (event.type === "spawn") event = { ...event, name: event.name.slice(0, LABEL_MAX) };
    event = redactDeep(event, this.secrets);
    applyEvent(this.entities, event);
    this.seq += 1;
    this.send({ t: "event", seq: this.seq, event });
  }

  private send(frame: FeedFrame): void {
    for (const listener of this.listeners) {
      try {
        listener(frame);
      } catch {
        this.listeners.delete(listener);
      }
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "unknown error";
}
