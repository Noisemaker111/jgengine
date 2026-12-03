import { afterEach, expect, setSystemTime, test } from "bun:test";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addCurrency, earnedPeerCashForOwner, LEASE_WALLET_CEILING_CENTS, moneyCents } from "../convex/currency";
import type { EquipmentLot } from "../convex/equipmentAuctionLots";
import { MAX_EQUIPMENT_ASSET_OBLIGATIONS, reservedEquipmentCash } from "../convex/equipmentAuctionState";
import { readStockForOwner, seedOwnerStock } from "../convex/inventory";
import { patchPlayerState, playerProfileRow, readPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const START = Date.UTC(2026, 11, 3, 6);
const QUICK_MS = 480_000;
const DAY_MS = 86_400_000;
const GPU = { kind: "gpu", gpuId: "gpu_1" } as const;
const RACK = { kind: "rack", rackId: "starter_rack" } as const;
const RIG: EquipmentLot = { kind: "rig", rackId: "starter_rack", gpuIds: ["gpu_2", "gpu_1"], coolerId: "rusty_case_fan" };

afterEach(() => setSystemTime());

function fixture() {
  setSystemTime(START);
  const t = convexTest(schema, modules);
  async function player(owner: string) {
    const as = t.withIdentity({ subject: owner, name: owner });
    const world = await as.mutation(api.world.bootstrapWorld, { displayName: owner });
    if (!world.gameId) throw new Error("Fixture failed to start lab");
    const gameId = world.gameId;
    return {
      owner, as, gameId,
      post: (requestId: string, lot: EquipmentLot = GPU, startPriceCents = 10_000, durationCode?: "quick" | "day") =>
        as.mutation(api.equipmentAuctions.postLot, { gameId, requestId, lot, startPriceCents, durationCode }),
      bid: (requestId: string, auctionId: Id<"equipmentAuctions">, amountCents: number) =>
        as.mutation(api.equipmentAuctions.bid, { gameId, requestId, auctionId, amountCents }),
      cancel: (requestId: string, auctionId: Id<"equipmentAuctions">) =>
        as.mutation(api.equipmentAuctions.cancel, { requestId, auctionId }),
      claim: (requestId: string, auctionId: Id<"equipmentAuctions">) =>
        as.mutation(api.equipmentAuctions.claim, { gameId, requestId, auctionId }),
      market: () => as.query(api.equipmentAuctions.market, {}),
    };
  }
  return {
    t, player,
    wallet: (owner: string) => t.run(async ctx => moneyCents((await readPlayerState(ctx, owner)).economy.money!)),
    earned: (owner: string) => t.query(ctx => earnedPeerCashForOwner(ctx, owner)),
    seedEarned: (owner: string, earnedPeerCashCents: number) =>
      t.run(ctx => patchPlayerState(ctx, owner, state => ({ ...state, earnedPeerCashCents }))),
    setWallet: (owner: string, cents: number) =>
      t.run(ctx => patchPlayerState(ctx, owner, state => ({ ...state, economy: { ...state.economy, money: cents / 100 } }))),
    reserve: (owner: string) => t.run(ctx => reservedEquipmentCash(ctx, owner)),
    seedStock: (owner: string, hardware: Record<string, number>, build = {}, cooling = {}) =>
      t.run(ctx => seedOwnerStock(ctx, owner, { hardware, build, cooling })),
    stock: (owner: string, kind: "hardware" | "build" | "cooling") => t.run(ctx => readStockForOwner(ctx, owner, kind)),
    finish: (auctionId: Id<"equipmentAuctions">, expectedEndsAt: number) =>
      t.mutation(internal.equipmentAuctions.finishAuction, { auctionId, expectedEndsAt }),
  };
}

function posted(result: { ok: true; auctionId: Id<"equipmentAuctions">; endsAt?: number } | { ok: false; reason: string }) {
  if (!result.ok || result.endsAt === undefined) throw new Error(result.ok ? "Missing end time" : result.reason);
  return { auctionId: result.auctionId, endsAt: result.endsAt };
}

test("coins and the real GPU move once through a four-owner race, outbids, offline settlement, and claim", async () => {
  const { player, seedStock, stock, wallet, reserve, finish, earned, seedEarned } = fixture();
  const seller = await player("seller");
  const bidders = [await player("buyer-a"), await player("buyer-b"), await player("buyer-c")];
  await seedStock(seller.owner, { gpu_1: 1 });
  const original = await seller.post("post-lot");
  const { auctionId, endsAt } = posted(original);
  expect(endsAt).toBe(START + DAY_MS);
  expect(await seller.post("post-lot", GPU, 10_000, "day")).toEqual(original);
  expect(await seller.post("post-lot", GPU, 10_000, "quick")).toEqual({ ok: false, reason: "request_conflict" });
  expect(await seller.post("post-second")).toEqual({ ok: false, reason: "insufficient_stock" });
  expect(await stock(seller.owner, "hardware")).toEqual({});
  expect(await seller.bid("self-bid", auctionId, 10_000)).toEqual({ ok: false, reason: "self_trade" });
  for (const buyer of bidders) {
    expect(await buyer.bid("same-bid", auctionId, 10_000)).toEqual({ ok: false, reason: "insufficient_earned_cash" });
    expect(await wallet(buyer.owner)).toBe(150_000);
    expect(await reserve(buyer.owner)).toBe(0);
    await seedEarned(buyer.owner, 10_200);
  }
  expect(await wallet(seller.owner)).toBe(150_000);
  expect(await reserve(seller.owner)).toBe(0);

  const race = await Promise.all(bidders.map(buyer => buyer.bid("same-bid", auctionId, 10_000)));
  expect(race.filter(entry => entry.ok)).toHaveLength(1);
  expect(race.filter(entry => !entry.ok)).toEqual(Array(2).fill({ ok: false, reason: "bid_too_low" }));
  const initialWinner = bidders[race.findIndex(entry => entry.ok)]!;
  const [second, winner] = bidders.filter(buyer => buyer !== initialWinner) as [typeof initialWinner, typeof initialWinner];
  expect(await wallet(initialWinner.owner)).toBe(140_000);
  expect(await earned(initialWinner.owner)).toBe(200);
  expect(await reserve(initialWinner.owner)).toBe(10_000);
  expect(await reserve(seller.owner)).toBe(10_000);
  expect(await initialWinner.bid("raise-own", auctionId, 10_100)).toEqual({ ok: false, reason: "already_leading" });
  expect(await seller.cancel("no-cancel", auctionId)).toEqual({ ok: false, reason: "has_bids" });

  const upgrades = await Promise.all([
    second.bid("next-bid", auctionId, 10_100), second.bid("next-bid", auctionId, 10_100),
  ]);
  expect(upgrades[0]).toEqual(upgrades[1]);
  expect(upgrades[0]).toMatchObject({ ok: true, amountCents: 10_100 });
  expect(await initialWinner.bid("same-bid", auctionId, 10_000)).toEqual(race.find(entry => entry.ok));
  expect(await initialWinner.bid("same-bid", auctionId, 10_500)).toEqual({ ok: false, reason: "request_conflict" });
  expect(await wallet(initialWinner.owner)).toBe(150_000);
  expect(await earned(initialWinner.owner)).toBe(10_200);
  expect(await reserve(initialWinner.owner)).toBe(0);
  expect((await initialWinner.market()).leading).toEqual([]);
  expect((await initialWinner.market()).activity).toEqual([
    { auctionId, label: "Sprout 60", kind: "outbid", amountCents: 10_000, at: START },
  ]);

  expect(await winner.bid("final-bid", auctionId, 10_200)).toMatchObject({ ok: true, amountCents: 10_200 });
  expect(await wallet(second.owner)).toBe(150_000);
  expect(await earned(second.owner)).toBe(10_200);
  expect(await wallet(winner.owner)).toBe(139_800);
  expect(await finish(auctionId, endsAt)).toBeNull();
  expect(await wallet(seller.owner)).toBe(150_000);
  setSystemTime(endsAt);
  await Promise.all([finish(auctionId, endsAt), finish(auctionId, endsAt)]);
  expect(await wallet(seller.owner)).toBe(160_200);
  expect(await earned(seller.owner)).toBe(10_200);
  expect(await earned(winner.owner)).toBe(0);
  expect(await reserve(seller.owner)).toBe(0);
  expect(await reserve(winner.owner)).toBe(0);
  expect((await seller.market()).activity).toMatchObject([{ auctionId, kind: "paid", amountCents: 10_200, at: endsAt }]);
  expect((await winner.market()).claimable).toMatchObject([{ auctionId, status: "sold", lot: GPU, highBidCents: 10_200 }]);
  expect(await stock(winner.owner, "hardware")).toEqual({});
  expect(await second.claim("wrong-owner", auctionId)).toEqual({ ok: false, reason: "not_claimable" });
  const [claim, replay] = await Promise.all([winner.claim("claim-gpu", auctionId), winner.claim("claim-gpu", auctionId)]);
  expect(claim).toEqual({ ok: true, auctionId, claimedAt: endsAt });
  expect(replay).toEqual(claim);
  expect(await winner.claim("claim-repeat", auctionId)).toEqual({ ok: false, reason: "not_claimable" });
  expect((await winner.market()).activity).toMatchObject([{ auctionId, kind: "claimed", amountCents: 10_200, at: endsAt }]);
  expect(await stock(winner.owner, "hardware")).toEqual({ gpu_1: 1 });
  expect(await stock(seller.owner, "hardware")).toEqual({});
});

test("starter and legacy money stay spendable in shops, while a debit and resale cannot restore spent earned cents", async () => {
  const { t, player, seedStock, setWallet, wallet, seedEarned, earned } = fixture();
  const seller = await player("existing-seller");
  const guest = await player("migrated-guest");
  await seedStock(seller.owner, { gpu_1: 1 });
  const { auctionId } = posted(await seller.post("existing-lot", GPU, 12));
  await t.run(async ctx => {
    const profile = (await playerProfileRow(ctx, guest.owner))!;
    const { earnedPeerCashCents: _, ...legacy } = profile.playerState;
    await ctx.db.patch(profile._id, { playerState: legacy });
  });
  const buy = () => guest.as.mutation(api.store.buy, { gameId: guest.gameId, itemId: "gpu_1" });
  const sell = () => guest.as.mutation(api.store.sell, { gameId: guest.gameId, itemId: "gpu_1" });
  const refused = { ok: false, reason: "insufficient_earned_cash" };
  expect(await wallet(guest.owner)).toBe(150_000);
  expect(await earned(guest.owner)).toBe(0);
  expect(await buy()).toMatchObject({ ok: true });
  expect(await sell()).toMatchObject({ sold: true });
  expect(await guest.bid("legacy-bid", auctionId, 12)).toEqual(refused);

  await setWallet(guest.owner, 48_011);
  await seedEarned(guest.owner, 7_951);
  expect(await buy()).toMatchObject({ ok: true });
  expect(await wallet(guest.owner)).toBe(11);
  expect(await earned(guest.owner)).toBe(11);
  expect(await sell()).toMatchObject({ sold: true });
  expect(await earned(guest.owner)).toBe(11);
  expect(await guest.bid("resale-bid", auctionId, 12)).toEqual(refused);

  const balance = await wallet(guest.owner);
  expect(await guest.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  const replacement = await player(guest.owner);
  expect(replacement.gameId).not.toBe(guest.gameId);
  expect(await wallet(replacement.owner)).toBe(balance);
  expect(await earned(replacement.owner)).toBe(11);
  expect(await replacement.bid("reset-bid", auctionId, 12)).toEqual(refused);
});

test("late bids can extend a quick lot only to its hard stop, and superseded timers never settle it", async () => {
  const { t, player, seedStock, finish, wallet, seedEarned } = fixture();
  const seller = await player("clock-seller");
  const a = await player("clock-a");
  const b = await player("clock-b");
  await seedEarned(a.owner, 11_000);
  await seedEarned(b.owner, 11_000);
  await seedStock(seller.owner, { gpu_1: 1 });
  const { auctionId, endsAt: initialEnd } = posted(await seller.post("quick-lot", GPU, 10_000, "quick"));
  expect(initialEnd).toBe(START + QUICK_MS);
  expect((await a.market()).durations[0]).toEqual({
    code: "quick", durationMs: QUICK_MS, antiSnipeWindowMs: 30_000, antiSnipeExtensionMs: 30_000, maxExtensionMs: 120_000,
  });
  expect((await a.market()).active).toMatchObject([{ durationCode: "quick", endsAt: initialEnd }]);
  let endsAt = initialEnd;
  for (let i = 0; i < 6; i++) {
    const now = endsAt - 1;
    setSystemTime(now);
    const next = posted(await (i % 2 ? b : a).bid(`near-end-${i}`, auctionId, 10_000 + i * 100));
    expect(next.endsAt).toBe(Math.min(now + 30_000, initialEnd + 120_000));
    endsAt = next.endsAt;
  }
  expect(endsAt).toBe(initialEnd + 120_000);
  const wakes = (await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect()))
    .filter(row => row.name === "equipmentAuctions:finishAuction");
  expect(wakes).toHaveLength(6);
  expect(wakes.filter(row => row.state.kind === "pending")).toHaveLength(1);
  expect(wakes.filter(row => row.state.kind === "canceled")).toHaveLength(5);
  setSystemTime(endsAt);
  expect(await a.bid("after-end", auctionId, 11_000)).toEqual({ ok: false, reason: "ended" });
  expect((await a.market()).active).toEqual([]);
  await finish(auctionId, initialEnd);
  expect(await wallet(seller.owner)).toBe(150_000);
  await t.mutation(internal.equipmentAuctions.reconcileDueAuctions, {});
  expect((await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect()))
    .filter(row => row.name === "equipmentAuctions:finishAuction")).toHaveLength(7);
  await finish(auctionId, endsAt);
  expect(await wallet(seller.owner)).toBe(160_500);
  expect((await b.market()).claimable).toMatchObject([{ auctionId, status: "sold", settledAt: endsAt }]);
});

