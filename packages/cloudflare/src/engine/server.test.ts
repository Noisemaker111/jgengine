import { expect, test } from "bun:test";

import { createGameRuntime } from "@jgengine/core/runtime/gameRuntime";
import { markPlayerDirty, type GameRuntimeSnapshot } from "@jgengine/core/runtime/snapshot";

import type { UserIdentity } from "../functions";
import type { TestBackend } from "../test";
import {
  JG_MAX_MEMBERS_PER_SERVER,
  MAX_CHUNKS_PER_QUERY,
  REVISION_CONFLICT_REASON,
  canJoinPrivateServer,
  createGameServerFunctions,
  isListablePublicly,
  resolveActor,
  type JGDataModel,
  type JGMutationCtx,
} from "./server";
import { engineTestBackend, invoke, profileDoc, recordingDb, row, rows, seed, serverDoc, type Doc } from "./testing";

function identity(overrides: Partial<UserIdentity> = {}): UserIdentity {
  return {
    tokenIdentifier: "issuer|alice",
    subject: "alice",
    issuer: "issuer",
    ...overrides,
  };
}

function authCtx(user: UserIdentity | null) {
  return { auth: { getUserIdentity: async () => user } };
}

type GoldGrantInput = { userId: string; amount: number };

function isGoldGrantInput(input: unknown): input is GoldGrantInput {
  return (
    typeof input === "object" &&
    input !== null &&
    typeof (input as GoldGrantInput).userId === "string" &&
    typeof (input as GoldGrantInput).amount === "number"
  );
}

function makeRuntime() {
  return createGameRuntime({
    gameId: "occ-demo",
    save: { auto: "5s", scope: "player" },
    commands: {
      "gold.grant": {
        validate: (_snapshot: GameRuntimeSnapshot, input: unknown) =>
          isGoldGrantInput(input) ? null : { reason: "userId and amount required" },
        apply: (snapshot: GameRuntimeSnapshot, input: unknown) => {
          const { userId, amount } = input as GoldGrantInput;
          const player = snapshot.players[userId];
          if (!player) return snapshot;
          return markPlayerDirty(
            {
              ...snapshot,
              players: {
                ...snapshot.players,
                [userId]: {
                  ...player,
                  economy: { ...player.economy, gold: (player.economy.gold ?? 0) + amount },
                },
              },
            },
            userId,
          );
        },
      },
    },
  });
}

function hydrateAt(revision: number, gold: number): GameRuntimeSnapshot {
  return makeRuntime().hydrate({
    gameId: "occ-demo",
    serverId: "srv-1",
    serverRow: { entities: [], objects: [], session: {} },
    playersByUserId: {
      alice: {
        userId: "alice",
        inventories: {},
        economy: { gold },
        unlocks: [],
        session: {},
      },
    },
    chunksByKey: {},
    revision,
  });
}

function backendFor(fns: ReturnType<typeof createGameServerFunctions>): TestBackend<JGDataModel> {
  return engineTestBackend({ runtime: fns });
}

/** Runs a host helper inside one transaction with a signed-out ctx, recording every document it reads. */
function inCtx<R>(
  t: TestBackend<JGDataModel>,
  reads: Set<string>,
  body: (ctx: JGMutationCtx) => Promise<R>,
): Promise<R> {
  return t.run((ctx) =>
    body({ ...ctx, db: recordingDb(ctx.db, reads), auth: { getUserIdentity: async () => null } } as never),
  );
}

test("applyCommand seeds from stored revision and advances it", () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const snapshot = hydrateAt(7, 10);
  expect(snapshot.revision).toBe(7);

  const result = fns.helpers.applyCommand({
    gameId: "occ-demo",
    loadedRevision: 7,
    currentRevision: 7,
    snapshot,
    actorUserId: "alice",
    command: "gold.grant",
    input: { userId: "alice", amount: 5 },
  });

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.snapshot.revision).toBe(8);
    expect(result.snapshot.players.alice?.economy.gold).toBe(15);
  }
});

