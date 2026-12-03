import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import type { AgentAdapter } from "./feed";
import type { FeedFrame } from "./schema";
import { AGENTS_ROUTE, agents } from "./vite";

const join2 = (...parts: string[]) => parts.join("");

export const PLANTED = {
  capy: join2("cap", "y_", "Zq8".repeat(14), "x"),
  github: join2("gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"),
  openai: join2("sk", "-proj-", "abcDEF123456ghiJKL789012mnoPQR"),
  aws: join2("AK", "IA", "QWERTYUIOPASDFGH"),
  slack: join2("xo", "xb-", "1234567890-abcdefghijkl"),
  jwt: join2("ey", "JhbGciOiJIUzI1NiJ9.", "eyJzdWIiOiIxMjM0NTY3ODkwIn0.", "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"),
  pem: join2("-----BEGIN RSA ", "PRIVATE KEY-----\nMIIEpAIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun\n-----END RSA ", "PRIVATE KEY-----"),
  envOnly: "hunter2-very-secret-value",
};

export const iso = (msAgo: number, now = Date.now()) => new Date(now - msAgo).toISOString();

export function tempHome(): string {
  return mkdtempSync(join(tmpdir(), "jg-agents-"));
}

export function writeJsonl(path: string, records: unknown[]): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

export function claudeFixture(home: string, secrets: boolean): { sessionId: string; file: string } {
  const sessionId = "4f1c2b3a-1111-4222-8333-944455556666";
  const cwd = secrets ? `/home/u/${PLANTED.github}` : "/home/u/harbor-heat";
  const project = join(home, ".claude", "projects", "-home-u-harbor-heat");
  const file = join(project, `${sessionId}.jsonl`);
  const command = secrets ? `curl -H "Authorization: Bearer ${PLANTED.capy}" https://api.capy.ai/api/v1/threads` : "git push origin main";
  writeJsonl(file, [
    { type: "custom-title", customTitle: secrets ? `deploy with ${PLANTED.openai}` : "Fix harbor lights" },
    { type: "user", timestamp: iso(60_000), cwd, sessionId, message: { role: "user", content: secrets ? `use ${PLANTED.aws} please` : "Fix the harbor lights" } },
    { type: "assistant", timestamp: iso(55_000), cwd, message: { id: "msg_1", model: "claude-opus-5-5", stop_reason: "tool_use", content: [{ type: "text", text: secrets ? `token ${PLANTED.jwt}` : "Looking." }, { type: "tool_use", id: "toolu_1", name: "Bash", input: { command } }] } },
    { type: "user", timestamp: iso(50_000), cwd, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: secrets ? PLANTED.pem : "ok" }] } },
    { type: "assistant", timestamp: iso(45_000), cwd, message: { id: "msg_2", model: "claude-opus-5-5", stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_2", name: "Edit", input: { file_path: "/home/u/harbor-heat/src/lights.ts", old_string: "a", new_string: secrets ? PLANTED.envOnly : "b" } }] } },
    { type: "assistant", timestamp: iso(40_000), cwd, message: { id: "msg_3", model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text: secrets ? `Done. ${PLANTED.slack}` : "Done." }] } },
  ]);
  writeJsonl(join(project, sessionId, "subagents", "agent-a1b2c3.jsonl"), [
    { type: "user", timestamp: iso(30_000), cwd, isSidechain: true, message: { role: "user", content: "Audit the docs" } },
    { type: "assistant", timestamp: iso(20_000), cwd, message: { id: "msg_s1", model: "claude-sonnet-5-5", stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_s1", name: "Read", input: { file_path: "/home/u/harbor-heat/README.md" } }] } },
  ]);
  return { sessionId, file };
}

export function codexFixture(home: string, secrets: boolean): string {
  const file = join(home, ".codex", "sessions", "2026", "12", "03", "rollout-2026-12-03T10-00-00-c0dex000-1111-2222-3333-444455556666.jsonl");
  writeJsonl(file, [
    { timestamp: iso(90_000), type: "session_meta", payload: { id: "c0dex000-1111-2222-3333-444455556666", cwd: secrets ? `/work/${PLANTED.slack}` : "/work/odd-orbit" } },
    { timestamp: iso(89_000), type: "turn_context", payload: { model: "gpt-6.2-sol" } },
    { timestamp: iso(88_000), type: "event_msg", payload: { type: "task_started" } },
    { timestamp: iso(87_000), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: "call_1", arguments: JSON.stringify({ cmd: secrets ? `MY_TOKEN=${PLANTED.envOnly} bun run test` : "bun run test" }) } },
    { timestamp: iso(80_000), type: "event_msg", payload: { type: "agent_message", message: secrets ? `pushed with ${PLANTED.github}` : "Tests pass." } },
    { timestamp: iso(79_000), type: "event_msg", payload: { type: "task_complete" } },
  ]);
  return file;
}

