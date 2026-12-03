import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { anyApi, cronJobs, defineBackend, defineSchema, defineTable, httpAction, httpRouter, serverKit, v, type DataModelFromSchema, type Id } from "./server";
import indexRangesBackend from "./fixtures/indexRanges";
import { createTestBackend } from "./test";
import { compareBytes, compareValues, encodeValue } from "./values";

const schema = defineSchema({
  items: defineTable({
    owner: v.string(),
    score: v.number(),
    tag: v.optional(v.string()),
    bid: v.optional(v.object({ owner: v.string(), amount: v.number() })),
  })
    .index("by_owner_score", ["owner", "score"])
    .index("by_tag", ["tag"])
    .index("by_bid_owner", ["bid.owner"]),
  log: defineTable({ text: v.string() }),
});

type DM = DataModelFromSchema<typeof schema>;
const { query, mutation, internalMutation, action } = serverKit<DM>();

const api = anyApi;

const items = {
  add: mutation({
    args: { owner: v.string(), score: v.number(), tag: v.optional(v.string()) },
    handler: (ctx, args) => ctx.db.insert("items", args),
  }),
  addThenFail: mutation({
    args: { owner: v.string() },
    handler: async (ctx, args) => {
      await ctx.db.insert("items", { owner: args.owner, score: 1 });
      await ctx.scheduler.runAfter(0, api.items.writeLog, { text: "never" });
      throw new Error("boom");
    },
  }),
  range: query({
    args: { owner: v.string(), min: v.number(), max: v.number() },
    handler: (ctx, args) =>
      ctx.db
        .query("items")
        .withIndex("by_owner_score", (q) => q.eq("owner", args.owner).gt("score", args.min).lte("score", args.max))
        .collect(),
  }),
  top: query({
    args: { owner: v.string() },
    handler: (ctx, args) => ctx.db.query("items").withIndex("by_owner_score", (q) => q.eq("owner", args.owner)).order("desc").first(),
  }),
  untagged: query({ args: {}, handler: (ctx) => ctx.db.query("items").withIndex("by_tag", (q) => q.eq("tag", undefined)).collect() }),
  tagged: query({ args: {}, handler: (ctx) => ctx.db.query("items").withIndex("by_tag", (q) => q.gt("tag", undefined)).collect() }),
  bidBy: query({ args: { owner: v.string() }, handler: (ctx, args) => ctx.db.query("items").withIndex("by_bid_owner", (q) => q.eq("bid.owner", args.owner)).collect() }),
  setBid: mutation({
    args: { id: v.id("items"), owner: v.optional(v.string()) },
    handler: (ctx, args) => ctx.db.patch(args.id, { bid: args.owner === undefined ? undefined : { owner: args.owner, amount: 5 } }),
  }),
  page: query({
    args: { cursor: v.union(v.string(), v.null()), numItems: v.number(), endCursor: v.optional(v.string()), maximumRowsRead: v.optional(v.number()) },
    handler: (ctx, args) => ctx.db.query("items").order("desc").paginate(args),
  }),
  writeLog: internalMutation({ args: { text: v.string() }, handler: (ctx, args) => ctx.db.insert("log", { text: args.text }) }),
  chain: mutation({
    args: { steps: v.number() },
    handler: async (ctx, args) => {
      await ctx.db.insert("log", { text: `step ${args.steps}` });
      if (args.steps > 1) await ctx.scheduler.runAfter(0, api.items.chain, { steps: args.steps - 1 });
    },
  }),
  later: mutation({
    args: { at: v.number(), text: v.string() },
    handler: (ctx, args) => ctx.scheduler.runAt(args.at, api.items.writeLog, { text: args.text }),
  }),
  cancel: mutation({ args: { id: v.string() }, handler: (ctx, args) => ctx.scheduler.cancel(args.id as Id<"_scheduled_functions">) }),
  logs: query({ args: {}, handler: async (ctx) => (await ctx.db.query("log").collect()).map((row) => row.text) }),
  whoami: query({ args: {}, handler: async (ctx) => (await ctx.auth.getUserIdentity())?.subject ?? null }),
  normalize: query({ args: { id: v.string() }, handler: (ctx, args) => ctx.db.normalizeId("items", args.id) }),
  count: action({ args: {}, handler: async (ctx): Promise<number> => ((await ctx.runQuery(api.items.untagged, {})) as unknown[]).length }),
  tick: internalMutation({ args: {}, handler: (ctx) => ctx.db.insert("log", { text: "tick" }) }),
};