test("applyCommand refuses a snapshot loaded at a revision the server has since left", () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  let store = { revision: 2, snapshot: hydrateAt(2, 0) };

  const first = fns.helpers.applyCommand({
    gameId: "occ-demo",
    loadedRevision: store.revision,
    currentRevision: store.revision,
    snapshot: store.snapshot,
    actorUserId: "alice",
    command: "gold.grant",
    input: { userId: "alice", amount: 5 },
  });
  expect(first.ok).toBe(true);
  if (!first.ok) throw new Error("first command failed");
  store = { revision: first.snapshot.revision, snapshot: first.snapshot };

  const staleBase = hydrateAt(2, 0);
  const concurrent = fns.helpers.applyCommand({
    gameId: "occ-demo",
    loadedRevision: 2,
    currentRevision: store.revision,
    snapshot: staleBase,
    actorUserId: "alice",
    command: "gold.grant",
    input: { userId: "alice", amount: 3 },
  });
  expect(concurrent).toEqual({ ok: false, reason: REVISION_CONFLICT_REASON });

  const retried = fns.helpers.applyCommand({
    gameId: "occ-demo",
    loadedRevision: store.revision,
    currentRevision: store.revision,
    snapshot: store.snapshot,
    actorUserId: "alice",
    command: "gold.grant",
    input: { userId: "alice", amount: 3 },
  });
  expect(retried.ok).toBe(true);
  if (retried.ok) {
    expect(retried.snapshot.players.alice?.economy.gold).toBe(8);
    expect(retried.snapshot.revision).toBe(4);
  }
});

test("hydrate preserves non-zero server revision", () => {
  const snapshot = hydrateAt(42, 1);
  expect(snapshot.revision).toBe(42);
});

test("resolveActor binds a signed-in caller to their own identity", async () => {
  const actor = await resolveActor(authCtx(identity({ subject: "alice" })), undefined, "required");
  expect(actor).toBe("alice");
});

test("resolveActor rejects a signed-in caller claiming another player's externalId", async () => {
  const actor = await resolveActor(authCtx(identity({ subject: "alice" })), "bob", "required");
  expect(actor).toBeNull();
});

test("resolveActor accepts a signed-in caller's externalId when it matches their own subject", async () => {
  const actor = await resolveActor(authCtx(identity({ subject: "alice" })), "alice", "required");
  expect(actor).toBe("alice");
});

test("resolveActor rejects every caller in required mode with no backend identity", async () => {
  const actor = await resolveActor(authCtx(null), "anyone", "required");
  expect(actor).toBeNull();
});

test("resolveActor rejects a caller with no identity and no claim, even in anonymous mode", async () => {
  const actor = await resolveActor(authCtx(null), undefined, "anonymous");
  expect(actor).toBeNull();
});

test("isListablePublicly excludes private servers, includes public and undefined", () => {
  expect(isListablePublicly("private")).toBe(false);
  expect(isListablePublicly("public")).toBe(true);
  expect(isListablePublicly(undefined)).toBe(true);
});

test("canJoinPrivateServer rejects a non-member with no code or a wrong code", () => {
  expect(canJoinPrivateServer({ isMember: false, joinCode: "SECRET1", suppliedCode: undefined })).toBe(
    false,
  );
  expect(canJoinPrivateServer({ isMember: false, joinCode: "SECRET1", suppliedCode: "WRONG" })).toBe(
    false,
  );
  expect(canJoinPrivateServer({ isMember: false, joinCode: undefined, suppliedCode: undefined })).toBe(
    false,
  );
});

test("canJoinPrivateServer accepts a non-member presenting the matching (case-insensitive) code", () => {
  expect(canJoinPrivateServer({ isMember: false, joinCode: "SECRET1", suppliedCode: "secret1" })).toBe(
    true,
  );
});

test("canJoinPrivateServer always accepts an existing member, code or not", () => {
  expect(canJoinPrivateServer({ isMember: true, joinCode: "SECRET1", suppliedCode: undefined })).toBe(
    true,
  );
});

const PLAYER_SAVE = { auto: "5s", scope: "player" } as const;

function player(userId: string, gold: number) {
  return { userId, inventories: {}, economy: { gold }, unlocks: [], session: {} };
}

function goldOf(docs: Doc[], userId: string): number | undefined {
  const found = docs.find((doc) => doc.userId === userId);
  return (found?.playerState as { economy: Record<string, number> } | undefined)?.economy.gold;
}

