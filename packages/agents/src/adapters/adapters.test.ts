import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, appendFileSync } from "node:fs";
import { AgentFeed, type AgentAdapter } from "../feed";
import { nodeFileHost } from "../nodeHost";
import type { AgentEntity, FeedFrame } from "../schema";
import { claudeFixture, codexFixture, iso, openCodeFixture, t3Fixture, tempHome } from "../testFixtures";
import { claudeCode } from "./claudeCode";
import { codex } from "./codex";
import { openCode } from "./opencode";
import { t3Code } from "./t3Code";

const homes: string[] = [];
const feeds: AgentFeed[] = [];
afterEach(() => {
  for (const feed of feeds.splice(0)) feed.stop();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function home(): string {
  const dir = tempHome();
  homes.push(dir);
  return dir;
}

async function run(adapter: AgentAdapter, until: (entities: Map<string, AgentEntity>) => boolean) {
  const feed = new AgentFeed({ adapters: [adapter] });
  feeds.push(feed);
  const frames: FeedFrame[] = [];
  feed.subscribe((frame) => frames.push(frame));
  feed.start();
  const deadline = Date.now() + 4000;
  while (!until(feed.entities) && Date.now() < deadline) await Bun.sleep(20);
  return { feed, frames, entities: feed.entities };
}

const fast = { pollMs: 20, rescanMs: 20 };

describe("claude code adapter", () => {
  test("maps a session, its project and its subagent with structural tool labels", async () => {
    const dir = home();
    const { sessionId, file } = claudeFixture(dir, false);
    const agentId = `claude-code:${sessionId}`;
    const subId = `claude-code:${sessionId}/agent-a1b2c3`;
    const { entities, frames, feed } = await run(claudeCode({ host: nodeFileHost(dir), ...fast }), (e) => e.has(subId));
    expect(entities.get("claude-code:project:harbor-heat")).toMatchObject({ kind: "project", parentId: "claude-code" });
    expect(entities.get(agentId)).toMatchObject({ kind: "agent", name: "Fix harbor lights", status: "idle", model: "claude-opus-5-5", parentId: "claude-code:project:harbor-heat" });
    expect(entities.get(subId)).toMatchObject({ kind: "subagent", parentId: agentId, status: "working", model: "claude-sonnet-5-5" });
    expect(entities.get(subId)?.activity).toMatchObject({ kind: "tool_call", name: "Read", label: "Read README.md" });
    const backfilledTools = frames.filter((f) => f.t === "event" && f.event.id === agentId && f.event.type === "activity");
    expect(backfilledTools.length).toBe(1);

    appendFileSync(file, `${JSON.stringify({ type: "user", timestamp: iso(0), message: { role: "user", content: "again" } })}\n`);
    appendFileSync(file, `${JSON.stringify({ type: "assistant", timestamp: iso(0), message: { id: "m9", model: "claude-opus-5-5", stop_reason: "tool_use", content: [{ type: "tool_use", id: "t9", name: "Bash", input: { command: "cd /x && bun run test packages/agents" } }] } })}\n`);
    const deadline = Date.now() + 3000;
    while (feed.entities.get(agentId)?.activity?.kind !== "tool_call" && Date.now() < deadline) await Bun.sleep(20);
    expect(feed.entities.get(agentId)).toMatchObject({ status: "working", activity: { kind: "tool_call", name: "Bash", label: "bun run test" } });
  });

  test("reports a missing store as a notice instead of failing", async () => {
    const dir = home();
    const feed = new AgentFeed({ adapters: [claudeCode({ host: nodeFileHost(dir), ...fast })] });
    feeds.push(feed);
    const frames: FeedFrame[] = [];
    feed.subscribe((f) => frames.push(f));
    feed.start();
    await Bun.sleep(50);
    expect(frames.some((f) => f.t === "notice" && f.message.includes("no Claude Code sessions"))).toBe(true);
  });
});

describe("codex adapter", () => {
  test("maps a rollout to an idle agent under its project", async () => {
    const dir = home();
    codexFixture(dir, false);
    const id = "codex:c0dex000-1111-2222-3333-444455556666";
    const { entities } = await run(codex({ host: nodeFileHost(dir), ...fast }), (e) => e.has(id));
    expect(entities.get(id)).toMatchObject({ kind: "agent", parentId: "codex:project:odd-orbit", status: "idle", model: "gpt-6.2-sol" });
    expect(entities.get(id)?.activity).toEqual({ kind: "turn_end", outcome: "settled" });
  });
});

describe("opencode adapter", () => {
  test("maps sessions and child sessions from the database", async () => {
    const dir = home();
    openCodeFixture(dir, false);
    const { entities } = await run(openCode({ host: nodeFileHost(dir), ...fast }), (e) => e.has("opencode:ses_child1"));
    expect(entities.get("opencode:ses_main01")).toMatchObject({ kind: "agent", name: "Village quests", parentId: "opencode:project:llmville", status: "idle", model: "opencode-go/glm-5.3" });
    expect(entities.get("opencode:ses_child1")).toMatchObject({ kind: "subagent", parentId: "opencode:ses_main01", activity: { kind: "tool_call", label: "read PLAN.md" } });
  });
});

describe("t3 code adapter", () => {
  test("maps threads, delegated threads and runs", async () => {
    const dir = home();
    t3Fixture(dir, false);
    const { entities } = await run(t3Code({ host: nodeFileHost(dir), ...fast }), (e) => e.get("t3-code:thr_child")?.activity?.kind === "tool_call");
    expect(entities.get("t3-code:thr_main")).toMatchObject({ kind: "agent", name: "Ship v2", parentId: "t3-code:project:proj_1", status: "idle", model: "claude-opus-5-5" });
    expect(entities.get("t3-code:thr_child")).toMatchObject({ kind: "subagent", parentId: "t3-code:thr_main", status: "working", activity: { kind: "tool_call", name: "web_fetch", label: "web_fetch example.com" } });
  });
});
