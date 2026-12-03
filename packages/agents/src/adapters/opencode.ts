import type { AgentAdapter, AgentEventInput } from "../feed";
import { basename, LOCAL_DEFAULTS, parseJson, pollSqlite, resolveHost, toMs, toolLabel, type LocalAdapterOptions, type SqliteReader } from "../local";

export const OPENCODE_SOURCE = "opencode";

interface SessionInfo {
  id: string;
  parentId: string;
  kind: "agent" | "subagent";
  name: string;
  project: { id: string; name: string } | null;
}

export function openCodeReader(text: boolean, now: () => number = Date.now, activeWithinMs = LOCAL_DEFAULTS.activeWithinMs) {
  let cursor = 0;
  const sessions = new Map<string, SessionInfo | null>();
  const models = new Map<string, string>();
  const spawned = new Set<string>();

  const session = (db: SqliteReader, sessionId: string): SessionInfo | null => {
    if (sessions.has(sessionId)) return sessions.get(sessionId) ?? null;
    const row = db.all("select * from session_v2 where id = ?", sessionId)[0];
    if (row === undefined) {
      sessions.set(sessionId, null);
      return null;
    }
    const directory = typeof row["directory"] === "string" ? row["directory"] : null;
    const parent = typeof row["parent_id"] === "string" && row["parent_id"] !== "" ? row["parent_id"] : null;
    const project = directory === null ? null : { id: `${OPENCODE_SOURCE}:project:${basename(directory)}`, name: basename(directory) };
    const title = typeof row["title"] === "string" && row["title"] !== "" ? row["title"] : `${project?.name ?? "session"} ${sessionId.slice(-8)}`;
    const info: SessionInfo = {
      id: `${OPENCODE_SOURCE}:${sessionId}`,
      parentId: parent !== null ? `${OPENCODE_SOURCE}:${parent}` : project?.id ?? OPENCODE_SOURCE,
      kind: parent !== null ? "subagent" : "agent",
      name: title,
      project,
    };
    sessions.set(sessionId, info);
    return info;
  };

  return (db: SqliteReader, backfill: boolean): AgentEventInput[] => {
    const rows = backfill
      ? db.all("select rowid as rid, session_id, type, time_created, data from session_message where time_created > ? order by rowid", now() - activeWithinMs)
      : db.all("select rowid as rid, session_id, type, time_created, data from session_message where rowid > ? order by rowid limit 2000", cursor);
    const out: AgentEventInput[] = [];
    for (const row of rows) {
      cursor = Math.max(cursor, Number(row["rid"]));
      const sessionId = String(row["session_id"]);
      const info = session(db, sessionId);
      if (info === null) continue;
      const ts = toMs(row["time_created"]) ?? now();
      const data = parseJson(row["data"]);
      if (row["type"] === "assistant") {
        const m = (data["model"] ?? {}) as Record<string, unknown>;
        if (typeof m["id"] === "string") models.set(info.id, typeof m["providerID"] === "string" ? `${m["providerID"]}/${m["id"]}` : m["id"]);
      }
      const base = { id: info.id, parentId: info.parentId, model: models.get(info.id) ?? null, ts };
      if (!spawned.has(info.id)) {
        spawned.add(info.id);
        if (info.project !== null && !spawned.has(info.project.id)) {
          spawned.add(info.project.id);
          out.push({ id: info.project.id, parentId: OPENCODE_SOURCE, model: null, ts, type: "spawn", kind: "project", name: info.project.name });
        }
        out.push({ ...base, type: "spawn", kind: info.kind, name: info.name, status: "idle" });
      }
      switch (row["type"]) {
        case "user":
          out.push({ ...base, type: "activity", activity: { kind: "turn_start" } });
          break;
        case "assistant": {
          const content = Array.isArray(data["content"]) ? (data["content"] as Array<Record<string, unknown>>) : [];
          content.forEach((block, index) => {
            if (block["type"] === "text" && typeof block["text"] === "string") {
              const chunk = block["text"];
              out.push({ ...base, type: "activity", activity: text ? { kind: "reply_chunk", chars: chunk.length, text: chunk } : { kind: "reply_chunk", chars: chunk.length } });
            } else if (block["type"] === "tool" && typeof block["name"] === "string") {
              const state = (block["state"] ?? {}) as Record<string, unknown>;
              out.push({ ...base, type: "activity", activity: { kind: "tool_call", callId: `${String(row["rid"])}:${index}`, name: block["name"], label: toolLabel(block["name"], state["input"], text) } });
            }
          });
          break;
        }
        case "idle": {
          const outcome = data["outcome"];
          const failed = outcome === "failed" || outcome === "error";
          out.push({ ...base, type: "activity", activity: { kind: "turn_end", outcome: outcome === "succeeded" ? "settled" : failed ? "failed" : "aborted" } });
          out.push({ ...base, type: "status", status: failed ? "failed" : "idle" });
          break;
        }
      }
    }
    return out;
  };
}

export function openCode(options: LocalAdapterOptions & { database?: string } = {}): AgentAdapter {
  const text = options.text ?? false;
  return {
    source: OPENCODE_SOURCE,
    text,
    async start(context) {
      const host = await resolveHost(options.host);
      const activeWithinMs = options.activeWithinMs ?? LOCAL_DEFAULTS.activeWithinMs;
      const read = openCodeReader(text, Date.now, activeWithinMs);
      await pollSqlite({
        context,
        host,
        label: "OpenCode",
        path: options.database ?? host.join(host.home, ".local", "share", "opencode", "opencode.db"),
        pollMs: options.pollMs ?? LOCAL_DEFAULTS.pollMs,
        idleAfterMs: options.idleAfterMs ?? LOCAL_DEFAULTS.idleAfterMs,
        activeWithinMs,
        read,
      });
    },
  };
}
