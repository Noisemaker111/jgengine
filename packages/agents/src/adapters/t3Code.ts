import type { AgentAdapter, AgentEventInput } from "../feed";
import { basename, LOCAL_DEFAULTS, parseJson, pollSqlite, resolveHost, toMs, toolLabel, type LocalAdapterOptions, type SqliteReader } from "../local";

export const T3_SOURCE = "t3-code";

const TABLE = "orchestration_v2_projection";
const TOOL_ITEMS: Record<string, string> = {
  command_execution: "shell",
  dynamic_tool: "tool",
  file_change: "edit",
  file_search: "search",
  web_search: "web_search",
  subagent: "subagent",
};

const iso = (ms: number) => new Date(ms).toISOString();

export function t3Reader(text: boolean, now: () => number = Date.now, activeWithinMs = LOCAL_DEFAULTS.activeWithinMs) {
  let cursor = iso(now() - activeWithinMs);
  const seen = new Set<string>();
  const threads = new Map<string, { id: string; parentId: string; model: string | null }>();
  const children = new Map<string, string>();

  const fresh = (key: string, at: string | null): boolean => {
    const k = `${key}@${at}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };

  return (db: SqliteReader): AgentEventInput[] => {
    const since = cursor;
    let max = since;
    const bump = (value: unknown) => {
      if (typeof value === "string" && value > max) max = value;
    };
    const out: AgentEventInput[] = [];
    for (const row of db.all(`select child_thread_id, thread_id from ${TABLE}_subagents where updated_at >= ?`, since)) {
      if (typeof row["child_thread_id"] === "string") children.set(row["child_thread_id"], String(row["thread_id"]));
    }
    for (const row of db.all(`select thread_id, project_id, title, updated_at, archived_at, deleted_at, payload_json from ${TABLE}_threads where updated_at >= ? order by updated_at`, since)) {
      bump(row["updated_at"]);
      const threadId = String(row["thread_id"]);
      if (!fresh(threadId, String(row["updated_at"]))) continue;
      const id = `${T3_SOURCE}:${threadId}`;
      const ts = toMs(row["updated_at"]) ?? now();
      if (row["archived_at"] || row["deleted_at"]) {
        threads.delete(threadId);
        out.push({ id, parentId: null, model: null, ts, type: "despawn" });
        continue;
      }
      const payload = parseJson(row["payload_json"]);
      const worktree = typeof payload["worktreePath"] === "string" ? basename(payload["worktreePath"]) : null;
      const projectName = worktree ?? (typeof row["project_id"] === "string" ? row["project_id"] : "t3");
      const projectId = `${T3_SOURCE}:project:${String(row["project_id"] ?? projectName)}`;
      const parentThread = children.get(threadId);
      const subagent = parentThread !== undefined || threadId.startsWith("thread:delegated");
      const parentId = parentThread !== undefined ? `${T3_SOURCE}:${parentThread}` : projectId;
      if (!subagent) out.push({ id: projectId, parentId: T3_SOURCE, model: null, ts, type: "spawn", kind: "project", name: projectName });
      const known = threads.get(threadId);
      threads.set(threadId, { id, parentId, model: known?.model ?? null });
      const title = typeof row["title"] === "string" && row["title"] !== "" ? row["title"] : `thread ${threadId.slice(-8)}`;
      out.push({ id, parentId, model: known?.model ?? null, ts, type: "spawn", kind: subagent ? "subagent" : "agent", name: title, ...(known === undefined ? { status: "idle" as const } : {}) });
    }
    for (const row of db.all(`select run_id, thread_id, status, requested_at, completed_at, payload_json from ${TABLE}_runs where requested_at >= ? or completed_at >= ? order by requested_at`, since, since)) {
      bump(row["requested_at"]);
      bump(row["completed_at"]);
      const thread = threads.get(String(row["thread_id"]));
      if (thread === undefined || !fresh(String(row["run_id"]), `${row["status"]}`)) continue;
      const model = (parseJson(row["payload_json"])["modelSelection"] as Record<string, unknown> | undefined)?.["model"];
      if (typeof model === "string") thread.model = model;
      const base = { id: thread.id, parentId: thread.parentId, model: thread.model };
      const status = row["status"];
      const doneAt = toMs(row["completed_at"]);
      if (status === null || status === "running" || status === "requested" || doneAt === null) {
        out.push({ ...base, ts: toMs(row["requested_at"]) ?? now(), type: "activity", activity: { kind: "turn_start" } });
        continue;
      }
      const failed = status === "failed";
      out.push({ ...base, ts: doneAt, type: "activity", activity: { kind: "turn_end", outcome: status === "completed" ? "settled" : failed ? "failed" : "aborted" } });
      out.push({ ...base, ts: doneAt, type: "status", status: failed ? "failed" : "idle" });
    }
    for (const row of db.all(`select turn_item_id, thread_id, type, updated_at, payload_json from ${TABLE}_turn_items where updated_at >= ? order by updated_at limit 2000`, since)) {
      bump(row["updated_at"]);
      const thread = threads.get(String(row["thread_id"]));
      const type = String(row["type"]);
      if (thread === undefined || !fresh(String(row["turn_item_id"]), null)) continue;
      const payload = parseJson(row["payload_json"]);
      const base = { id: thread.id, parentId: thread.parentId, model: thread.model, ts: toMs(row["updated_at"]) ?? now() };
      const tool = TOOL_ITEMS[type];
      if (tool !== undefined) {
        const name = type === "dynamic_tool" && typeof payload["toolName"] === "string" ? payload["toolName"] : tool;
        const input = type === "command_execution" ? { command: payload["input"] } : type === "file_change" ? { path: payload["fileName"] } : payload["input"];
        out.push({ ...base, type: "activity", activity: { kind: "tool_call", callId: String(row["turn_item_id"]), name, label: toolLabel(name, input, text) } });
      } else if (type === "assistant_message") {
        const body = typeof payload["text"] === "string" ? payload["text"] : "";
        out.push({ ...base, type: "activity", activity: text ? { kind: "reply_chunk", chars: body.length, text: body } : { kind: "reply_chunk", chars: body.length } });
      }
    }
    cursor = max;
    if (seen.size > 20_000) seen.clear();
    return out;
  };
}

export function t3Code(options: LocalAdapterOptions & { database?: string } = {}): AgentAdapter {
  const text = options.text ?? false;
  return {
    source: T3_SOURCE,
    text,
    async start(context) {
      const host = await resolveHost(options.host);
      const activeWithinMs = options.activeWithinMs ?? LOCAL_DEFAULTS.activeWithinMs;
      const read = t3Reader(text, Date.now, activeWithinMs);
      await pollSqlite({
        context,
        host,
        label: "T3 Code",
        path: options.database ?? host.join(host.home, ".t3", "userdata", "statev2.sqlite"),
        pollMs: options.pollMs ?? 2000,
        idleAfterMs: options.idleAfterMs ?? LOCAL_DEFAULTS.idleAfterMs,
        activeWithinMs,
        read: (db) => read(db),
      });
    },
  };
}
