import { expect, test } from "bun:test";

import { anyApi } from "../server";
import { createChatFunctions, createClientErrorFunctions, forEachOnlinePlayer, rateLimit, type JGMutationCtx } from "./server";
import { engineTestBackend, invoke, recordingDb, rows, seed, serverDoc } from "./testing";

function context(userId: string | null = "alice") {
  const t = engineTestBackend({ errors: createClientErrorFunctions(), chat: createChatFunctions() });
  const caller = userId === null ? t : t.withIdentity({ subject: userId });
  const reads = new Set<string>();
  const scheduled: { fn: unknown; args: any }[] = [];
  const host = <T>(work: (ctx: JGMutationCtx) => Promise<T>): Promise<T> =>
    t.run((ctx) => work({
      db: recordingDb(ctx.db, reads),
      auth: { getUserIdentity: async () => userId === null ? null : { subject: userId } },
      scheduler: { runAfter: async (_delay: number, fn: unknown, args: any) => { scheduled.push({ fn, args }); } },
    } as never));
  const rowsOf = (table: Parameters<typeof rows>[1]) => rows(t, table);
  return { t, caller, reads, scheduled, host, rows: rowsOf };
}
const nextCursor = (scheduled: { fn: unknown; args: any }[], continuation: unknown) => scheduled.filter(entry => entry.fn === continuation).at(-1)?.args.cursor as string;

