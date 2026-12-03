export const AGENT_FEED_VERSION = 1;

export const ENTITY_KINDS = ["source", "project", "captain", "agent", "subagent", "tool_call"] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];

export const AGENT_STATUSES = ["working", "waiting", "idle", "failed", "queued", "done"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const TURN_OUTCOMES = ["settled", "aborted", "failed"] as const;
export type TurnOutcome = (typeof TURN_OUTCOMES)[number];

export type Activity =
  | { kind: "turn_start" }
  | { kind: "tool_call"; callId: string; name: string; label: string }
  | { kind: "reply_chunk"; chars: number; text?: string }
  | { kind: "turn_end"; outcome: TurnOutcome };

export type Link =
  | { kind: "pr_opened"; url: string }
  | { kind: "issue"; key: string; url?: string };

export interface EventBase {
  id: string;
  parentId: string | null;
  source: string;
  model: string | null;
  ts: number;
}

export type AgentEvent =
  | (EventBase & { type: "spawn"; kind: EntityKind; name: string; status?: AgentStatus })
  | (EventBase & { type: "status"; status: AgentStatus; needsYou?: boolean })
  | (EventBase & { type: "activity"; activity: Activity })
  | (EventBase & { type: "link"; link: Link })
  | (EventBase & { type: "quota"; pool: string; usedPct: number })
  | (EventBase & { type: "despawn" });

export type AgentEventType = AgentEvent["type"];

export interface AgentEntity {
  id: string;
  kind: EntityKind;
  name: string;
  parentId: string | null;
  source: string;
  model: string | null;
  status: AgentStatus;
  needsYou: boolean;
  activity: Activity | null;
  activityTs: number;
  links: Link[];
  quota: { pool: string; usedPct: number } | null;
  spawnedTs: number;
  updatedTs: number;
}

export type FeedFrame =
  | { t: "hello"; v: typeof AGENT_FEED_VERSION; seq: number; entities: AgentEntity[] }
  | { t: "event"; seq: number; event: AgentEvent }
  | { t: "notice"; source: string; message: string };

const MAX_LINKS = 20;

export function applyEvent(entities: Map<string, AgentEntity>, event: AgentEvent): AgentEntity | null {
  if (event.type === "despawn") {
    const gone = entities.get(event.id) ?? null;
    entities.delete(event.id);
    return gone;
  }
  let entity = entities.get(event.id);
  if (entity === undefined) {
    entity = {
      id: event.id,
      kind: event.type === "spawn" ? event.kind : event.type === "quota" ? "source" : "agent",
      name: event.type === "spawn" ? event.name : event.id,
      parentId: event.parentId,
      source: event.source,
      model: event.model,
      status: "idle",
      needsYou: false,
      activity: null,
      activityTs: 0,
      links: [],
      quota: null,
      spawnedTs: event.ts,
      updatedTs: event.ts,
    };
    entities.set(event.id, entity);
  }
  entity.updatedTs = Math.max(entity.updatedTs, event.ts);
  entity.parentId = event.parentId ?? entity.parentId;
  entity.model = event.model ?? entity.model;
  switch (event.type) {
    case "spawn":
      entity.kind = event.kind;
      entity.name = event.name;
      if (event.status !== undefined) entity.status = event.status;
      break;
    case "status":
      entity.status = event.status;
      entity.needsYou = event.needsYou ?? false;
      break;
    case "activity":
      entity.activity = event.activity;
      entity.activityTs = event.ts;
      if (event.activity.kind === "turn_start" || event.activity.kind === "tool_call") entity.status = "working";
      break;
    case "link":
      if (!entity.links.some((link) => JSON.stringify(link) === JSON.stringify(event.link))) {
        entity.links = [...entity.links, event.link].slice(-MAX_LINKS);
      }
      break;
    case "quota":
      entity.quota = { pool: event.pool, usedPct: event.usedPct };
      break;
  }
  return entity;
}

const isString = (value: unknown): value is string => typeof value === "string";
const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);

function parseActivity(value: unknown): Activity | null {
  if (typeof value !== "object" || value === null) return null;
  const a = value as Record<string, unknown>;
  switch (a["kind"]) {
    case "turn_start":
      return { kind: "turn_start" };
    case "tool_call":
      return isString(a["callId"]) && isString(a["name"]) && isString(a["label"])
        ? { kind: "tool_call", callId: a["callId"], name: a["name"], label: a["label"] }
        : null;
    case "reply_chunk":
      if (!isFiniteNumber(a["chars"])) return null;
      return isString(a["text"]) ? { kind: "reply_chunk", chars: a["chars"], text: a["text"] } : { kind: "reply_chunk", chars: a["chars"] };
    case "turn_end":
      return isOneOf(TURN_OUTCOMES, a["outcome"]) ? { kind: "turn_end", outcome: a["outcome"] } : null;
    default:
      return null;
  }
}

function parseLink(value: unknown): Link | null {
  if (typeof value !== "object" || value === null) return null;
  const l = value as Record<string, unknown>;
  if (l["kind"] === "pr_opened" && isString(l["url"])) return { kind: "pr_opened", url: l["url"] };
  if (l["kind"] === "issue" && isString(l["key"])) {
    return isString(l["url"]) ? { kind: "issue", key: l["key"], url: l["url"] } : { kind: "issue", key: l["key"] };
  }
  return null;
}

export function parseAgentEvent(value: unknown): AgentEvent | null {
  if (typeof value !== "object" || value === null) return null;
  const e = value as Record<string, unknown>;
  if (!isString(e["id"]) || e["id"] === "" || !isString(e["source"]) || !isFiniteNumber(e["ts"])) return null;
  const parentId = e["parentId"] ?? null;
  const model = e["model"] ?? null;
  if (parentId !== null && !isString(parentId)) return null;
  if (model !== null && !isString(model)) return null;
  const base: EventBase = { id: e["id"], parentId, source: e["source"], model, ts: e["ts"] };
  switch (e["type"]) {
    case "spawn": {
      if (!isOneOf(ENTITY_KINDS, e["kind"]) || !isString(e["name"])) return null;
      if (e["status"] !== undefined && !isOneOf(AGENT_STATUSES, e["status"])) return null;
      return isOneOf(AGENT_STATUSES, e["status"])
        ? { ...base, type: "spawn", kind: e["kind"], name: e["name"], status: e["status"] }
        : { ...base, type: "spawn", kind: e["kind"], name: e["name"] };
    }
    case "status":
      if (!isOneOf(AGENT_STATUSES, e["status"])) return null;
      return typeof e["needsYou"] === "boolean"
        ? { ...base, type: "status", status: e["status"], needsYou: e["needsYou"] }
        : { ...base, type: "status", status: e["status"] };
    case "activity": {
      const activity = parseActivity(e["activity"]);
      return activity === null ? null : { ...base, type: "activity", activity };
    }
    case "link": {
      const link = parseLink(e["link"]);
      return link === null ? null : { ...base, type: "link", link };
    }
    case "quota":
      return isString(e["pool"]) && isFiniteNumber(e["usedPct"])
        ? { ...base, type: "quota", pool: e["pool"], usedPct: Math.min(100, Math.max(0, e["usedPct"])) }
        : null;
    case "despawn":
      return { ...base, type: "despawn" };
    default:
      return null;
  }
}
