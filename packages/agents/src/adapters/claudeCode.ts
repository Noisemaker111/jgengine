import type { AgentAdapter, AgentEventInput } from "../feed";
import { basename, LOCAL_DEFAULTS, resolveHost, tailJsonl, toMs, toolLabel, type JsonlFile, type JsonlParser, type LocalAdapterOptions } from "../local";

export const CLAUDE_CODE_SOURCE = "claude-code";

type Block = { type?: string; text?: string; id?: string; name?: string; input?: unknown; content?: unknown; is_error?: boolean };
type ClaudeRecord = {
  type?: string;
  subtype?: string;
  timestamp?: string;
  cwd?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  isApiErrorMessage?: boolean;
  customTitle?: string;
  message?: { model?: string; content?: string | Block[]; stop_reason?: string | null };
};

const SYSTEM_PREFIXES = ["<command-", "<local-command", "<bash-", "<system-reminder", "<task-notification", "Caveat:"];

export function claudeSessionParser(sessionId: string, parentSessionId: string | null, text: boolean): JsonlParser {
  const id = parentSessionId === null ? `${CLAUDE_CODE_SOURCE}:${sessionId}` : `${CLAUDE_CODE_SOURCE}:${parentSessionId}/${sessionId}`;
  let parentId = parentSessionId === null ? null : `${CLAUDE_CODE_SOURCE}:${parentSessionId}`;
  let model: string | null = null;
  let spawned = false;
  let title: string | null = null;
  return {
    feed(value) {
      const record = value as ClaudeRecord;
      const ts = toMs(record.timestamp) ?? undefined;
      const out: AgentEventInput[] = [];
      const base = () => ({ id, parentId, model, ...(ts === undefined ? {} : { ts }) });
      if (record.type === "custom-title" && typeof record.customTitle === "string") {
        title = record.customTitle;
        if (spawned) out.push({ ...base(), type: "spawn", kind: parentSessionId === null ? "agent" : "subagent", name: title });
        return out;
      }
      if (record.type !== "user" && record.type !== "assistant" && record.type !== "system") return out;
      if (!spawned) {
        const cwd = typeof record.cwd === "string" ? record.cwd : null;
        if (parentSessionId === null && cwd !== null) {
          const project = basename(cwd);
          parentId = `${CLAUDE_CODE_SOURCE}:project:${project}`;
          out.push({ id: parentId, parentId: CLAUDE_CODE_SOURCE, model: null, type: "spawn", kind: "project", name: project, ...(ts === undefined ? {} : { ts }) });
        }
        if (parentSessionId === null && parentId === null) parentId = CLAUDE_CODE_SOURCE;
        spawned = true;
        const name = title ?? (parentSessionId === null ? `${cwd === null ? "session" : basename(cwd)} ${sessionId.slice(0, 8)}` : sessionId.replace(/^agent-/, "").slice(0, 12));
        out.push({ ...base(), type: "spawn", kind: parentSessionId === null ? "agent" : "subagent", name, status: "idle" });
      }
      if (record.type === "system") {
        if (record.subtype === "api_error") out.push({ ...base(), type: "status", status: "failed" });
        return out;
      }
      const content = record.message?.content;
      if (record.type === "assistant") {
        const next = record.message?.model;
        if (typeof next === "string" && next !== "<synthetic>") model = next;
        if (record.isApiErrorMessage) {
          out.push({ ...base(), type: "status", status: "failed" });
          return out;
        }
        for (const block of Array.isArray(content) ? content : []) {
          if (block.type === "text" && typeof block.text === "string" && block.text.length > 0) {
            out.push({ ...base(), type: "activity", activity: text ? { kind: "reply_chunk", chars: block.text.length, text: block.text } : { kind: "reply_chunk", chars: block.text.length } });
          } else if (block.type === "tool_use" && typeof block.name === "string") {
            out.push({ ...base(), type: "activity", activity: { kind: "tool_call", callId: block.id ?? `${out.length}`, name: block.name, label: toolLabel(block.name, block.input, text) } });
          }
        }
        if (record.message?.stop_reason === "end_turn") {
          out.push({ ...base(), type: "activity", activity: { kind: "turn_end", outcome: "settled" } });
          out.push({ ...base(), type: "status", status: "idle" });
        }
        return out;
      }
      if (record.isMeta || record.isCompactSummary) return out;
      const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
      const prompt = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
      const interrupted = prompt.startsWith("[Request interrupted") || blocks.some((b) => b.type === "tool_result" && typeof b.content === "string" && b.content.startsWith("[Request interrupted"));
      if (interrupted) {
        out.push({ ...base(), type: "activity", activity: { kind: "turn_end", outcome: "aborted" } });
        out.push({ ...base(), type: "status", status: "idle" });
      } else if (prompt.trim() !== "" && !SYSTEM_PREFIXES.some((p) => prompt.trimStart().startsWith(p))) {
        out.push({ ...base(), type: "activity", activity: { kind: "turn_start" } });
      }
      return out;
    },
  };
}

export function claudeCode(options: LocalAdapterOptions = {}): AgentAdapter {
  const text = options.text ?? false;
  return {
    source: CLAUDE_CODE_SOURCE,
    text,
    async start(context) {
      const host = await resolveHost(options.host);
      const root = options.root ?? host.join(host.home, ".claude", "projects");
      if ((await host.stat(root)) === null) {
        context.notice("no Claude Code sessions found on this machine");
        return;
      }
      const activeWithinMs = options.activeWithinMs ?? LOCAL_DEFAULTS.activeWithinMs;
      await tailJsonl({
        context,
        host,
        pollMs: options.pollMs ?? LOCAL_DEFAULTS.pollMs,
        rescanMs: options.rescanMs,
        idleAfterMs: options.idleAfterMs ?? LOCAL_DEFAULTS.idleAfterMs,
        activeWithinMs,
        async files() {
          const out: JsonlFile[] = [];
          for (const project of await host.list(root)) {
            if (!project.isDirectory) continue;
            for (const entry of await host.list(project.path)) {
              if (!entry.isDirectory && entry.name.endsWith(".jsonl")) out.push(entry);
              if (entry.isDirectory) {
                for (const sub of await host.list(host.join(entry.path, "subagents"))) {
                  if (sub.name.endsWith(".jsonl")) out.push(sub);
                }
              }
            }
          }
          return out.sort((a, b) => Number(a.path.includes("subagents")) - Number(b.path.includes("subagents")));
        },
        parser(path) {
          const normalized = path.replace(/\\/g, "/");
          const sub = normalized.match(/\/([^/]+)\/subagents\/([^/]+)\.jsonl$/);
          if (sub !== null) return claudeSessionParser(sub[2] ?? "agent", sub[1] ?? null, text);
          return claudeSessionParser(basename(normalized).replace(/\.jsonl$/, ""), null, text);
        },
      });
    },
  };
}
