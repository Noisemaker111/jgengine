import { expect, setSystemTime, test } from "bun:test";

import { anyApi } from "../server";
import { createPresenceFunctions } from "./server";
import { engineTestBackend, rows, seed, serverDoc } from "./testing";

const POSE = { x: 1, y: 0, z: 2, rotationY: 0.5, rotationPitch: 0 };

async function fixture(options: Parameters<typeof createPresenceFunctions>[0] = { auth: "anonymous" }) {
  const t = engineTestBackend({ presence: createPresenceFunctions(options) });
  await seed(t, "jgGameServers", serverDoc({ _id: "srv:presence", memberUserIds: ["alice", "bob"] }));
  return t;
}

const poseRows = (t: Awaited<ReturnType<typeof fixture>>) => rows(t, "jgPoses");

test("sync returns the pose the server holds after clamping", async () => {
  const t = await fixture();

  const first = (await t.mutation(anyApi.presence.sync, {
    serverId: "srv:presence",
    pose: POSE,
    externalId: "alice",
  })) as { pose: typeof POSE; displaced: boolean } | null;

  expect(first?.displaced).toBe(false);
  // Spawned at the origin, so a 12 u/s cap over the 0.5s max elapsed window holds it short of (1, 2).
  expect(first?.pose.rotationY).toBe(0.5);
  expect(Math.hypot(first?.pose.x ?? 0, first?.pose.z ?? 0)).toBeLessThanOrEqual(6.001);
  expect(await poseRows(t)).toHaveLength(1);
});

test("sync without a pose is a keep-alive that holds the stored position", async () => {
  const t = await fixture();

  const placed = (await t.mutation(anyApi.presence.sync, {
    serverId: "srv:presence",
    pose: POSE,
    externalId: "alice",
  })) as { pose: typeof POSE };

  const kept = (await t.mutation(anyApi.presence.sync, {
    serverId: "srv:presence",
    externalId: "alice",
  })) as { pose: typeof POSE };

  expect(kept.pose).toEqual(placed.pose);
  expect(await poseRows(t)).toHaveLength(1);
});

test("resolveSpawn decides where a session with no row starts", async () => {
  const t = await fixture({
    auth: "anonymous",
    resolveSpawn: async (_ctx, args) => (args.userId === "alice" ? { x: 40, y: 0, z: 40 } : null),
  });
  await t.mutation(anyApi.presence.sync, { serverId: "srv:presence", externalId: "alice" });

  const row = (await poseRows(t))[0];
  expect([row?.x, row?.z]).toEqual([40, 40]);
});

test("poseRules may differ per actor kind", async () => {
  const t = await fixture({
    auth: "anonymous",
    poseRules: (kind) => ({
      maxSpeed: kind === "agent" ? 1_000 : 12,
      maxVerticalOffset: 3,
      minElapsedSec: 0.05,
      maxElapsedSec: 0.5,
      keepAliveRefreshMs: 10_000,
    }),
  });
  await t.mutation(anyApi.presence.sync, {
    serverId: "srv:presence",
    pose: { ...POSE, x: 200, z: 0 },
    kind: "agent",
    label: "Courier",
    externalId: "alice",
  });

  const row = (await poseRows(t))[0];
  expect(row?.x).toBe(200);
  expect([row?.kind, row?.label]).toEqual(["agent", "Courier"]);
});

test("a second session revokes the first, which learns it was displaced", async () => {
  const t = await fixture();
  const args = { serverId: "srv:presence", pose: POSE, externalId: "alice" };

  await t.mutation(anyApi.presence.sync, { ...args, sessionId: "tab-1" });
  await t.mutation(anyApi.presence.sync, { ...args, sessionId: "tab-2" });

  expect(await poseRows(t)).toHaveLength(2);
  expect((await poseRows(t)).find((row) => row.sessionId === "tab-1")?.revokedAt).toBeNumber();

  const listed = (await t.query(anyApi.presence.list, {
    serverId: "srv:presence",
    externalId: "alice",
  })) as { sessionId?: string }[];
  expect(listed.map((row) => row.sessionId)).toEqual(["tab-2"]);

  const back = (await t.mutation(anyApi.presence.sync, { ...args, sessionId: "tab-1" })) as {
    displaced: boolean;
  };
  expect(back.displaced).toBe(true);
  expect((await poseRows(t)).find((row) => row.sessionId === "tab-2")?.revokedAt).toBeUndefined();
});

test("leave revokes rather than deletes, so the row stays for the reaper", async () => {
  const t = await fixture();

  await t.mutation(anyApi.presence.sync, { serverId: "srv:presence", pose: POSE, externalId: "alice" });
  await t.mutation(anyApi.presence.leave, { serverId: "srv:presence", externalId: "alice" });

  expect(await poseRows(t)).toHaveLength(1);
  expect((await poseRows(t))[0]?.revokedAt).toBeNumber();
  expect(
    await t.query(anyApi.presence.list, { serverId: "srv:presence", externalId: "alice" }),
  ).toEqual([]);
});

test("reapIdlePresence deletes rows nobody has written since the cutoff", async () => {
  const t = await fixture({ auth: "anonymous", idleCutoffMs: 60_000 });
  const now = Date.now();
  await seed(t, "jgPoses", {
    _id: "pose:stale",
    _creationTime: 0,
    serverId: "srv:presence",
    userId: "bob",
    ...POSE,
    updatedAt: now - 600_000,
  });

  await t.mutation(anyApi.presence.sync, { serverId: "srv:presence", pose: POSE, externalId: "alice" });

  expect(await t.mutation(anyApi.presence.reapIdlePresence, {})).toEqual({ reaped: 1 });
  expect((await poseRows(t)).map((row) => row.userId)).toEqual(["alice"]);
});

test("checkpoint persists host state on the first sync, waits out its interval, and always runs on leave", async () => {
  const written: { homeGameId?: string; x: number }[] = [];
  const t = await fixture({
    auth: "anonymous",
    checkpoint: { intervalMs: 60_000, write: async (_ctx, row) => { written.push({ ...(row.homeGameId === undefined ? {} : { homeGameId: row.homeGameId }), x: row.position.x }); } },
  });
  await seed(t, "jgPoses", { _id: "pose:home", _creationTime: 0, serverId: "srv:presence", userId: "alice", homeGameId: "lab-1", ...POSE, updatedAt: 0 });

  await t.mutation(anyApi.presence.sync, { serverId: "srv:presence", pose: POSE, externalId: "alice" });
  expect(written).toEqual([{ homeGameId: "lab-1", x: POSE.x }]);

  setSystemTime(new Date(Date.now() + 1_000));
  await t.mutation(anyApi.presence.sync, { serverId: "srv:presence", pose: { ...POSE, x: 1.5 }, externalId: "alice" });
  setSystemTime();
  expect(written).toHaveLength(1);

  await t.mutation(anyApi.presence.leave, { serverId: "srv:presence", externalId: "alice" });
  expect(written).toEqual([{ homeGameId: "lab-1", x: POSE.x }, { homeGameId: "lab-1", x: 1.5 }]);
});
