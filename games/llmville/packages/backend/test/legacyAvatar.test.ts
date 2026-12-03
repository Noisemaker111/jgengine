import { expect, test } from "bun:test";
import { createLlmvilleTest } from "./backend";

import { api } from "../src/api";

test("a player saved with a retired character id still loads and plays", async () => {
  const t = createLlmvilleTest();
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