const crons = cronJobs();
crons.interval("tick", { seconds: 10 }, api.items.tick);

const http = httpRouter();
http.route({
  path: "/hello",
  method: "GET",
  handler: httpAction(async (ctx, request) => new Response(`hi ${new URL(request.url).searchParams.get("n")} ${(await ctx.auth.getUserIdentity())?.subject ?? "nobody"}`)),
});

const backend = defineBackend({ schema, functions: { items }, http });
const withCrons = defineBackend({ ...backend, crons });

afterEach(() => setSystemTime());

describe("indexes", () => {
  test("eq prefix with a gt..lte range, in order", async () => {
    const t = createTestBackend<DM>(backend);
    for (const score of [5, 1, 3, 9, 7]) await t.mutation(api.items.add, { owner: "a", score });
    await t.mutation(api.items.add, { owner: "b", score: 4 });
    const found = (await t.query(api.items.range, { owner: "a", min: 1, max: 7 })) as { score: number }[];
    expect(found.map((row) => row.score)).toEqual([3, 5, 7]);
    expect(((await t.query(api.items.top, { owner: "a" })) as { score: number }).score).toBe(9);
  });

  test("eq(field, undefined) finds missing fields and gt(field, undefined) finds set ones", async () => {
    const t = createTestBackend<DM>(backend);
    await t.mutation(api.items.add, { owner: "a", score: 1 });
    await t.mutation(api.items.add, { owner: "a", score: 2, tag: "x" });
    await t.mutation(api.items.add, { owner: "a", score: 3, tag: "" });
    expect(((await t.query(api.items.untagged, {})) as { score: number }[]).map((row) => row.score)).toEqual([1]);
    expect(((await t.query(api.items.tagged, {})) as { score: number }[]).map((row) => row.score)).toEqual([3, 2]);
  });

  test("dotted paths index nested fields and follow patches that clear them", async () => {
    const t = createTestBackend<DM>(backend);
    const id = await t.mutation(api.items.add, { owner: "a", score: 1 });
    await t.mutation(api.items.setBid, { id, owner: "zed" });
    expect(await t.query(api.items.bidBy, { owner: "zed" })).toHaveLength(1);
    await t.mutation(api.items.setBid, { id });
    expect(await t.query(api.items.bidBy, { owner: "zed" })).toHaveLength(0);
  });

  test("every field of a four-field index, and _creationTime after an unset field", async () => {
    const t = createTestBackend(indexRangesBackend);
    await t.mutation(api.slots.add, { host: "h", rack: "r", slot: 0, live: true });
    await t.mutation(api.slots.add, { host: "h", rack: "r", slot: 0, live: false, paidAt: 1 });
    const cutoffId = await t.mutation(api.slots.add, { host: "h", rack: "r", slot: 1, live: true });
    await t.mutation(api.slots.add, { host: "h", rack: "r", slot: 2, live: true });
    const cutoff = ((await t.run((ctx) => ctx.db.get(cutoffId as never))) as { _creationTime: number })._creationTime;
    expect(((await t.query(api.slots.liveSlot, { host: "h", rack: "r", slot: 0 })) as { slot: number }[]).map((row) => row.slot)).toEqual([0]);
    expect(await t.query(api.slots.liveAbove, { host: "h", rack: "r", slot: 0 })).toHaveLength(1);
    expect(((await t.query(api.slots.unpaidAfter, { host: "h", after: cutoff })) as { slot: number }[]).map((row) => row.slot)).toEqual([2]);
  });

  test("paginate walks every document once", async () => {
    const t = createTestBackend<DM>(backend);
    for (let i = 0; i < 7; i += 1) await t.mutation(api.items.add, { owner: "a", score: i });
    const seen: number[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < 10; pages += 1) {
      const result = (await t.query(api.items.page, { cursor, numItems: 3 })) as { page: { score: number }[]; isDone: boolean; continueCursor: string };
      seen.push(...result.page.map((row) => row.score));
      cursor = result.continueCursor;
      if (result.isDone) break;
    }
    expect(seen).toEqual([6, 5, 4, 3, 2, 1, 0]);
    const exact = (await t.query(api.items.page, { cursor: null, numItems: 7 })) as { page: unknown[]; isDone: boolean };
    expect(exact.page).toHaveLength(7);
    expect(exact.isDone).toBe(true);
    const capped = (await t.query(api.items.page, { cursor: null, numItems: 7, maximumRowsRead: 100 })) as { isDone: boolean };
    expect(capped.isDone).toBe(true);
    const firstFive = (await t.query(api.items.page, { cursor: null, numItems: 5 })) as { continueCursor: string };
    const pinned = (await t.query(api.items.page, { cursor: null, numItems: 1, endCursor: firstFive.continueCursor })) as { page: { score: number }[]; pageStatus: unknown };
    expect(pinned.page.map((row) => row.score)).toEqual([6, 5, 4, 3, 2]);
    expect(pinned.pageStatus).toBeNull();
    const split = (await t.query(api.items.page, { cursor: null, numItems: 1, endCursor: firstFive.continueCursor, maximumRowsRead: 3 })) as { page: unknown[]; pageStatus: unknown };
    expect(split.page).toHaveLength(3);
    expect(split.pageStatus).toBe("SplitRequired");
  });

  test("byte order of encoded values matches compareValues", () => {
    const values = [undefined, null, -NaN, -Infinity, -2.5, -0, 0, 1e-9, 3, 1e300, Infinity, NaN, false, true, "", "\u0000", "a", "a\u0000b", "ab", "b", "é", [], [1], [1, 2], [2], {}, { a: 1 }];
    for (const a of values) {
      for (const b of values) {
        expect(Math.sign(compareBytes(encodeValue(a), encodeValue(b)))).toBe(Math.sign(compareValues(a, b)));
      }
    }
  });
});

