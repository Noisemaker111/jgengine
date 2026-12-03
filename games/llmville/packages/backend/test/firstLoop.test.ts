import { afterAll, expect, setSystemTime, spyOn, test } from "bun:test";
import { convexTest } from "convex-test";

import { SERVER_ONLY_COMMAND_REASON } from "@jgengine/core/commands/commandRunner";
import { createEmptyChunkRow } from "@jgengine/core/runtime/worldChunks";
import { sanitizeGameTimeScale, SECONDS_PER_GAME_DAY } from "@jgengine/core/time/gameClock";
import { START_TRAINING_COMMAND, startTrainingCommand } from "@llmville/game/game/runtime/trainingCommands";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { MIN_SCRAPED_DATA_TOKENS, REQUIRED_TUTORIAL_GPU_COUNT, TUTORIAL_SCRAPE_MODEL_ID, TUTORIAL_TRAIN_BASE_MODEL_ID } from "@llmville/game/tutorial/tutorialProgress";

import { api, internal } from "../convex/_generated/api";
import { patchPlayerState, playerProfileRow } from "../convex/playerProfile";
import schema from "../convex/schema";
import { readTrainingStateForOwner } from "../convex/training";

// The deployment settings a local Convex dev deployment carries (the game README's Develop section).
process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

// Every backend module as convex-test loads them: the real functions, on an in-memory database.
const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map((path) => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);

afterAll(() => setSystemTime());

/**
 * A new player's first loop, end to end on the backend's own functions: the calls the tablet's buttons
 * make, in the tutorial's order, with the server tick and presence sync a running client keeps going.
 * It ends with a served model earning money, the tutorial's last step.
 */
test("a new player plays from zero to a served model that earns", async () => {
  let now = Date.UTC(2026, 10, 19, 12);
  setSystemTime(new Date(now));
  const t = convexTest(schema, modules);
  const player = "first-loop-player";
  const as = t.withIdentity({ subject: player, name: "Ada" });

  // The world advances on the cron heartbeat; each system it schedules then schedules its player batches.
  const play = async (seconds: number) => {
    for (let second = 0; second < seconds; second += 1) {
      now += 1000;
      setSystemTime(new Date(now));
      // A client syncs its pose every few seconds; that is what keeps a player online for the tick.
      if (second % 4 === 0) await as.mutation(api.presence.sync, { serverId, externalId: player });
      await t.mutation(internal.tick.runServerTick, {});
      for (let round = 0; round < 3; round += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await t.finishInProgressScheduledFunctions();
      }
    }
  };

  await as.mutation(api.user.createOrUpdate, { displayName: "Ada" });
  const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: "Ada" });
  const { serverId } = (await as.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: player })) as { serverId: never };
  await as.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId });
  const game = async () => (await as.query(api.world.state, { gameId }))!.game;
  const scene = async () => (await as.query(api.world.scene, { gameId }))!;

  // Place your rack: bought from the store, placed on a free cell.
  expect(await as.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.build.place, { gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  const rackId = (await scene()).racks[0]!.id;

  // Buy and install the GPUs.
  expect(await as.mutation(api.store.buy, { gameId, itemId: "gpu_1", quantity: REQUIRED_TUTORIAL_GPU_COUNT })).toMatchObject({ ok: true });
  for (let slot = 0; slot < REQUIRED_TUTORIAL_GPU_COUNT; slot += 1) {
    expect(await as.mutation(api.rack.moveHardware, { gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot } })).toEqual({ moved: true });
  }

  // License a scraper, put a card on scraping (the tier needs a scraping card first) and scrape enough to train.
  expect(await as.mutation(api.store.unlock, { gameId, itemId: TUTORIAL_SCRAPE_MODEL_ID })).toMatchObject({ unlocked: true });
  expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "scraping" })).toEqual({ ok: true });
  expect(await as.mutation(api.inference.setScrapeTier, { gameId, tier: "books" })).toEqual({ ok: true });
  await play(Math.ceil(MIN_SCRAPED_DATA_TOKENS / 125) * 10 + 10);
  expect((await game()).dataTokens).toBeGreaterThanOrEqual(MIN_SCRAPED_DATA_TOKENS);

  // Fine-tune on the second card until the run finishes.
  expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 1, lane: "training" })).toEqual({ ok: true });
  const start = { gameId, baseModelId: TUTORIAL_TRAIN_BASE_MODEL_ID };
  const dataBeforeTraining = (await game()).dataTokens;
  const committed = getBaseModelDefinition(start.baseModelId)!.requiredDataTokens;
  await expect(t.mutation(api.models.train, start)).rejects.toThrow("Unauthorized");
  expect(await as.mutation(api.models.train, { ...start, baseModelId: "unknown" })).toEqual({
    started: false, reason: "Unknown base model",
  });
  expect(await as.mutation(api.models.train, { ...start, baseModelId: "alpaca_2" })).toMatchObject({
    started: false, reason: expect.stringContaining("before training"),
  });
  expect(await as.mutation(api.runtime.runCommand, {
    serverId, command: START_TRAINING_COMMAND, input: { baseModelId: start.baseModelId },
  })).toEqual({ ok: false, reason: SERVER_ONLY_COMMAND_REASON });
  expect((await scene()).activeTrainingSessions).toEqual([]);
  expect((await game()).dataTokens).toBe(dataBeforeTraining);

  expect(await as.mutation(api.models.train, start)).toEqual({ started: true });
  const training = await t.run((ctx) => readTrainingStateForOwner(ctx, player, now));
  expect(training.lastTickAtMs).toBe(now);
  expect(training.queue.jobs[0]?.spec).toMatchObject({
    startedAt: now, startedBy: player, workTokens: committed, reservedDataTokens: committed, overtrainBracket: 1,
  });
  expect((await game()).dataTokens).toBe(dataBeforeTraining - committed);
  for (let wait = 0; wait < 60 && (await scene()).activeTrainingSessions.length > 0; wait += 1) await play(10);
  const model = (await scene()).models.find((row) => row.baseModelId === TUTORIAL_TRAIN_BASE_MODEL_ID);
  expect(model).toMatchObject({ trainingDataTokens: committed });
  expect((await game()).dataTokens).not.toBe(committed);

  // Reveal it, serve it on the second card, and it earns.
  expect(await as.mutation(api.models.reveal, { modelId: model!._id })).toEqual({ revealed: true });
  expect(await as.mutation(api.serving.serve, { modelId: model!._id })).toEqual({ served: true });
  expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 1, lane: "serving", targetModelId: model!._id })).toEqual({ ok: true });
  const before = (await game()).money;
  await play(60);
  const earnedPerHour = ((await game()).money - before) * 60;
  // The design checklist: the first model earns about $200 an hour.
  expect(earnedPerHour).toBeGreaterThan(100);
  expect(earnedPerHour).toBeLessThan(400);
}, 120_000);