/** A runtime whose onNewPlayer grants starting money, the shape issue #1617 reported as lost. */
function grantRuntime() {
  return createGameRuntime({
    gameId: "grant-demo",
    save: PLAYER_SAVE,
    commands: {},
    loop: {
      onNewPlayer(ctx) {
        const existing = ctx.snapshot.players[ctx.player.userId];
        if (!existing) return;
        ctx.setSnapshot(
          markPlayerDirty(
            {
              ...ctx.snapshot,
              players: {
                ...ctx.snapshot.players,
                [ctx.player.userId]: { ...existing, economy: { ...existing.economy, gold: 100 } },
              },
            },
            ctx.player.userId,
          ),
        );
      },
    },
  });
}

test("joinServer persists the profile an onNewPlayer grant just created", async () => {
  const fns = createGameServerFunctions({ runtimes: [grantRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({ _id: "srv:join", gameId: "grant-demo", memberUserIds: [], save: PLAYER_SAVE }),
  );

  const { result } = await invoke(t, fns.joinServer, {
    gameId: "grant-demo",
    serverId: "srv:join",
    externalId: "alice",
  });

  expect((result as { serverId: string; isNew: boolean }).isNew).toBe(true);
  expect(goldOf(await rows(t, "jgPlayerProfiles"), "alice")).toBe(100);
});

test("flushSave rewrites every member's profile and clears dirtyAt", async () => {
  const fns = createGameServerFunctions({ runtimes: [grantRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:flush",
      gameId: "grant-demo",
      save: PLAYER_SAVE,
      dirtyAt: 1,
      sessionPlayers: { alice: player("alice", 42) },
    }),
  );
  await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "alice", gameId: "grant-demo", playerState: player("alice", 42) }),
  );

  const { result: flushed } = await invoke(t, fns.flushSave, {
    serverId: "srv:flush",
    externalId: "alice",
  });

  expect(flushed).toBe(true);
  expect(goldOf(await rows(t, "jgPlayerProfiles"), "alice")).toBe(42);
  expect((await row(t, "srv:flush"))?.dirtyAt).toBeUndefined();
});

test("flushDirtyServers writes profiles for every dirty server it sweeps", async () => {
  const fns = createGameServerFunctions({ runtimes: [grantRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:sweep",
      gameId: "grant-demo",
      save: PLAYER_SAVE,
      dirtyAt: Date.now(),
      memberUserIds: ["alice", "bob"],
      sessionPlayers: { alice: player("alice", 7), bob: player("bob", 9) },
    }),
  );
  await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "alice", gameId: "grant-demo", playerState: player("alice", 7) }),
  );
  await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "bob", gameId: "grant-demo", playerState: player("bob", 9) }),
  );

  const { result } = await invoke(t, fns.flushDirtyServers, {});

  expect((result as { saved: number }).saved).toBe(1);
  const profiles = await rows(t, "jgPlayerProfiles");
  expect(goldOf(profiles, "alice")).toBe(7);
  expect(goldOf(profiles, "bob")).toBe(9);
});

test("helpers compose a snapshot write with a host table write in one transaction", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:helpers",
      gameId: "occ-demo",
      save: PLAYER_SAVE,
      sessionPlayers: { alice: player("alice", 10) },
    }),
  );
  await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "alice", gameId: "occ-demo", playerState: player("alice", 10) }),
  );

  await inCtx(t, new Set(), async (ctx) => {
    const loaded = await fns.helpers.loadSnapshot(ctx, "srv:helpers");
    expect(loaded).not.toBeNull();
    if (!loaded) throw new Error("server missing");

    const applied = fns.helpers.applyCommand({
      gameId: loaded.server.gameId,
      loadedRevision: loaded.server.revision,
      currentRevision: loaded.server.revision,
      snapshot: loaded.snapshot,
      actorUserId: "alice",
      command: "gold.grant",
      input: { userId: "alice", amount: 5 },
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error(applied.reason);

    await fns.helpers.persistSnapshot(ctx, loaded.server, applied.snapshot);
    await ctx.db.insert("jgFeedBuffers", {
      serverId: loaded.server._id,
      action: "audit",
      entries: [{ userId: "alice", amount: 5 }],
      updatedAt: 1,
    });
  });

  expect(goldOf(await rows(t, "jgPlayerProfiles"), "alice")).toBe(15);
  expect(await rows(t, "jgFeedBuffers")).toHaveLength(1);
});