test("wallet credit room protects both the seller payout and the exact bidder refund", async () => {
  const { t, player, seedStock, setWallet, wallet, reserve, finish, seedEarned } = fixture();
  const seller = await player("ceiling-seller");
  const a = await player("ceiling-buyer");
  const b = await player("replacement-buyer");
  const ceiling = LEASE_WALLET_CEILING_CENTS;
  await seedStock(seller.owner, { gpu_1: 1 });
  await setWallet(seller.owner, ceiling - 20_000);
  await setWallet(a.owner, ceiling - 1_000);
  await setWallet(b.owner, 19_999);
  await seedEarned(a.owner, 20_001);
  await seedEarned(b.owner, 19_999);
  const { auctionId, endsAt } = posted(await seller.post("ceiling-post"));
  expect(await a.bid("fractional", auctionId, 10_001.5)).toEqual({ ok: false, reason: "invalid_price" });
  expect(await a.bid("too-high", auctionId, 20_001)).toEqual({ ok: false, reason: "wallet_limit" });
  expect(await a.bid("funded-bid", auctionId, 10_000)).toMatchObject({ ok: true });
  expect(await b.bid("not-funded", auctionId, 20_000)).toEqual({ ok: false, reason: "insufficient_funds" });
  expect(await t.run(ctx => addCurrency(ctx, a.gameId, "money", 10))).toMatchObject({ success: true });
  expect(await t.run(ctx => addCurrency(ctx, a.gameId, "money", 0.01))).toEqual({ success: false, reason: "wallet_limit" });
  expect(await b.bid("replacement", auctionId, 19_999)).toMatchObject({ ok: true });
  expect(await reserve(seller.owner)).toBe(19_999);
  expect(await reserve(b.owner)).toBe(19_999);
  expect(await wallet(a.owner)).toBe(ceiling);
  expect(await wallet(b.owner)).toBe(0);
  expect(await t.run(ctx => addCurrency(ctx, seller.gameId, "money", 0.01))).toMatchObject({ success: true });
  expect(await t.run(ctx => addCurrency(ctx, seller.gameId, "money", 0.01))).toEqual({ success: false, reason: "wallet_limit" });
  setSystemTime(endsAt);
  await finish(auctionId, endsAt);
  expect(await wallet(seller.owner)).toBe(ceiling);
});