describe("transactions", () => {
  test("a mutation that throws leaves no writes and no scheduled jobs", async () => {
    const t = createTestBackend<DM>(backend);
    await expect(t.mutation(api.items.addThenFail, { owner: "a" })).rejects.toThrow("boom");
    expect(await t.query(api.items.untagged, {})).toHaveLength(0);
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(api.items.logs, {})).toEqual([]);
  });

  test("non-finite numbers survive storage and the socket", async () => {
    const t = createTestBackend<DM>(backend);
    for (const score of [Infinity, -Infinity, NaN]) await t.mutation(api.items.add, { owner: "f", score });
    const scores = ((await t.query(api.items.range, { owner: "f", min: -Infinity - 1, max: NaN })) as { score: number }[]).map((row) => row.score);
    expect(scores.map(String)).toEqual(["Infinity", "NaN"]);
    const all = (await t.run(async (ctx) => ctx.db.query("items").collect())).map((row) => String(row.score));
    expect(all.sort()).toEqual(["-Infinity", "Infinity", "NaN"]);
  });

  test("arguments are validated before the handler runs", async () => {
    const t = createTestBackend<DM>(backend);
    await expect(t.mutation(api.items.add, { owner: "a", score: "high" } as never)).rejects.toThrow("score must be a number");
    await expect(t.mutation(api.items.add, { owner: "a", score: 1, extra: true } as never)).rejects.toThrow("extra is not an allowed field");
  });

  test("normalizeId knows a table's ids, even after delete", async () => {
    const t = createTestBackend<DM>(backend);
    const id = (await t.mutation(api.items.add, { owner: "a", score: 1 })) as Id<"items">;
    expect(await t.query(api.items.normalize, { id })).toBe(id);
    await t.run(async (ctx) => ctx.db.delete(id));
    expect(await t.query(api.items.normalize, { id })).toBe(id);
    expect(await t.query(api.items.normalize, { id: "nonsense" })).toBeNull();
  });
});

