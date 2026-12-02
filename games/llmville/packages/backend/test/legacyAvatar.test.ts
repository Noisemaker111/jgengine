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

test("a player saved with a retired character id still loads and plays", async () => {
  const t = convexTest(schema, modules);
  const player = "legacy-avatar-player";
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      externalId: player,
      displayName: "Ada",
      username: "legacyada",
      avatarId: "retired_character_id",
      ownedUpgrades: {},
      createdAt: now,
      updatedAt: now,
    });
  });
  const as = t.withIdentity({ subject: player, name: "Ada" });

  expect(await as.query(api.user.getPublicProfileByUsername, { username: "legacyada" })).toMatchObject({
    username: "legacyada",
    displayName: "Ada",
  });

  for (const profile of [
    await as.query(api.user.getCurrentUser, {}),
    await as.query(api.user.getByUsername, { username: "legacyada" }),
  ]) {
    expect(profile).toMatchObject({ displayName: "Ada" });
    expect(profile).not.toHaveProperty("avatarId");
  }
  const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: "Ada", avatarId: "retired_character_id" });
  expect(gameId).not.toBeNull();
  expect(await as.query(api.world.state, { gameId: gameId! })).toMatchObject({ access: { isOwner: true } });
});