test("one card collects free data, then trains and reveals using only its lab's chunks", async () => {
  const start = Date.UTC(2026, 10, 19, 12);
  setSystemTime(new Date(start));
  const t = convexTest(schema, modules);
  const player = "train-only-player";
  const as = t.withIdentity({ subject: player, name: "Ada" });
  await as.mutation(api.user.createOrUpdate, { displayName: "Ada" });
  const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: "Ada" });
  const { serverId } = (await as.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: player })) as { serverId: never };
  const players = [{ serverId, userId: player, homeGameId: gameId }];
  const game = async () => (await as.query(api.world.state, { gameId }))!.game!;
  const scene = () => as.query(api.world.scene, { gameId });

  expect(await as.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.build.place, { gameId, itemId: "starter_rack", x: 63.9999, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  const rackId = (await scene()).racks[0]!.id;
  expect(rackId).toBe("obj_64_0_10.5");
  expect(await as.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.rack.moveHardware, {
    gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });
  expect((await game()).dataTokens).toBe(0);
  expect((await game()).modelCatalog).toEqual({});
  expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "scraping" })).toEqual({ ok: true });
  expect(await as.mutation(api.inference.setScrapeTier, { gameId, tier: "books" })).toEqual({ ok: true });
  const nowMs = start + 100_000;
  setSystemTime(new Date(nowMs));
  expect(await t.mutation(internal.serving.tickScrapingBatch, { players, nowMs })).toEqual({ gamesProcessed: 1, totalTokens: 500 });
  expect((await game()).dataTokens).toBe(500);
  expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "training" })).toEqual({ ok: true });

  await t.run(async (ctx) => {
    const storage = await ctx.db.query("jgWorldChunks")
      .withIndex("by_server_and_chunk", (q) => q.eq("serverId", serverId).eq("chunkKey", "0,0")).unique();
    expect(storage?.snapshot.objects).toMatchObject([{ instanceId: rackId }]);
    expect(storage?.snapshot.territory).toEqual({ "63,10": player });
    const profile = (await playerProfileRow(ctx, player))!;
    expect([...profile.playerState.ownedTerritoryChunkKeys].sort()).toEqual(["0,0", "1,0"]);
    await ctx.db.patch(storage!._id, { snapshot: { ...storage!.snapshot, territory: {}, territoryReceipts: {} } });
    await ctx.db.patch(profile._id, { playerState: { ...profile.playerState, ownedTerritoryChunkKeys: ["1,0"], territoryOwnedCount: 1 } });
    await ctx.db.insert("datacenterClaims", {
      cx: 63, cz: 10, chunkKey: "0,0", gameId, ownerExternalId: player, ownerName: "Ada", claimedAt: start, costPaid: 25,
    });
    await ctx.db.insert("jgWorldChunks", { serverId, chunkKey: "9,9", snapshot: createEmptyChunkRow("9,9") });
  });

  const validate = spyOn(startTrainingCommand, "validate");
  try {
    expect(await as.mutation(api.models.train, { gameId, baseModelId: "llamma_3" })).toEqual({ started: true });
    expect(validate).toHaveBeenCalledTimes(1);
    const [snapshot] = validate.mock.calls[0]!;
    expect(Object.keys(snapshot.players)).toEqual([player]);
    expect(Object.keys(snapshot.chunks).sort()).toEqual(["0,0", "1,0"]);
  } finally {
    validate.mockRestore();
  }

  expect((await game()).dataTokens).toBe(0);
  const completeAt = nowMs + 30_000;
  setSystemTime(new Date(completeAt));
  await t.mutation(internal.models.tickTrainingQueuesBatch, { players, nowMs: completeAt });
  const trained = await scene();
  expect(trained.activeTrainingSessions).toEqual([]);
  expect(trained.models).toMatchObject([{ baseModelId: "llamma_3", launchState: "owned", trainingDataTokens: 500 }]);
  expect(await as.mutation(api.models.reveal, { modelId: trained.models[0]!._id })).toEqual({ revealed: true });
  expect((await scene()).models).toMatchObject([{ launchState: "owned", isRevealed: true }]);
});