test("helpers.runCommand shares the registered mutation's implementation", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:shared",
      gameId: "occ-demo",
      save: PLAYER_SAVE,
      sessionPlayers: { alice: player("alice", 1) },
    }),
  );
  await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "alice", gameId: "occ-demo", playerState: player("alice", 1) }),
  );

  const args = {
    serverId: "srv:shared",
    command: "gold.grant",
    input: { userId: "alice", amount: 2 },
    externalId: "alice",
  };

  expect(await inCtx(t, new Set(), (ctx) => fns.helpers.runCommand(ctx, args))).toEqual({ ok: true });
  expect((await invoke(t, fns.runCommand, args)).result).toEqual({ ok: true });
  expect(goldOf(await rows(t, "jgPlayerProfiles"), "alice")).toBe(5);

  expect(
    await inCtx(t, new Set(), (ctx) => fns.helpers.runCommand(ctx, { ...args, externalId: "mallory" })),
  ).toEqual((await invoke(t, fns.runCommand, { ...args, externalId: "mallory" })).result);
});

test("createGameServerFunctions refuses a slotsPerServer no single row can hold", () => {
  expect(() => createGameServerFunctions({ slotsPerServer: 10_000 })).toThrow(
    /JG_MAX_MEMBERS_PER_SERVER/,
  );
  expect(() => createGameServerFunctions({ slotsPerServer: JG_MAX_MEMBERS_PER_SERVER })).not.toThrow();
});

test("singleton matchmaking refuses a join past capacity instead of sharding the world", async () => {
  const fns = createGameServerFunctions({
    runtimes: [grantRuntime()],
    auth: "anonymous",
    matchmaking: "singleton",
    slotsPerServer: 1,
  });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:world",
      gameId: "grant-demo",
      save: PLAYER_SAVE,
      slotsPerServer: 1,
      memberUserIds: ["alice"],
    }),
  );

  expect((await invoke(t, fns.joinServer, { gameId: "grant-demo", externalId: "bob" })).result).toEqual({
    ok: false,
    reason: "full",
  });
  expect(await rows(t, "jgGameServers")).toHaveLength(1);
});

test("joinServer reconciles a stored capacity that no longer matches the host option", async () => {
  const fns = createGameServerFunctions({
    runtimes: [grantRuntime()],
    auth: "anonymous",
    matchmaking: "singleton",
    slotsPerServer: 8,
  });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:stale",
      gameId: "grant-demo",
      save: PLAYER_SAVE,
      slotsPerServer: 2,
      memberUserIds: ["alice", "carol"],
    }),
  );

  await invoke(t, fns.joinServer, { gameId: "grant-demo", externalId: "bob" });

  const server = (await rows(t, "jgGameServers"))[0];
  expect(server?.slotsPerServer).toBe(8);
  expect(server?.memberUserIds).toEqual(["alice", "carol", "bob"]);
});

test("a persist that would change nothing writes nothing", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:quiet",
      gameId: "occ-demo",
      save: PLAYER_SAVE,
      revision: 4,
      sessionPlayers: { alice: player("alice", 3) },
    }),
  );
  await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "alice", gameId: "occ-demo", playerState: player("alice", 3) }),
  );

  const before = { ...(await rows(t, "jgGameServers"))[0] };
  const persisted = await inCtx(t, new Set(), async (ctx) => {
    const loaded = await fns.helpers.loadSnapshot(ctx, "srv:quiet");
    if (!loaded) throw new Error("server missing");
    return fns.helpers.persistSnapshot(ctx, loaded.server, loaded.snapshot);
  });
  expect(persisted).toBe(false);
  expect((await rows(t, "jgGameServers"))[0]).toEqual(before);
});

test("loadSnapshot hydrates only the members and chunks it was scoped to", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:scoped",
      gameId: "occ-demo",
      save: PLAYER_SAVE,
      memberUserIds: ["alice", "bob"],
    }),
  );
  const [bob] = await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "bob", gameId: "occ-demo", playerState: player("bob", 1) }),
  );
  const [far] = await seed(t, "jgWorldChunks", {
    _id: "chunk:far",
    _creationTime: 0,
    serverId: "srv:scoped",
    chunkKey: "9,9",
    snapshot: { chunkKey: "9,9", objects: [], entities: [] },
    updatedAt: 0,
  });
  await seed(t, "jgWorldChunks", {
    _id: "chunk:near",
    _creationTime: 0,
    serverId: "srv:scoped",
    chunkKey: "0,0",
    snapshot: { chunkKey: "0,0", objects: [], entities: [] },
    updatedAt: 0,
  });

  const reads = new Set<string>();
  const loaded = await inCtx(t, reads, (ctx) =>
    fns.helpers.loadSnapshot(ctx, "srv:scoped", { players: ["alice"], chunkKeys: ["0,0"] }),
  );
  if (!loaded) throw new Error("server missing");

  expect(Object.keys(loaded.snapshot.players)).toEqual(["alice"]);
  expect(Object.keys(loaded.snapshot.chunks)).toEqual(["0,0"]);
  expect(reads.has(bob!._id)).toBe(false);
  expect(reads.has(far!._id)).toBe(false);
});