test("rate limit isolates keys and resets exactly at expiry", async () => {
  const f = context(), policy = { key: "alice", windowMs: 100, max: 2 };
  expect((await f.host(ctx => rateLimit(ctx, { ...policy, nowMs: 1000 }))).ok).toBe(true);
  expect((await f.host(ctx => rateLimit(ctx, { ...policy, nowMs: 1050 }))).ok).toBe(true);
  expect(await f.host(ctx => rateLimit(ctx, { ...policy, nowMs: 1099 }))).toEqual({ ok: false, retryAfterMs: 1 });
  expect((await f.host(ctx => rateLimit(ctx, { ...policy, key: "bob", nowMs: 1099 }))).ok).toBe(true);
  expect((await f.host(ctx => rateLimit(ctx, { ...policy, nowMs: 1100 }))).ok).toBe(true);
  expect((await f.rows("jgRateLimits")).find(row => row.key === "alice")?.count).toBe(1);
});
test("rate limits reject nonfinite arithmetic and malformed policies", async () => {
  const f = context();
  for (const override of [{ nowMs: NaN }, { windowMs: Infinity }, { max: 1.5 }, { key: "" }, { nowMs: Number.MAX_VALUE, windowMs: Number.MAX_VALUE }]) {
    await expect(f.host(ctx => rateLimit(ctx, { key: "a", windowMs: 100, max: 1, ...override }))).rejects.toThrow();
  }
  expect(await f.rows("jgRateLimits")).toHaveLength(0);
});
test("online batches skip stale/revoked rows and deduplicate sessions across pages", async () => {
  const f = context();
  const pose = (id: string, userId: string, updatedAt: number, revokedAt?: number) => seed(f.t, "jgPoses", { _id: id, _creationTime: updatedAt, serverId: "world", userId, updatedAt, revokedAt });
  await pose("stale", "stale", 0); await pose("a1", "alice", 900); await pose("bob", "bob", 910); await pose("a2", "alice", 920); await pose("revoked", "carol", 930, 940);
  const options = { batchSize: 2, nowMs: 1000, freshWindowMs: 200, handler: "handler" as never, continuation: "next" as never };
  expect(await f.host(ctx => forEachOnlinePlayer(ctx, options))).toEqual({ scheduled: 1, remaining: true });
  expect(f.scheduled[0]?.args.players).toEqual([{ serverId: "world", userId: "bob" }]);
  expect(f.scheduled[1]?.args).toEqual({ cursor: expect.any(String), nowMs: 1000 });
  const cursor = nextCursor(f.scheduled, "next");
  expect(await f.host(ctx => forEachOnlinePlayer(ctx, { ...options, cursor }))).toEqual({ scheduled: 1, remaining: false });
  expect(f.scheduled[2]?.args.players).toEqual([{ serverId: "world", userId: "alice" }]);
  expect(f.reads.has("stale")).toBe(false);
});
test("empty online population schedules nothing and invalid windows fail", async () => {
  const f = context(), options = { handler: "h" as never, continuation: "c" as never, nowMs: 0 };
  expect(await f.host(ctx => forEachOnlinePlayer(ctx, options))).toEqual({ scheduled: 0, remaining: false });
  expect(f.scheduled).toEqual([]);
  await expect(f.host(ctx => forEachOnlinePlayer(ctx, { ...options, freshWindowMs: NaN }))).rejects.toThrow();
  await expect(f.host(ctx => forEachOnlinePlayer(ctx, { ...options, batchSize: 0 }))).rejects.toThrow();
});
test("diagnostics require identity, enforce UTF8 byte cap and author cooldown", async () => {
  const submit = (caller: ReturnType<typeof context>["caller"], args: { message: string }) => caller.mutation(anyApi.errors.reportClientError, args);
  const anonymous = context(null);
  expect(await submit(anonymous.caller, { message: "error" })).toEqual({ ok: false, reason: "unauthorized" });
  expect(await anonymous.rows("jgClientErrors")).toEqual([]);
  const f = context();
  expect(await submit(f.caller, { message: "\u{1f600}".repeat(1025) })).toEqual({ ok: false, reason: "too_long" });
  expect(await submit(f.caller, { message: "\u{1f600}".repeat(1020) })).toEqual({ ok: true });
  expect(await submit(f.caller, { message: "again" })).toEqual({ ok: false, reason: "rate_limited" });
  expect(await f.rows("jgClientErrors")).toHaveLength(1);
});
test("retention sweeps are indexed and bounded", async () => {
  const f = context(), now = Date.now();
  await seed(f.t, "jgClientErrors", ...Array.from({ length: 260 }, (_, i) => ({ _id: `old:${i}`, _creationTime: i, createdAt: 0 })), { _id: "fresh", _creationTime: now, createdAt: now });
  const sweep = async (fn: unknown) => (await invoke(f.t, fn, {})).result;
  const pruneClientErrors = (createClientErrorFunctions() as any).pruneClientErrors, pruneRateLimits = (createClientErrorFunctions() as any).pruneRateLimits;
  const first = await invoke(f.t, pruneClientErrors, {});
  expect(first.result).toEqual({ deleted: 256, remaining: true });
  expect(first.reads.has("fresh")).toBe(false);
  expect(await sweep(pruneClientErrors)).toEqual({ deleted: 4, remaining: false });
  await seed(f.t, "jgRateLimits", { _id: "expired", _creationTime: 0, key: "old", count: 1, startedAt: 0, expiresAt: 0 });
  await seed(f.t, "jgRateLimits", { _id: "active", _creationTime: now, key: "new", count: 1, startedAt: now, expiresAt: now + 100000 });
  const rateSweep = await invoke(f.t, pruneRateLimits, {});
  expect(rateSweep.result).toEqual({ deleted: 1, remaining: false });
  expect(rateSweep.reads.has("active")).toBe(false);
});
test("chat checks membership, sanitizes text, limits across channels and hides other channels", async () => {
  const f = context(), send = (args: Record<string, string>) => f.caller.mutation(anyApi.chat.sendMessage, args as never);
  await seed(f.t, "jgGameServers", serverDoc({ _id: "world", memberUserIds: ["alice"] }));
  expect(await send({ serverId: "world", channelId: "all", externalId: "bob", body: "hello" })).toEqual({ ok: false, reason: "not signed in" });
  expect(await send({ serverId: "missing", channelId: "all", body: "hello" })).toEqual({ ok: false, reason: "not a member of this server" });
  expect(await send({ serverId: "world", channelId: "all", body: "hello\u0000world" })).toEqual({ ok: true });
  expect((await f.rows("jgChatMessages"))[0]?.body).toBe("helloworld");
  expect(await send({ serverId: "world", channelId: "other", body: "again" })).toEqual({ ok: false, reason: "sending too fast" });
  expect(await f.caller.query(anyApi.chat.messages, { serverId: "world", channelId: "other" })).toEqual([]);
  expect((await f.caller.query(anyApi.chat.messages, { serverId: "world", channelId: "all" }) as unknown[])).toHaveLength(1);
});
test("chat options reject nonfinite retention and timing", () => {
  expect(() => createChatFunctions({ historyLimit: NaN })).toThrow();
  expect(() => createChatFunctions({ minIntervalMs: Infinity })).toThrow();
  expect(() => createChatFunctions({ maxBodyLength: 0 })).toThrow();
});