test("a saved distill job completes with its original work count and TFLOPs, not the lab balance", async () => {
  const startedAt = Date.UTC(2026, 10, 19, 12);
  setSystemTime(new Date(startedAt));
  const t = convexTest(schema, modules);
  const player = "saved-distill-player";
  const as = t.withIdentity({ subject: player, name: "Ada" });
  await as.mutation(api.user.createOrUpdate, { displayName: "Ada" });
  const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: "Ada" });
  const { serverId } = (await as.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: player })) as { serverId: never };

  const workTokens = 100_000;
  const data = 7_000;
  await t.run((ctx) => patchPlayerState(ctx, player, (state) => ({
    ...state,
    economy: { ...state.economy, data },
    training: {
      lastTickAtMs: startedAt,
      queue: { nextId: 2, seq: 1, jobs: [{
        id: "job-1", status: "active", duration: 5, elapsed: 3, priority: 0, seq: 0,
        reservation: { dataTokens: 0 },
        spec: {
          baseModelId: "gipitty_1_mini_extra_high_fast", startedBy: player, startedAt,
          trainingType: "post_train", progressKind: "distill_pool", overtrainBracket: 1,
          workTokens, drainTokensPerSecond: 20_000, tflopsUsed: 1_000, vendorHourlyUsd: 350, reservedDataTokens: 0,
        },
      }] },
    },
  })));

  await t.mutation(internal.models.tickTrainingQueuesBatch, {
    players: [{ serverId, userId: player, homeGameId: gameId }],
    nowMs: startedAt + 2_000,
  });
  const scene = await as.query(api.world.scene, { gameId });
  expect(scene.activeTrainingSessions).toEqual([]);
  expect(scene.models).toMatchObject([{
    baseModelId: "gipitty_1_mini_extra_high_fast", trainingDataTokens: workTokens, tflopsUsed: 1_000,
  }]);
  expect((await as.query(api.world.state, { gameId }))?.game.dataTokens).toBe(data);
});