test("persisting a scoped snapshot leaves unhydrated members' session state intact", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:partial",
      gameId: "occ-demo",
      save: PLAYER_SAVE,
      memberUserIds: ["alice", "bob"],
      sessionPlayers: { alice: player("alice", 1), bob: player("bob", 9) },
    }),
  );
  for (const [userId, gold] of [["alice", 1], ["bob", 9]] as const) {
    await seed(
      t,
      "jgPlayerProfiles",
      profileDoc({ userId, gameId: "occ-demo", playerState: player(userId, gold) }),
    );
  }

  await inCtx(t, new Set(), async (ctx) => {
    const loaded = await fns.helpers.loadSnapshot(ctx, "srv:partial", { players: ["alice"] });
    if (!loaded) throw new Error("server missing");

    const applied = fns.helpers.applyCommand({
      gameId: "occ-demo",
      loadedRevision: loaded.server.revision,
      currentRevision: loaded.server.revision,
      snapshot: loaded.snapshot,
      actorUserId: "alice",
      command: "gold.grant",
      input: { userId: "alice", amount: 4 },
    });
    if (!applied.ok) throw new Error(applied.reason);
    await fns.helpers.persistSnapshot(ctx, loaded.server, applied.snapshot);
  });

  const profiles = await rows(t, "jgPlayerProfiles");
  expect(goldOf(profiles, "alice")).toBe(5);
  expect(goldOf(profiles, "bob")).toBe(9);
  const session = (await rows(t, "jgGameServers"))[0]?.sessionPlayers as Record<
    string,
    { economy: Record<string, number> }
  >;
  expect(session.bob?.economy.gold).toBe(9);
});

test("a deleted profile stays deleted instead of resurrecting from the server row", async () => {
  const fns = createGameServerFunctions({ runtimes: [grantRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:wiped",
      gameId: "grant-demo",
      save: PLAYER_SAVE,
      dirtyAt: 1,
      sessionPlayers: { alice: player("alice", 999) },
    }),
  );

  await invoke(t, fns.flushSave, { serverId: "srv:wiped", externalId: "alice" });

  expect(goldOf(await rows(t, "jgPlayerProfiles"), "alice")).toBeUndefined();
});

test("getServerMeta reports lobby state without shipping the world", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:meta",
      memberUserIds: ["alice", "bob"],
      serverState: { entities: [], objects: [{ instanceId: "rack" }], session: {} },
    }),
  );

  const meta = (
    await invoke(t, fns.getServerMeta, { serverId: "srv:meta", externalId: "alice" })
  ).result as Record<string, unknown>;

  expect(meta.memberCount).toBe(2);
  expect(meta.serverState).toBeUndefined();
  expect(meta.memberUserIds).toBeUndefined();
});

test("getChunks returns the requested keys and never more than the query cap", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(t, "jgGameServers", serverDoc({ _id: "srv:chunks" }));
  for (const chunkKey of ["0,0", "1,0", "2,0"]) {
    await seed(t, "jgWorldChunks", {
      _id: `chunk:${chunkKey}`,
      _creationTime: 0,
      serverId: "srv:chunks",
      chunkKey,
      snapshot: { chunkKey, objects: [], entities: [] },
      updatedAt: 0,
    });
  }

  const chunks = (
    await invoke(t, fns.getChunks, {
      serverId: "srv:chunks",
      chunkKeys: ["0,0", "2,0", "missing"],
      externalId: "alice",
    })
  ).result as { chunkKey: string }[];

  expect(chunks.map((chunk) => chunk.chunkKey)).toEqual(["0,0", "2,0"]);

  const capped = (
    await invoke(t, fns.getChunks, {
      serverId: "srv:chunks",
      chunkKeys: Array.from({ length: MAX_CHUNKS_PER_QUERY + 10 }, (_v, i) => `${i},0`),
      externalId: "alice",
    })
  ).result as { chunkKey: string }[];
  expect(capped.length).toBeLessThanOrEqual(MAX_CHUNKS_PER_QUERY);
});