test("diagnostic rejection does not consume the author's allowance and exact byte boundary is accepted", async () => {
  const f = context(), submit = (caller: ReturnType<typeof context>["caller"], message: string) => caller.mutation(anyApi.errors.reportClientError, { message });
  expect(await submit(f.caller, "x".repeat(4097))).toEqual({ ok: false, reason: "too_long" });
  expect(await f.rows("jgRateLimits")).toHaveLength(0);
  expect(await submit(f.caller, "x".repeat(4096 - JSON.stringify({ message: "" }).length))).toEqual({ ok: true });
  expect(await f.rows("jgClientErrors")).toHaveLength(1);
  const other = f.t.withIdentity({ subject: "bob" });
  expect(await submit(other, "same instant, different user")).toEqual({ ok: true });
});

test("home game batching delivers one lab even when different bot actors span pages", async () => {
  const f = context();
  for (let i = 0; i < 3; i++) await seed(f.t, "jgPoses", { _id: `bot${i}`, _creationTime: i, serverId: "world", userId: `bot${i}`, homeGameId: "lab", updatedAt: 900 + i });
  const options = { batchSize: 1, nowMs: 1000, handler: "h" as never, continuation: "c" as never, groupBy: "homeGameId" as const };
  await f.host(ctx => forEachOnlinePlayer(ctx, options));
  await f.host(ctx => forEachOnlinePlayer(ctx, { ...options, cursor: nextCursor(f.scheduled, "c") }));
  await f.host(ctx => forEachOnlinePlayer(ctx, { ...options, cursor: nextCursor(f.scheduled, "c") }));
  expect(f.scheduled.filter(entry => entry.fn === "h")).toHaveLength(1);
});
test("diagnostics cap serialized bytes including JSON escaping", async () => {
  const f = context();
  expect(await f.caller.mutation(anyApi.errors.reportClientError, { message: "\u0000".repeat(1000) })).toEqual({ ok: false, reason: "too_long" });
  expect(await f.rows("jgClientErrors")).toHaveLength(0);
});

test("chat rejects unbounded channel metadata without using the rate window", async () => {
  const f = context();
  await seed(f.t, "jgGameServers", serverDoc({ _id: "world", memberUserIds: ["alice"] }));
  expect(await f.caller.mutation(anyApi.chat.sendMessage, { serverId: "world", channelId: "x".repeat(257), body: "hello" })).toEqual({ ok: false, reason: "invalid_channel_or_author" });
  expect(await f.rows("jgRateLimits")).toHaveLength(0);
});

test("chat history orders migrated messages by event time rather than insertion time", async () => {
  const f = context();
  await seed(f.t, "jgGameServers", serverDoc({ _id: "world", memberUserIds: ["alice"] }));
  await seed(f.t, "jgChatMessages", { _id: "new", _creationTime: 1, serverId: "world", channelId: "all", userId: "alice", body: "new", at: 200 });
  await seed(f.t, "jgChatMessages", { _id: "imported-old", _creationTime: 2, serverId: "world", channelId: "all", userId: "alice", body: "old", at: 100 });
  const history = await f.caller.query(anyApi.chat.messages, { serverId: "world", channelId: "all" }) as { body: string }[];
  expect(history.map(row => row.body)).toEqual(["old", "new"]);
});

test("chat history carries the author's display name when the host stored one", async () => {
  const f = context();
  await seed(f.t, "jgGameServers", serverDoc({ _id: "world", memberUserIds: ["alice"] }));
  await seed(f.t, "jgChatMessages", { _id: "named", _creationTime: 1, serverId: "world", channelId: "all", userId: "alice", authorName: "Alice", body: "hi", at: 100 });
  await seed(f.t, "jgChatMessages", { _id: "plain", _creationTime: 2, serverId: "world", channelId: "all", userId: "alice", body: "yo", at: 200 });
  expect(await f.caller.query(anyApi.chat.messages, { serverId: "world", channelId: "all" })).toStrictEqual([
    { id: "named", channelId: "all", fromUserId: "alice", fromLabel: "Alice", body: "hi", at: 100 },
    { id: "plain", channelId: "all", fromUserId: "alice", body: "yo", at: 200 },
  ]);
});