test("only real Storage catalog parts form a rig, and claims give every component into Storage after lab replacement", async () => {
  const { t, player, seedStock, stock, wallet, finish, earned, seedEarned } = fixture();
  const seller = await player("rig-seller");
  const buyer = await player("rig-buyer");
  await seedEarned(buyer.owner, 10_001);
  await seedStock(seller.owner, { gpu_1: 1, gpu_2: 1 }, { starter_rack: 1 },
    { rusty_case_fan: 1, small_water_cooler: 1 });
  expect((await seller.market()).stock).toMatchObject({
    racks: [{ rackId: "starter_rack", count: 1, slots: 2, coolantTypes: ["air"] }],
    gpus: [{ gpuId: "gpu_1", count: 1, vramGb: 6, powerWatts: 120 }, { gpuId: "gpu_2", count: 1, vramGb: 8 }],
    coolers: [{ coolerId: "rusty_case_fan", rackIds: expect.arrayContaining(["starter_rack"]) }, { coolerId: "small_water_cooler" }],
  });
  expect(await seller.post("unknown-gpu", { kind: "gpu", gpuId: "unknown" })).toEqual({ ok: false, reason: "invalid_lot" });
  expect(await seller.post("wrong-cooler", { ...RIG, coolerId: "small_water_cooler" })).toEqual({ ok: false, reason: "invalid_lot" });
  expect(await seller.post("over-capacity", { ...RIG, gpuIds: ["gpu_1", "gpu_1", "gpu_2"] })).toEqual({ ok: false, reason: "invalid_lot" });
  expect(await seller.post("empty-rig", { ...RIG, gpuIds: [] })).toEqual({ ok: false, reason: "invalid_lot" });
  expect(await seller.post("duplicate-gpu", { ...RIG, gpuIds: ["gpu_1", "gpu_1"] })).toEqual({ ok: false, reason: "insufficient_stock" });
  expect(await stock(seller.owner, "build")).toEqual({ starter_rack: 1 });
  const receipt = await seller.post("actual-rig", RIG);
  const { auctionId, endsAt } = posted(receipt);
  expect(await seller.post("actual-rig", { ...RIG, gpuIds: ["gpu_1", "gpu_2"] })).toEqual(receipt);
  expect((await buyer.market()).active).toMatchObject([{
    auctionId, lot: { ...RIG, gpuIds: ["gpu_1", "gpu_2"] }, slotsUsed: 2, slotsTotal: 2,
    vramGb: 14, powerWatts: 320, coolingCapacityKw: 1.35, heatLoadKw: 0.27,
  }]);
  expect(await stock(seller.owner, "hardware")).toEqual({});
  expect(await stock(seller.owner, "build")).toEqual({});
  expect(await stock(seller.owner, "cooling")).toEqual({ small_water_cooler: 1 });
  expect(await buyer.bid("buy-a-rig", auctionId, 10_000)).toMatchObject({ ok: true });
  expect(await seller.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  expect(await buyer.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  setSystemTime(endsAt);
  await finish(auctionId, endsAt);
  expect(await wallet(seller.owner)).toBe(160_000);
  expect(await earned(seller.owner)).toBe(10_000);
  expect((await buyer.market()).claimable).toMatchObject([{ auctionId, status: "sold" }]);
  expect(await buyer.claim("claim-no-lab", auctionId)).toEqual({ ok: false, reason: "unauthorized" });
  await t.finishInProgressScheduledFunctions();
  const replacement = await player(buyer.owner);
  expect(replacement.gameId).not.toBe(buyer.gameId);
  expect(await earned(replacement.owner)).toBe(1);
  expect(await replacement.claim("claim-rig", auctionId)).toMatchObject({ ok: true });
  expect(await stock(buyer.owner, "hardware")).toEqual({ gpu_1: 1, gpu_2: 1 });
  expect(await stock(buyer.owner, "build")).toEqual({ starter_rack: 1 });
  expect(await stock(buyer.owner, "cooling")).toEqual({ rusty_case_fan: 1 });
  expect(await replacement.claim("claim-rig-again", auctionId)).toEqual({ ok: false, reason: "not_claimable" });
});

test("installed rack parts and another owner's lab cannot be escrowed; public reads do not leak private rows", async () => {
  const { t, player } = fixture();
  const seller = await player("real-stock");
  const stranger = await player("visitor");
  const bot = t.withIdentity({ subject: "bot:real-stock" });
  await seller.as.mutation(api.runtime.joinServer, { gameId: "llmville" });
  for (const itemId of ["starter_rack", "gpu_1", "rusty_case_fan"]) {
    expect(await seller.as.mutation(api.store.buy, { gameId: seller.gameId, itemId })).toMatchObject({ ok: true });
  }
  expect(await seller.as.mutation(api.build.place, {
    gameId: seller.gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0,
  })).toEqual({ placed: true });
  const { racks } = await seller.as.query(api.world.scene, { gameId: seller.gameId });
  expect(await seller.as.mutation(api.rack.moveHardware, {
    gameId: seller.gameId, rackId: racks[0]!.id, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });
  expect(await seller.as.mutation(api.rack.cool, {
    gameId: seller.gameId, rackId: racks[0]!.id, coolingUnitId: "rusty_case_fan",
  })).toEqual({ installed: true });
  expect(await seller.post("no-stored-rack", RACK)).toEqual({ ok: false, reason: "insufficient_stock" });
  expect(await seller.post("no-loose-gpu")).toEqual({ ok: false, reason: "insufficient_stock" });
  expect(await seller.post("installed-rig", { ...RIG, gpuIds: ["gpu_1"] })).toEqual({ ok: false, reason: "insufficient_stock" });
  const args = { gameId: seller.gameId, lot: GPU, requestId: "pretender", startPriceCents: 10_000 };
  for (const client of [stranger.as, bot, t]) {
    expect(await client.mutation(api.equipmentAuctions.postLot, args)).toEqual({ ok: false, reason: "unauthorized" });
  }
  expect(await seller.as.mutation(api.rack.moveHardware, {
    gameId: seller.gameId, rackId: racks[0]!.id, from: { kind: "slot", slot: 0 }, to: { kind: "stock" },
  })).toEqual({ moved: true });
  const { auctionId } = posted(await seller.post("reclaimed-gpu"));
  expect(await seller.as.mutation(api.rack.moveHardware, {
    gameId: seller.gameId, rackId: racks[0]!.id, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toMatchObject({ moved: false, reason: "Hardware not in storage" });
  expect(await stranger.cancel("foreign-cancel", auctionId)).toEqual({ ok: false, reason: "unauthorized" });
  const publicMarket = await t.query(api.equipmentAuctions.market, {});
  expect(publicMarket).toMatchObject({ active: [{ auctionId, ownAuction: false, isLeading: false, claimable: false }],
    stock: { gpus: [], racks: [], coolers: [] }, mine: [], leading: [], claimable: [], activity: [] });
  expect(publicMarket.active[0]).not.toHaveProperty("sellerOwner");
  expect(publicMarket.active[0]).not.toHaveProperty("assetRecipient");
});

test("cancellation and expiry route unsold lots through bounded claims without restoring stock early", async () => {
  const { player, seedStock, stock, finish } = fixture();
  const seller = await player("unclaimed");
  await seedStock(seller.owner, {}, { starter_rack: MAX_EQUIPMENT_ASSET_OBLIGATIONS });
  const first = posted(await seller.post("first-rack", RACK, 100, "quick"));
  for (let index = 1; index <= 3; index++) posted(await seller.post(`other-rack-${index}`, RACK, 100, "quick"));
  expect(await seller.post("open-limit", RACK)).toEqual({ ok: false, reason: "listing_limit" });
  const cancellation = await seller.cancel("give-back", first.auctionId);
  expect(cancellation).toEqual({ ok: true, auctionId: first.auctionId, settledAt: START });
  expect(await seller.cancel("give-back", first.auctionId)).toEqual(cancellation);
  expect(await stock(seller.owner, "build")).toEqual({ starter_rack: MAX_EQUIPMENT_ASSET_OBLIGATIONS - 4 });
  for (let index = 1; index <= 3; index++) {
    const next = await seller.post(`other-rack-${index}`, RACK, 100, "quick");
    const { auctionId, endsAt } = posted(next);
    setSystemTime(endsAt);
    await finish(auctionId, endsAt);
  }
  expect((await seller.market()).claimable.map(row => row.status).sort()).toEqual(["canceled", "returned", "returned", "returned"]);
  for (let index = 4; index < MAX_EQUIPMENT_ASSET_OBLIGATIONS; index++) {
    const { auctionId } = posted(await seller.post(`more-racks-${index}`, RACK, 100, "quick"));
    expect(await seller.cancel(`return-racks-${index}`, auctionId)).toMatchObject({ ok: true });
  }
  expect(await seller.post("too-many-assets", RACK)).toEqual({ ok: false, reason: "asset_limit" });
  expect((await seller.market()).claimable).toHaveLength(MAX_EQUIPMENT_ASSET_OBLIGATIONS);
  expect(await seller.claim("recover-rack", first.auctionId)).toMatchObject({ ok: true });
  expect(await stock(seller.owner, "build")).toEqual({ starter_rack: 1 });
  expect(await seller.post("first-rack", RACK, 100, "quick")).toMatchObject({ ok: true, auctionId: first.auctionId, alreadyClosed: true });
  expect(await stock(seller.owner, "build")).toEqual({ starter_rack: 1 });
  expect(await seller.post("list-restored", RACK)).toMatchObject({ ok: true });
});
