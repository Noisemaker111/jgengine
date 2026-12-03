import { expect, test } from "bun:test";
import { claimTerritory } from "@jgengine/core/world/territory";
import { createEmptyPlayerRow } from "@jgengine/core/runtime/snapshot";

import type { JGMutationCtx } from "./server";
import { loadTerritoryState, persistTerritoryState } from "./territory";
import { engineTestBackend, profileDoc, recordingDb, rows, seed, serverDoc } from "./testing";

function fixture() {
  const t = engineTestBackend({});
  const reads = new Set<string>();
  const run = <T>(work: (ctx: JGMutationCtx) => Promise<T>): Promise<T> =>
    t.run((ctx) => work({ ...ctx, db: recordingDb(ctx.db, reads), auth: { getUserIdentity: async () => null } } as never));
  return { t, reads, run };
}

test("territory persistence reads only requested chunks and writes no shared-server row", async () => {
  const { t, reads, run } = fixture();
  await seed(t, "jgGameServers", serverDoc({ _id: "world" }));
  await seed(t, "jgPlayerProfiles", profileDoc({ userId: "alice", gameId: "demo", playerState: { ...createEmptyPlayerRow("alice"), economy: { cash: 100 } } }));
  await seed(t, "jgWorldChunks", { _id: "far", _creationTime: 0, serverId: "world", chunkKey: "90,90", snapshot: { chunkKey: "90,90", objects: [], entities: [] }, updatedAt: 0 });
  const snapshot = await run((ctx) => loadTerritoryState(ctx, { serverId: "world", gameId: "demo", userId: "alice", chunkKeys: ["0,0"] }));
  const result = claimTerritory(snapshot, "alice", [{ x: 1, z: 2 }], { currency: "cash", price: () => 25, nowMs: 100 });
  if (!result.ok) throw new Error(result.reason);
  await run((ctx) => persistTerritoryState(ctx, result.snapshot, 100));
  expect(reads.has("far")).toBe(false);
  expect(reads.has("world")).toBe(false);
  const restored = await run((ctx) => loadTerritoryState(ctx, { serverId: "world", gameId: "demo", userId: "alice", chunkKeys: ["0,0"] }));
  expect(restored.players.alice!.economy.cash).toBe(75);
  expect(restored.players.alice!.territoryOwnedCount).toBe(1);
  expect(restored.players.alice!.ownedTerritoryChunkKeys).toEqual(["0,0"]);
  expect(restored.chunks["0,0"]!.territoryReceipts).toEqual({ "1,2": { claimedAt: 100, costPaid: 25 } });
  expect((await rows(t, "jgGameServers"))[0]!.revision).toBe(0);
});
test("territory hydration rejects excessive chunk reads before touching storage", async () => {
  const { reads, run } = fixture();
  await expect(run((ctx) => loadTerritoryState(ctx, { serverId: "world", gameId: "demo", userId: "alice", chunkKeys: Array.from({ length: 65 }, (_, i) => `${i},0`) }))).rejects.toThrow();
  expect(reads.size).toBe(0);
});
