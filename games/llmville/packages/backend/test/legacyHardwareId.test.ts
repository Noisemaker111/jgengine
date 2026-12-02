import { expect, test } from "bun:test";
import { convexTest } from "convex-test";

import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map((path) => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);

test("shop and rack mutations accept a retired appliance id", async () => {
  const t = convexTest(schema, modules);
  const player = "legacy-id-player";
  const as = t.withIdentity({ subject: player, name: "Ada" });
  await as.mutation(api.user.createOrUpdate, { displayName: "Ada" });
  const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: "Ada" });
  if (!gameId) throw new Error("Expected a lab");

  const bought = await as.mutation(api.store.buy, { gameId, itemId: "appliance_dgx_spark" });
  expect(bought).toMatchObject({ ok: false, reason: "Not researched" });
  expect(await as.mutation(api.store.sell, { gameId, itemId: "appliance_dgx_spark" })).toMatchObject({ sold: false, reason: "Out of stock" });

  await as.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: player });
  await as.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId });
  expect(await as.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.build.place, { gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  const rackId = (await as.query(api.world.scene, { gameId }))?.racks[0]?.id;
  if (!rackId) throw new Error("Expected a placed rack");
  expect(await as.mutation(api.rack.moveHardware, {
    gameId,
    rackId,
    from: { kind: "stock", hardwareId: "appliance_dgx_spark" },
    to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: false, reason: "Hardware not in storage" });
});
