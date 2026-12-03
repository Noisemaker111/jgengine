import type { AgentAdapter, AgentEventInput } from "../feed";
import { basename, LOCAL_DEFAULTS, resolveHost, tailJsonl, toMs, toolLabel, type FileHost, type JsonlFile, type JsonlParser, type LocalAdapterOptions } from "../local";

export const CODEX_SOURCE = "codex";

type CodexRecord = { timestamp?: string; type?: string; payload?: Record<string, unknown> };

function parseArguments(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return { command: value };
  }
}

export function codexSessionParser(text: boolean): JsonlParser {
  let id: string | null = null;
  let parentId: string | null = null;
  let model: string | null = null;
  return {
    feed(value) {
      const record = value as CodexRecord;
      const p = record.payload ?? {};
      const ts = toMs(record.timestamp) ?? undefined;
      const out: AgentEventInput[] = [];
      const at = ts === undefined ? {} : { ts };
      if (record.type === "session_meta") {
        if (typeof p["id"] !== "string") return out;
        id = `${CODEX_SOURCE}:${p["id"]}`;
        const cwd = typeof p["cwd"] === "string" ? p["cwd"] : null;
        parentId = cwd === null ? CODEX_SOURCE : `${CODEX_SOURCE}:project:${basename(cwd)}`;
        if (cwd !== null) out.push({ id: parentId, parentId: CODEX_SOURCE, model: null, type: "spawn", kind: "project", name: basename(cwd), ...at });
        out.push({ id, parentId, model, type: "spawn", kind: "agent", name: `${cwd === null ? "codex" : basename(cwd)} ${p["id"].slice(0, 8)}`, status: "idle", ...at });
        return out;
      }
      if (id === null) return out;
      const base = { id, parentId, model, ...at };
      if (record.type === "turn_context" && typeof p["model"] === "string") {
        model = p["model"];
        return out;
      }
      if (record.type === "event_msg") {
        switch (p["type"]) {
          case "task_started":
          case "user_message":
            out.push({ ...base, type: "activity", activity: { kind: "turn_start" } });
            break;
          case "agent_message": {
            const message = typeof p["message"] === "string" ? p["message"] : "";
            out.push({ ...base, type: "activity", activity: text ? { kind: "reply_chunk", chars: message.length, text: message } : { kind: "reply_chunk", chars: message.length } });
            break;
          }
          case "task_complete":
            out.push({ ...base, type: "activity", activity: { kind: "turn_end", outcome: "settled" } });
            out.push({ ...base, type: "status", status: "idle" });
            break;
          case "turn_aborted":
            out.push({ ...base, type: "activity", activity: { kind: "turn_end", outcome: "aborted" } });
            out.push({ ...base, type: "status", status: "idle" });
            break;
          case "error":
            out.push({ ...base, type: "status", status: "failed" });
            break;
        }
        return out;
      }
      if (record.type === "response_item" && ["function_call", "custom_tool_call", "local_shell_call"].includes(String(p["type"]))) {
        const name = typeof p["name"] === "string" ? p["name"] : "shell";
        const input = p["type"] === "local_shell_call" ? (p["action"] as unknown) : parseArguments(p["arguments"] ?? p["input"]);
        const callId = typeof p["call_id"] === "string" ? p["call_id"] : `${Date.now()}`;
        out.push({ ...base, type: "activity", activity: { kind: "tool_call", callId, name, label: toolLabel(name, input, text) } });
      }
      return out;
    },
  };
}

async function walk(host: FileHost, dir: string, depth: number, out: JsonlFile[]): Promise<void> {
  for (const entry of await host.list(dir)) {
    if (entry.isDirectory && depth > 0) await walk(host, entry.path, depth - 1, out);
    else if (!entry.isDirectory && entry.name.endsWith(".jsonl")) out.push(entry);
  }
}

export function codex(options: LocalAdapterOptions = {}): AgentAdapter {
  const text = options.text ?? false;
  return {
    source: CODEX_SOURCE,
    text,
    async start(context) {
      const host = await resolveHost(options.host);
      const root = options.root ?? host.join(host.home, ".codex", "sessions");
      if ((await host.stat(root)) === null) {
        context.notice("no Codex sessions found on this machine");
        return;
      }
      await tailJsonl({
        context,
        host,
        pollMs: options.pollMs ?? LOCAL_DEFAULTS.pollMs,
        rescanMs: options.rescanMs,
        idleAfterMs: options.idleAfterMs ?? LOCAL_DEFAULTS.idleAfterMs,
        activeWithinMs: options.activeWithinMs ?? LOCAL_DEFAULTS.activeWithinMs,
        async files() {
          const out: JsonlFile[] = [];
          await walk(host, root, 3, out);
          return out;
        },
        parser: () => codexSessionParser(text),
      });
    },
  };
}
