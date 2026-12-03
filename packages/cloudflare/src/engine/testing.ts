import { createEmptyServerRow } from "@jgengine/core/runtime/snapshot";

import type { DatabaseWriter } from "../database";
import type { AnyRegisteredFunction, UserIdentity } from "../functions";
import type { AnyTables } from "../schema";
import { defineBackend, defineSchema } from "../server";
import { createTestBackend, type TestBackend } from "../test";
import { jgengineTables, type JGDataModel } from "./server";

/** @internal A stored document as tests seed and read it. */
export type Doc = Record<string, unknown> & { _id: string; _creationTime: number };

/**
 * @internal The engine tables plus `extraTables` in memory, serving `functions` (`{ runtime: createGameServerFunctions(), ... }`),
 * so engine functions run on the same store, indexes and scheduler a deployed backend uses.
 */
export function engineTestBackend(functions: Record<string, unknown>, extraTables: AnyTables = {}): TestBackend<JGDataModel> {
  return createTestBackend<JGDataModel>(defineBackend({ schema: defineSchema({ ...jgengineTables(), ...extraTables }), functions }));
}

/** @internal Writes documents with the ids and creation times they carry, so a test can name rows like `"srv-1"`. */
export async function seed<T extends Doc>(t: TestBackend<JGDataModel>, table: string, ...docs: T[]): Promise<T[]> {
  await t.runtime.importDocuments(table, docs);
  return docs;
}

/** @internal Every document of a table, oldest first, as stored now. */
export function rows(t: TestBackend<JGDataModel>, table: keyof JGDataModel & string): Promise<Doc[]> {
  return t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc[]);
}

/** @internal One document as stored now, or null. */
export function row(t: TestBackend<JGDataModel>, id: string): Promise<Doc | null> {
  return t.run(async (ctx) => (await ctx.db.get(id as never)) as Doc | null);
}

function recordDocs(reads: Set<string>, value: unknown): void {
  const docs = Array.isArray(value) ? value : value && typeof value === "object" && "page" in value ? (value as { page: unknown[] }).page : [value];
  for (const doc of docs) {
    if (doc && typeof doc === "object" && typeof (doc as { _id?: unknown })._id === "string") reads.add((doc as Doc)._id);
  }
}

const TERMINALS = new Set(["collect", "take", "first", "unique", "paginate"]);

function recordingQuery(query: object, reads: Set<string>): unknown {
  return new Proxy(query, {
    get(target, key, receiver) {
      const member = Reflect.get(target, key, receiver) as unknown;
      if (typeof member !== "function" || typeof key !== "string") return member;
      return (...args: unknown[]) => {
        const result = (member as (...a: unknown[]) => unknown).apply(target, args);
        if (TERMINALS.has(key)) return (result as Promise<unknown>).then((value) => (recordDocs(reads, value), value));
        return result && typeof result === "object" ? recordingQuery(result, reads) : result;
      };
    },
  });
}

/** @internal `db` that records the id of every document a handler received, to prove bounded reads. */
export function recordingDb(db: DatabaseWriter<JGDataModel>, reads: Set<string>): DatabaseWriter<JGDataModel> {
  return new Proxy(db, {
    get(target, key, receiver) {
      const member = Reflect.get(target, key, receiver) as unknown;
      if (key === "get") return async (...args: unknown[]) => {
        const found = await (member as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        recordDocs(reads, found);
        return found;
      };
      if (key === "query") return (table: string) => recordingQuery((member as (t: string) => object).call(target, table), reads);
      return member;
    },
  });
}

/**
 * @internal Runs a registered function's handler in one transaction, as `identity` (or signed out), and
 * returns its result with the ids of every document it read. A mutation's writes commit; a throw rolls back.
 */
export async function invoke(
  t: TestBackend<JGDataModel>,
  fn: unknown,
  args: unknown = {},
  identity: Partial<UserIdentity> | null = null,
): Promise<{ result: unknown; reads: Set<string> }> {
  const reads = new Set<string>();
  const user = identity === null ? null : { issuer: "test", tokenIdentifier: `test|${identity.subject}`, subject: "user", ...identity };
  const result = await t.run((ctx) =>
    Promise.resolve((fn as AnyRegisteredFunction).handler({ db: recordingDb(ctx.db, reads), scheduler: ctx.scheduler, auth: { getUserIdentity: async () => user } }, args)),
  );
  return { result, reads };
}

/** @internal A `jgGameServers` row with sane defaults for handler tests. */
export function serverDoc(overrides: Partial<Doc> & { _id: string }): Doc {
  const now = Date.now();
  return {
    _creationTime: now,
    gameId: "demo",
    status: "running",
    visibility: "public",
    memberUserIds: ["alice"],
    slotsPerServer: 16,
    save: "none",
    serverState: createEmptyServerRow(),
    sessionPlayers: {},
    revision: 0,
    tickAnchorMs: now - 5_000,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** @internal A `jgPlayerProfiles` row for a member of a player-persisting server. */
export function profileDoc(args: { userId: string; gameId: string; playerState: unknown; revision?: number }): Doc {
  const now = Date.now();
  return {
    _id: `jgPlayerProfiles:${args.gameId}:${args.userId}`,
    _creationTime: now,
    userId: args.userId,
    gameId: args.gameId,
    playerState: args.playerState,
    revision: args.revision ?? 1,
    createdAt: now,
    updatedAt: now,
  };
}