test("a non-member gets nothing from getServerMeta or getChunks", async () => {
  const fns = createGameServerFunctions({ runtimes: [makeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seed(t, "jgGameServers", serverDoc({ _id: "srv:closed-door" }));

  const args = { serverId: "srv:closed-door", externalId: "mallory" };
  expect((await invoke(t, fns.getServerMeta, args)).result).toBeNull();
  expect((await invoke(t, fns.getChunks, { ...args, chunkKeys: ["0,0"] })).result).toEqual([]);
});

const CHUNK_SAVE = { auto: "5s", scope: "player+chunks" } as const;

function chunkRow(chunkKey: string, label: string) {
  return { chunkKey, objects: [{ id: label }], entities: [] };
}

function markChunkDirty(snapshot: GameRuntimeSnapshot, chunkKey: string): GameRuntimeSnapshot {
  return {
    ...snapshot,
    dirty: { ...snapshot.dirty, server: true, chunks: [...snapshot.dirty.chunks, chunkKey] },
  };
}

function placeChunk(snapshot: GameRuntimeSnapshot, chunkKey: string, label: string) {
  return markChunkDirty(
    { ...snapshot, chunks: { ...snapshot.chunks, [chunkKey]: chunkRow(chunkKey, label) } },
    chunkKey,
  );
}

/** A spatial runtime whose commands declare the one chunk they touch. */
function placeRuntime() {
  return createGameRuntime({
    gameId: "place-demo",
    save: CHUNK_SAVE,
    commands: {
      "world.place": {
        scope: (input: unknown) => ({ players: [], chunkKeys: [(input as { chunkKey: string }).chunkKey] }),
        validate: () => null,
        apply: (snapshot: GameRuntimeSnapshot, input: unknown) =>
          placeChunk(snapshot, (input as { chunkKey: string }).chunkKey, "rack"),
      },
      "world.stray": {
        scope: () => ({ players: [], chunkKeys: [] }),
        validate: () => null,
        apply: (snapshot: GameRuntimeSnapshot) => placeChunk(snapshot, "9,9", "stray"),
      },
    },
  });
}

async function seedPlaceServer(t: TestBackend<JGDataModel>) {
  await seed(
    t,
    "jgGameServers",
    serverDoc({
      _id: "srv:place",
      gameId: "place-demo",
      save: CHUNK_SAVE,
      memberUserIds: ["alice", "bob"],
    }),
  );
  const [bob] = await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "bob", gameId: "place-demo", playerState: player("bob", 7) }),
  );
  const [far] = await seed(t, "jgWorldChunks", {
    _id: "chunk:place:far",
    _creationTime: 0,
    serverId: "srv:place",
    chunkKey: "9,9",
    snapshot: chunkRow("9,9", "kept"),
    updatedAt: 0,
  });
  return { bob: bob!, far: far! };
}

