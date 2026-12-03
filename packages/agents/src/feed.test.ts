import { describe, expect, test } from "bun:test";
import { AgentFeed, type AdapterContext } from "./feed";
import { applyEvent, parseAgentEvent, type AgentEntity, type FeedFrame } from "./schema";

function manual(text = false) {
  let context: AdapterContext | null = null;
  const adapter = { source: "test", text, start: (c: AdapterContext) => { context = c; } };
  return { adapter, ctx: () => context as unknown as AdapterContext };
}

const base = { parentId: "test", model: null };

describe("schema", () => {
  test("rejects malformed events and clamps quota", () => {
    expect(parseAgentEvent({ type: "spawn", id: "a", source: "s", ts: 1, kind: "dragon", name: "x" })).toBeNull();
    expect(parseAgentEvent({ type: "status", id: "a", source: "s", ts: 1, status: "sleeping" })).toBeNull();
    expect(parseAgentEvent({ type: "activity", id: "a", source: "s", ts: 1, activity: { kind: "tool_call", name: "bash" } })).toBeNull();
    expect(parseAgentEvent({ type: "quota", id: "q", source: "s", ts: 1, pool: "claude", usedPct: 140 })).toMatchObject({ usedPct: 100 });
  });

  test("applyEvent builds entity state and removes on despawn", () => {
    const entities = new Map<string, AgentEntity>();
    applyEvent(entities, { type: "spawn", id: "a", parentId: "p", source: "s", model: "m", ts: 1, kind: "agent", name: "A" });
    applyEvent(entities, { type: "activity", id: "a", parentId: null, source: "s", model: null, ts: 2, activity: { kind: "tool_call", callId: "c", name: "bash", label: "git push" } });
    applyEvent(entities, { type: "link", id: "a", parentId: null, source: "s", model: null, ts: 3, link: { kind: "pr_opened", url: "https://github.com/o/r/pull/1" } });
    applyEvent(entities, { type: "link", id: "a", parentId: null, source: "s", model: null, ts: 4, link: { kind: "pr_opened", url: "https://github.com/o/r/pull/1" } });
    expect(entities.get("a")).toMatchObject({ status: "working", parentId: "p", model: "m", links: [{ kind: "pr_opened" }], updatedTs: 4 });
    applyEvent(entities, { type: "despawn", id: "a", parentId: null, source: "s", model: null, ts: 5 });
    expect(entities.has("a")).toBe(false);
  });
});

describe("feed", () => {
  test("sends a snapshot on subscribe, then live events", () => {
    const { adapter, ctx } = manual();
    const feed = new AgentFeed({ adapters: [adapter] });
    feed.start();
    ctx().emit({ ...base, type: "spawn", id: "a", kind: "agent", name: "A" });
    const frames: FeedFrame[] = [];
    feed.subscribe((f) => frames.push(f));
    ctx().emit({ ...base, type: "status", id: "a", status: "working" });
    expect(frames[0]).toMatchObject({ t: "hello", v: 1, entities: [{ id: "test", kind: "source" }, { id: "a", source: "test" }] });
    expect(frames[1]).toMatchObject({ t: "event", event: { type: "status", id: "a", source: "test", status: "working" } });
  });

  test("strips reply text unless the source opted in, and drops events for unknown entities", () => {
    for (const text of [false, true]) {
      const { adapter, ctx } = manual(text);
      const feed = new AgentFeed({ adapters: [adapter] });
      const frames: FeedFrame[] = [];
      feed.subscribe((f) => frames.push(f));
      feed.start();
      ctx().emit({ ...base, type: "status", id: "ghost", status: "working" });
      ctx().emit({ ...base, type: "spawn", id: "a", kind: "agent", name: "A" });
      ctx().emit({ ...base, type: "activity", id: "a", activity: { kind: "reply_chunk", chars: 5, text: "hello" } });
      const events = frames.flatMap((f) => (f.t === "event" ? [f.event] : []));
      expect(events.some((e) => e.id === "ghost")).toBe(false);
      expect(events.at(-1)).toMatchObject({ activity: text ? { chars: 5, text: "hello" } : { chars: 5 } });
      if (!text) expect(JSON.stringify(events.at(-1))).not.toContain("hello");
    }
  });

  test("rate-limits activity per source but never lifecycle events", () => {
    let now = 0;
    const { adapter, ctx } = manual();
    const feed = new AgentFeed({ adapters: [adapter], maxEventsPerSecond: 5, now: () => now });
    feed.start();
    ctx().emit({ ...base, type: "spawn", id: "a", kind: "agent", name: "A" });
    const frames: FeedFrame[] = [];
    feed.subscribe((f) => frames.push(f));
    for (let i = 0; i < 20; i++) ctx().emit({ ...base, type: "activity", id: "a", activity: { kind: "reply_chunk", chars: i } });
    ctx().emit({ ...base, type: "status", id: "a", status: "idle" });
    const events = frames.flatMap((f) => (f.t === "event" ? [f.event] : []));
    expect(events.filter((e) => e.type === "activity").length).toBe(5);
    expect(events.at(-1)).toMatchObject({ type: "status", status: "idle" });
    now = 1000;
    ctx().emit({ ...base, type: "activity", id: "a", activity: { kind: "turn_start" } });
    expect(frames.at(-1)).toMatchObject({ t: "event", event: { type: "activity" } });
  });

  test("turns an adapter failure into a short notice", async () => {
    const feed = new AgentFeed({ adapters: [{ source: "boom", start: async () => { throw new Error("socket closed"); } }] });
    const frames: FeedFrame[] = [];
    feed.subscribe((f) => frames.push(f));
    feed.start();
    await Bun.sleep(5);
    expect(frames.at(-1)).toEqual({ t: "notice", source: "boom", message: "stopped: socket closed" });
  });
});