test.each([
  { market: "standard tariff, saved deployment", day: 19, electricity: 60, legacyRate: true },
  { market: "heat wave, new deployment", day: 20, electricity: 72, legacyRate: false },
])("one starter card pays its first bill without a model cash-out: $market", async ({ day, electricity, legacyRate }) => {
  const start = Date.UTC(2026, 10, day, 12);
  setSystemTime(new Date(start));
  const t = convexTest(schema, modules);
  const player = "serve-only-player";
  const as = t.withIdentity({ subject: player, name: "Ada" });
  await as.mutation(api.user.createOrUpdate, { displayName: "Ada" });
  const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: "Ada" });
  const { serverId } = (await as.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: player })) as { serverId: never };
  const players = [{ serverId, userId: player, homeGameId: gameId }];
  const game = async () => (await as.query(api.world.state, { gameId }))!.game;
  const scene = async () => (await as.query(api.world.scene, { gameId }))!;

  const launch = { gameId, baseModelId: "llamma_3" };
  expect(await as.mutation(api.models.launch, launch)).toMatchObject({ launched: false, reason: expect.stringContaining("VRAM") });
  expect(await as.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.build.place, { gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  const rackId = (await scene()).racks[0]!.id;
  expect(await as.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.rack.moveHardware, {
    gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });

  const deployment = await as.mutation(api.models.launch, launch);
  expect(deployment).toMatchObject({ launched: true });
  if (!deployment.launched) throw new Error(deployment.reason);
  const { modelId } = deployment;
  const stored = () => t.run((ctx) => ctx.db.get(modelId));
  expect(await stored()).toMatchObject({ name: "Lanternwick Mini (licensed)", baseModelId: "llamma_3", moneyPerToken: 0.027 });
  if (legacyRate) {
    await t.run((ctx) => ctx.db.patch(modelId, { name: "Llamma 3 Mini (licensed)", moneyPerToken: 0.0048 }));
    expect(await as.mutation(api.models.launch, launch)).toEqual({ launched: true, alreadyServing: true, modelId });
  }
  expect((await scene()).models).toMatchObject([{ _id: modelId, name: "Lanternwick Mini (licensed)", moneyPerToken: 0.027 }]);
  expect(await as.mutation(api.inference.assignCard, {
    gameId, rackId, slotIndex: 0, lane: "serving", targetModelId: modelId,
  })).toEqual({ ok: true });

  const before = await game();
  const cycleSeconds = SECONDS_PER_GAME_DAY / sanitizeGameTimeScale(before.gameTimeScale);
  for (let seconds = 2; seconds <= cycleSeconds; seconds += 2) {
    const nowMs = start + seconds * 1_000;
    setSystemTime(new Date(nowMs));
    await t.mutation(internal.serving.tickServingIncomeBatch, { players, nowMs });
  }
  const earned = (await game()).money - before.money;
  expect(earned).toBeCloseTo(90, 2);
  await t.mutation(internal.bills.spawnBillsBatch, { players, nowMs: Date.now() });
  const afterBill = (await game()).money;
  const bills = await t.run((ctx) => ctx.db.query("bills").withIndex("by_game_id", (q) => q.eq("gameId", gameId)).collect());
  expect(bills).toMatchObject([
    { billType: "electricity", amount: electricity, paidAt: expect.any(Number) },
    { billType: "rent", amount: 4, paidAt: expect.any(Number) },
  ]);
  expect(afterBill).toBeCloseTo(before.money + earned - electricity - 4, 2);
  expect(afterBill - before.money).toBeGreaterThan(0);
  expect(afterBill - before.money).toBeLessThan(40);

  expect(await as.mutation(api.store.sell, { gameId, itemId: modelId })).toEqual({
    sold: false, reason: "Licensed base deployments cannot be sold",
  });
  expect((await game()).money).toBe(afterBill);
  expect((await scene()).models).toMatchObject([{ _id: modelId, isLicensedBaseServe: true, launchState: "serving" }]);
  expect((await stored())?.moneyPerToken).toBe(legacyRate ? 0.0048 : 0.027);
  expect(await as.mutation(api.models.rename, { modelId, newName: "My evening deployment" })).toMatchObject({ renamed: true });
  expect((await scene()).models).toMatchObject([{ _id: modelId, name: "My evening deployment", baseModelId: "llamma_3" }]);
  expect(await as.mutation(api.models.rename, { modelId, newName: "Llamma 3 Mini (licensed)" })).toMatchObject({ renamed: true });
  expect((await scene()).models).toMatchObject([{ _id: modelId, name: "Llamma 3 Mini (licensed)" }]);
}, 60_000);