test("runCommand hydrates only what the command declares it touches", async () => {
  const fns = createGameServerFunctions({ runtimes: [placeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  const { bob, far } = await seedPlaceServer(t);

  const args = {
    serverId: "srv:place",
    command: "world.place",
    input: { chunkKey: "0,0" },
    externalId: "alice",
  };

  const { result, reads } = await invoke(t, fns.runCommand, args);
  expect(result).toEqual({ ok: true });
  expect(reads.has(bob._id)).toBe(false);
  expect(reads.has(far._id)).toBe(false);

  const chunks = await rows(t, "jgWorldChunks");
  expect(chunks.map((doc) => doc.chunkKey).sort()).toEqual(["0,0", "9,9"]);
  expect(chunks.find((doc) => doc.chunkKey === "9,9")?.snapshot).toEqual(chunkRow("9,9", "kept"));
});

test("runCommand takes an explicit scope, overriding what the command declares", async () => {
  const fns = createGameServerFunctions({ runtimes: [placeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  const { far } = await seedPlaceServer(t);

  const { result, reads } = await invoke(t, fns.runCommand, {
    serverId: "srv:place",
    command: "world.place",
    input: { chunkKey: "9,9" },
    externalId: "alice",
    scope: { players: ["alice"], chunkKeys: ["9,9"] },
  });
  expect(result).toEqual({ ok: true });
  expect(reads.has(far._id)).toBe(true);
});

test("runCommand refuses a write outside the scope it hydrated under", async () => {
  const fns = createGameServerFunctions({ runtimes: [placeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seedPlaceServer(t);

  const outcome = (
    await invoke(t, fns.runCommand, {
      serverId: "srv:place",
      command: "world.stray",
      input: {},
      externalId: "alice",
    })
  ).result as { ok: boolean; reason?: string };

  expect(outcome.ok).toBe(false);
  expect(outcome.reason).toContain("outside its declared scope");
  expect((await rows(t, "jgWorldChunks")).find((doc) => doc.chunkKey === "9,9")?.snapshot).toEqual(
    chunkRow("9,9", "kept"),
  );
});

test("a command declaring no scope hydrates only the actor and no chunks", async () => {
  const fns = createGameServerFunctions({
    runtimes: [
      createGameRuntime({
        gameId: "place-demo",
        save: CHUNK_SAVE,
        commands: {
          "world.noop": { validate: () => null, apply: (snapshot: GameRuntimeSnapshot) => snapshot },
        },
      }),
    ],
    auth: "anonymous",
  });
  const t = backendFor(fns);
  const { bob, far } = await seedPlaceServer(t);
  await seed(
    t,
    "jgPlayerProfiles",
    profileDoc({ userId: "alice", gameId: "place-demo", playerState: player("alice", 1) }),
  );

  const { result, reads } = await invoke(t, fns.runCommand, {
    serverId: "srv:place",
    command: "world.noop",
    input: {},
    externalId: "alice",
  });
  expect(result).toEqual({ ok: true });
  expect(reads.has(bob._id)).toBe(false);
  expect(reads.has(far._id)).toBe(false);
});

test("joinServer without onNewPlayer hydrates only the joining member", async () => {
  const fns = createGameServerFunctions({ runtimes: [placeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  const { bob, far } = await seedPlaceServer(t);

  const { reads } = await invoke(t, fns.joinServer, {
    gameId: "place-demo",
    serverId: "srv:place",
    externalId: "carol",
  });

  expect(reads.has(bob._id)).toBe(false);
  expect(reads.has(far._id)).toBe(false);
});

test("joinServer hydrates what an onNewPlayer hook declares through joinScope", async () => {
  const runtime = createGameRuntime({
    gameId: "place-demo",
    save: CHUNK_SAVE,
    commands: {},
    loop: {
      joinScope: (userId) => ({ players: [userId], chunkKeys: ["9,9"] }),
      onNewPlayer: (ctx) => ctx.setSnapshot(ctx.snapshot),
    },
  });
  const fns = createGameServerFunctions({ runtimes: [runtime], auth: "anonymous" });
  const t = backendFor(fns);
  const { bob, far } = await seedPlaceServer(t);

  const { reads } = await invoke(t, fns.joinServer, {
    gameId: "place-demo",
    serverId: "srv:place",
    externalId: "carol",
  });

  expect(reads.has(far._id)).toBe(true);
  expect(reads.has(bob._id)).toBe(false);
});

test("leaveServer hydrates only the leaving member", async () => {
  const fns = createGameServerFunctions({ runtimes: [placeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  const { bob, far } = await seedPlaceServer(t);

  const { reads } = await invoke(t, fns.leaveServer, { serverId: "srv:place", externalId: "alice" });

  expect(reads.has(bob._id)).toBe(false);
  expect(reads.has(far._id)).toBe(false);
});

test("beforePersist cannot bypass hydrated command scope", async () => {
  const fns = createGameServerFunctions({ runtimes: [placeRuntime()], auth: "anonymous" });
  const t = backendFor(fns);
  await seedPlaceServer(t);

  await expect(
    inCtx(t, new Set(), (ctx) =>
      fns.helpers.runCommand(ctx, {
        serverId: "srv:place",
        externalId: "alice",
        command: "world.place",
        input: { chunkKey: "0,0" },
        beforePersist: async (_ctx, loaded) => {
          loaded.snapshot.chunks["9,9"] = chunkRow("9,9", "overwritten");
          loaded.snapshot.dirty.chunks.push("9,9");
        },
      }),
    ),
  ).rejects.toThrow("outside its declared scope");
  expect((await rows(t, "jgWorldChunks")).find((doc) => doc.chunkKey === "9,9")?.snapshot).toEqual(
    chunkRow("9,9", "kept"),
  );
});