export function openCodeFixture(home: string, secrets: boolean, now = Date.now()): string {
  const path = join(home, ".local", "share", "opencode", "opencode.db");
  mkdirSync(join(path, ".."), { recursive: true });
  const db = new Database(path, { create: true });
  db.run("create table session_v2 (id text primary key, directory text, title text, parent_id text)");
  db.run("create table session_message (id text primary key, session_id text, type text, time_created integer, data text, seq integer)");
  db.run("insert into session_v2 values (?, ?, ?, ?)", ["ses_main01", "/work/llmville", secrets ? `key ${PLANTED.capy}` : "Village quests", null]);
  db.run("insert into session_v2 values (?, ?, ?, ?)", ["ses_child1", "/work/llmville", "explore", "ses_main01"]);
  const add = (id: string, session: string, type: string, ago: number, data: unknown) =>
    db.run("insert into session_message values (?, ?, ?, ?, ?, 0)", [id, session, type, now - ago, JSON.stringify(data)]);
  add("m1", "ses_main01", "user", 70_000, { text: secrets ? PLANTED.openai : "add quests" });
  add("m2", "ses_main01", "assistant", 65_000, { model: { id: "glm-5.3", providerID: "opencode-go" }, content: [{ type: "text", text: secrets ? PLANTED.pem : "Working." }, { type: "tool", name: "bash", state: { status: "completed", input: { command: secrets ? `echo ${PLANTED.envOnly} | gh auth login --with-token` : "gh pr list" } } }] });
  add("m3", "ses_child1", "assistant", 60_000, { model: { id: "glm-5.3-flash", providerID: "opencode-go" }, content: [{ type: "tool", name: "read", state: { input: { filePath: "/work/llmville/PLAN.md" } } }] });
  add("m4", "ses_main01", "idle", 50_000, { outcome: "succeeded" });
  db.close();
  return path;
}

export function t3Fixture(home: string, secrets: boolean, now = Date.now()): string {
  const path = join(home, ".t3", "userdata", "statev2.sqlite");
  mkdirSync(join(path, ".."), { recursive: true });
  const db = new Database(path, { create: true });
  const t = "orchestration_v2_projection";
  db.run(`create table ${t}_threads (thread_id text, project_id text, title text, default_provider text, created_at text, updated_at text, archived_at text, deleted_at text, payload_json text)`);
  db.run(`create table ${t}_runs (run_id text, thread_id text, ordinal int, provider text, status text, requested_at text, completed_at text, payload_json text)`);
  db.run(`create table ${t}_turn_items (turn_item_id text, thread_id text, run_id text, ordinal int, type text, status text, updated_at text, payload_json text)`);
  db.run(`create table ${t}_subagents (subagent_id text, thread_id text, child_thread_id text, status text, updated_at text)`);
  db.run(`insert into ${t}_threads values (?, ?, ?, 'claudeAgent', ?, ?, null, null, ?)`, ["thr_main", "proj_1", secrets ? `ship ${PLANTED.jwt}` : "Ship v2", iso(100_000, now), iso(40_000, now), JSON.stringify({ worktreePath: "/t3/worktrees/jgengine/main" })]);
  db.run(`insert into ${t}_threads values (?, ?, ?, 'codex', ?, ?, null, null, '{}')`, ["thr_child", "proj_1", "helper", iso(90_000, now), iso(35_000, now)]);
  db.run(`insert into ${t}_subagents values ('s1', 'thr_main', 'thr_child', 'running', ?)`, [iso(35_000, now)]);
  db.run(`insert into ${t}_runs values ('run_1', 'thr_main', 1, 'claudeAgent', 'completed', ?, ?, ?)`, [iso(80_000, now), iso(40_000, now), JSON.stringify({ modelSelection: { model: "claude-opus-5-5" } })]);
  db.run(`insert into ${t}_runs values ('run_2', 'thr_child', 1, 'codex', null, ?, null, ?)`, [iso(30_000, now), JSON.stringify({ modelSelection: { model: "gpt-6.2-sol" } })]);
  db.run(`insert into ${t}_turn_items values ('ti_1', 'thr_main', 'run_1', 1, 'command_execution', 'completed', ?, ?)`, [iso(60_000, now), JSON.stringify({ input: secrets ? `OPENAI_API_KEY=${PLANTED.openai} bun test` : "bun test" })]);
  db.run(`insert into ${t}_turn_items values ('ti_2', 'thr_main', 'run_1', 2, 'assistant_message', 'completed', ?, ?)`, [iso(50_000, now), JSON.stringify({ text: secrets ? `aws ${PLANTED.aws}` : "Shipped." })]);
  db.run(`insert into ${t}_turn_items values ('ti_3', 'thr_child', 'run_2', 1, 'dynamic_tool', 'running', ?, ?)`, [iso(25_000, now), JSON.stringify({ toolName: "web_fetch", input: { url: "https://example.com/docs" } })]);
  db.close();
  return path;
}

const servers: ViteDevServer[] = [];
export async function stopVites(): Promise<void> {
  for (const server of servers.splice(0)) await server.close();
}

export async function startVite(adapters: AgentAdapter[]): Promise<string> {
  const server = await createServer({ configFile: false, root: import.meta.dir, logLevel: "silent", server: { host: "127.0.0.1", port: 0 }, plugins: [agents({ adapters })] });
  servers.push(server);
  await server.listen();
  const address = server.httpServer?.address();
  if (address === null || address === undefined || typeof address === "string") throw new Error("no address");
  return `http://127.0.0.1:${address.port}${AGENTS_ROUTE}`;
}

export async function readFeed(url: string, quietMs = 300, maxMs = 5000): Promise<{ raw: string; frames: FeedFrame[] }> {
  const abort = new AbortController();
  const response = await fetch(url, { signal: abort.signal });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const chunk = await Promise.race([reader.read(), Bun.sleep(quietMs).then(() => null)]);
    if (chunk === null || chunk.done) break;
    raw += decoder.decode(chunk.value);
  }
  abort.abort();
  const frames = raw.split("\n\n").filter((block) => block.startsWith("data: ")).map((block) => JSON.parse(block.slice(6)) as FeedFrame);
  return { raw, frames };
}