describe("scheduler", () => {
  test("runAfter(0) chains run in order", async () => {
    const t = createTestBackend<DM>(backend);
    await t.mutation(api.items.chain, { steps: 3 });
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(api.items.logs, {})).toEqual(["step 3", "step 2", "step 1"]);
  });

  test("runAt waits for its time and cancel stops it", async () => {
    const start = Date.parse("2026-12-03T00:00:00Z");
    setSystemTime(new Date(start));
    const t = createTestBackend<DM>(backend);
    await t.mutation(api.items.later, { at: start + 60_000, text: "kept" });
    const cancelled = await t.mutation(api.items.later, { at: start + 60_000, text: "cancelled" });
    await t.mutation(api.items.cancel, { id: cancelled as string });
    const jobs = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.map((job) => [job.name, job.state.kind, job.args])).toEqual([
      ["items:writeLog", "pending", [{ text: "kept" }]],
      ["items:writeLog", "canceled", [{ text: "cancelled" }]],
    ]);
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(api.items.logs, {})).toEqual([]);
    setSystemTime(new Date(start + 61_000));
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(api.items.logs, {})).toEqual(["kept"]);
  });

  test("crons repeat on their interval and pause while idle", async () => {
    const start = Date.parse("2026-12-03T00:00:00Z");
    setSystemTime(new Date(start));
    const t = createTestBackend<DM>(withCrons);
    setSystemTime(new Date(start + 10_500));
    await t.finishInProgressScheduledFunctions();
    setSystemTime(new Date(start + 21_000));
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(api.items.logs, {})).toEqual(["tick", "tick"]);
    setSystemTime(new Date(start + 60 * 60_000));
    expect(t.runtime.isIdle()).toBe(true);
    expect(t.runtime.nextWakeAt()).toBeNull();
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(api.items.logs, {})).toHaveLength(2);
    t.runtime.touch();
    await t.finishInProgressScheduledFunctions();
    expect(await t.query(api.items.logs, {})).toHaveLength(3);
  });
});

test("functions register from module namespaces, as a backend's index imports them", async () => {
  const fixture = await import("./fixtures/notesBackend");
  const definition = fixture.default;
  const t = createTestBackend(defineBackend({ ...definition, functions: { fixture: await import("./fixtures/notesModule") } }));
  expect(t.runtime.hasFunction("fixture:count")).toBe(true);
});

describe("actions, http and accounts", () => {
  test("actions call queries and http routes see the caller", async () => {
    const t = createTestBackend<DM>(backend);
    await t.mutation(api.items.add, { owner: "a", score: 1 });
    expect(await t.action(api.items.count, {})).toBe(1);
    expect(await (await t.withIdentity({ subject: "u1" }).fetch("/hello?n=3")).text()).toBe("hi 3 u1");
    expect((await t.fetch("/missing")).status).toBe(404);
  });

  test("a guest who signs up keeps their account id; sign-out revokes the token", async () => {
    const t = createTestBackend<DM>(backend);
    const guest = await t.runtime.signInAsGuest();
    const guestIdentity = await t.runtime.identify(guest.token);
    expect(guestIdentity?.isAnonymous).toBe(true);
    const upgraded = await t.runtime.signUp({ email: "Lab@Example.com", password: "correct horse" }, guestIdentity);
    expect(upgraded.accountId).toBe(guest.accountId);
    expect(upgraded.isAnonymous).toBe(false);
    await expect(t.runtime.signIn({ email: "lab@example.com", password: "wrong pass" })).rejects.toThrow("Wrong email or password");
    const again = await t.runtime.signIn({ email: "lab@example.com", password: "correct horse" });
    expect(again.accountId).toBe(guest.accountId);
    await t.runtime.signOut(again.token);
    expect(await t.runtime.identify(again.token)).toBeNull();
    expect((await t.runtime.identify(upgraded.token))?.subject).toBe(guest.accountId);
    await expect(t.runtime.signUp({ email: "lab@example.com", password: "another one" }, null)).rejects.toThrow("already exists");
  });

  test("tokens from an extra RS256 issuer identify the caller with their claims", async () => {
    const pair = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "bot-1" };
    const t = createTestBackend<DM>({ ...backend, auth: { issuers: [{ issuer: "https://bots.test", audience: "bots", keys: [jwk] }] } });
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${encode({ alg: "RS256", kid: "bot-1" })}.${encode({ sub: "bot:owner", iss: "https://bots.test", aud: "bots", bot_nonce: "n1", exp: Math.floor(Date.now() / 1000) + 60 })}`;
    const signature = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(input))).toString("base64url");
    const identity = await t.runtime.identify(`${input}.${signature}`);
    expect(identity?.subject).toBe("bot:owner");
    expect(identity?.["bot_nonce"]).toBe("n1");
    expect(await t.runtime.identify(`${input}.${signature.slice(0, -4)}AAAA`)).toBeNull();
  });
});
