import { expect, test } from "bun:test";

import { createWorldPresenceStore } from "./worldPresence";
import type { JGMutationCtx } from "./server";
import { engineTestBackend, recordingDb, rows } from "./testing";

function fixture() {
  const t = engineTestBackend({});
  const reads = new Set<string>();
  const run = <T>(work: (ctx: JGMutationCtx) => Promise<T>): Promise<T> =>
    t.run((ctx) => work({ ...ctx, db: recordingDb(ctx.db, reads), auth: { getUserIdentity: async () => null } } as never));
  const store = createWorldPresenceStore({ snapshotIntervalMs: 1000, idleTimeoutMs: 5000, revokedTtlMs: 10000 });
  return { t, reads, run, store, rows: (table: "jgPoses") => rows(t, table) };
}

test("world presence uses chunk indexes and preserves actor, home and owner identity", async () => {
  const { run, store, reads } = fixture();
  const near = await run((ctx) => store.ensure(ctx, { serverId: "world", actorExternalId: "a", homeGameId: "home-a", kind: "human", presenceId: "human:a", position: { x: 0, y: 0, z: 0 } }, 1000));
  const far = await run((ctx) => store.ensure(ctx, { serverId: "world", actorExternalId: "bot:b", ownerActorId: "b", homeGameId: "home-b", kind: "bot", position: { x: 6400, y: 0, z: 0 } }, 1000));
  reads.clear();
  expect((await run((ctx) => store.nearby(ctx, "world", "0,0"))).map(row => row.actorExternalId)).toEqual(["a"]);
  expect(reads.has(far._id)).toBe(false);
  expect((await run((ctx) => store.active(ctx, "bot:b")))?.ownerActorId).toBe("b");
  expect((await run((ctx) => store.active(ctx, "a")))?.homeGameId).toBe("home-a");
  expect(near.presenceId).toBe("human:a");
  expect(await run((ctx) => store.nearby(ctx, "world", "invalid"))).toEqual([]);
});

test("pose sync clamps speed and rejects burst writes while preserving checkpoint cadence", async () => {
  const { run, store, rows } = fixture();
  const row = await run((ctx) => store.ensure(ctx, { serverId: "world", actorExternalId: "a", homeGameId: "home-a", kind: "human", position: { x: 0, y: 0, z: 0 } }, 1000));
  let snapshots = 0;
  const onSnapshot = async () => { snapshots++; };
  const moved = await run((ctx) => store.sync(ctx, row, { position: { x: 100, z: 0, y: 100 } }, { nowMs: 1500, onSnapshot }));
  expect(moved.position).toEqual({ x: 6, y: 3, z: 0 });
  const burst = await run((ctx) => store.sync(ctx, moved, { position: { x: 12, z: 0 } }, { nowMs: 1550, onSnapshot }));
  expect(burst.position).toEqual(moved.position);
  expect((await rows("jgPoses"))[0]!.updatedAt).toBe(1500);
  expect(snapshots).toBe(1);
  await run((ctx) => store.sync(ctx, burst, undefined, { nowMs: 2600, onSnapshot }));
  expect(snapshots).toBe(2);
  await expect(run((ctx) => store.sync(ctx, row, { position: { x: Infinity, z: 0 } }))).rejects.toThrow("finite");
});

test("ensuring reuses the actor row and revocation checkpoints before bounded physical cleanup", async () => {
  const { run, store, rows } = fixture();
  const args = { serverId: "world", actorExternalId: "a", homeGameId: "home", kind: "human", position: { x: 1, y: 0, z: 1 } };
  const first = await run((ctx) => store.ensure(ctx, args, 1000));
  const again = await run((ctx) => store.ensure(ctx, args, 2000));
  expect(again._id).toBe(first._id);
  expect(await rows("jgPoses")).toHaveLength(1);
  let saved = "";
  await run((ctx) => store.revoke(ctx, again, async row => { saved = row.homeGameId; }, 3000));
  expect(saved).toBe("home");
  expect(await run((ctx) => store.active(ctx, "a"))).toBeNull();
  expect(await run((ctx) => store.nearby(ctx, "world", "0,0"))).toEqual([]);
  expect((await run((ctx) => store.reap(ctx, { nowMs: 10000 }))).deleted).toBe(0);
  expect((await run((ctx) => store.reap(ctx, { nowMs: 13000 }))).deleted).toBe(1);
  expect(await rows("jgPoses")).toHaveLength(0);
});

test("idle reaping is bounded and is not starved by recently revoked rows", async () => {
  const { run, store, rows } = fixture();
  for (let i = 0; i < 3; i++) await run((ctx) => store.ensure(ctx, { serverId: "world", actorExternalId: `${i}`, homeGameId: "home", kind: "human", position: { x: 0, y: 0, z: 0 } }, 1000));
  const revoked = await run((ctx) => store.active(ctx, "0"));
  await run((ctx) => store.revoke(ctx, revoked!, undefined, 2000));
  const result = await run((ctx) => store.reap(ctx, { nowMs: 10000, batchSize: 1 }));
  expect(result).toEqual({ reaped: 1, deleted: 1 });
  expect(await rows("jgPoses")).toHaveLength(2);
});
