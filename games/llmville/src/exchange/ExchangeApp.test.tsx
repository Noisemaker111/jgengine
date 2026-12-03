/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { act } from "@jgengine/core/ui/jsx";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneNode, nativeEnabled, nativeLabel, nativeTreeHost, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";
import { LlmRoot } from "../ui/kit";
import { parseExchangePrice, type DatasetBoardView, type DatasetOrderView, type EvalBoardView, type EvalOrderView, type ExchangeAdapter, type ExchangeIntent, type ExchangeResult } from "./exchange";
import { ExchangeTabletFixture, exchangeFixtureView, phase3ExchangeFixtureView } from "./exchangeFixture";
import { exactTime } from "./ExchangeViewParts";

function mount(width: number, adapter: ExchangeAdapter, initialHome = false) {
  const root = new RuneNode("container");
  const tree = new Root(nativeTreeHost(() => {}), root, "exchange-test");
  const render = (next: ExchangeAdapter) => act(() => tree.render(
    <RuneViewport width={width} height={820}><LlmRoot>
      <ExchangeTabletFixture adapter={next} initialHome={initialHome} isTouch={width < 640} />
    </LlmRoot></RuneViewport>,
  ));
  const nodes = () => visibleNativeNodes(root);
  const action = (label: string) => {
    const hit = nodes().find((node) => node.props.onPress !== undefined && nativeLabel(node) === label);
    if (hit === undefined) throw new Error(`Missing native Exchange action: ${label}`);
    return hit;
  };
  return {
    start: () => render(adapter), render, unmount: () => act(() => tree.unmount()),
    sees: (text: string) => nodes().some((node) => node.text.includes(text) || nativeLabel(node).includes(text)),
    enabled: (label: string) => nativeEnabled(action(label)),
    press: (label: string) => {
      expect(nativeEnabled(action(label))).toBe(true);
      return act(async () => action(label).props.onPress?.());
    },
    typePrice: (value: string, label = "Price in dollars") => {
      const field = nodes().find((node) => node.tag === "rune-field" && nativeLabel(node) === label);
      if (field === undefined) throw new Error(`Missing native Exchange field: ${label}`);
      return act(() => field.props.onEdit?.(value));
    },
  };
}

test.each([377, 1280])("opens Exchange from the tablet and forwards quoted Checkpoint intents at %i px", async (width) => {
  const intents: ExchangeIntent[] = [];
  const ui = mount(width, { view: exchangeFixtureView, onIntent: async (intent) => { intents.push(intent); return { ok: true }; } }, true);
  await ui.start();
  try {
    await ui.press("Open Exchange");
    expect(ui.sees("NPC CHECKPOINT")).toBe(true);
    expect(ui.sees("PLAYER CHECKPOINT")).toBe(true);
    expect(ui.sees("Simulated benchmark: 57")).toBe(true);
    expect(ui.sees("serving rights only")).toBe(true);
    expect(ui.sees("63 requests accepted")).toBe(true);
    expect(ui.sees("Earned: $1.25")).toBe(true);
    expect(ui.enabled("List checkpoint")).toBe(false);
    await ui.typePrice("2.555");
    expect(ui.enabled("List checkpoint")).toBe(false);
    await ui.typePrice("21.05");
    await ui.press("List checkpoint");
    await ui.press("Buy license · $6.00");
    await ui.press("Deploy license");
    await ui.press("Fill NPC order · $40.00");
    await ui.press("Delist checkpoint");
    expect(intents).toEqual([
      { kind: "list-checkpoint", modelId: "lab-model", priceCents: 2_105 },
      { kind: "buy-checkpoint", listingId: "lanternwick-starter-v1", quotedPriceCents: 600 },
      { kind: "deploy-license", licenseId: "license" },
      { kind: "sell-to-npc", orderId: "starter-fine-tune-v1", modelId: "lab-model", quotedPriceCents: 4_000 },
      { kind: "delist-checkpoint", listingId: "my-listing" },
    ]);
    await ui.press("Open Model library");
    expect(ui.sees("BASE MODELS")).toBe(true);
  } finally {
    await ui.unmount();
  }
});

test.each([377, 1280])("finds paid eval work and buys and manages blind evals at %i px", async (width) => {
  const modelId = "trained-model" as EvalBoardView["models"][number]["id"];
  const peerId = "peer-order" as EvalOrderView["id"];
  const mineId = "own-order" as EvalOrderView["id"];
  const completedId = "completed-order" as EvalOrderView["id"];
  const runningId = "running-order" as EvalOrderView["id"];
  const report = { accuracyPct: 75, correct: 12, total: 16 };
  const peer = { id: peerId, modelName: "Peer Fine-tune", priceCents: 850, status: "open", side: "market", npc: false, report } as const;
  const mine = { id: mineId, modelName: "My Fine-tune", priceCents: 1200, status: "open", side: "buyer", npc: false,
    expiresAt: 1_870_000_000_000 } as const;
  const view: ExchangeAdapter["view"] = {
    ...phase3ExchangeFixtureView,
    evals: { kind: "ready", data: {
      earnedCashCents: 2050, npcAvailable: true, npcPriceCents: 400, models: [{ id: modelId, name: "My Fine-tune" }],
      offers: [peer, mine],
      activity: [
        mine,
        { ...mine, id: completedId, modelName: "My RL Child", status: "completed", report },
        { ...peer, id: runningId, modelName: "NPC Reference", npc: true, status: "running", side: "evaluator", report: undefined, dueAt: 1_870_000_000_000 },
      ],
    } },
  };
  const intents: ExchangeIntent[] = [];
  const ui = mount(width, { view, onIntent: async (intent) => { intents.push(intent); return { ok: true }; } });
  await ui.start();
  try {
    await ui.press("Evals");
    expect(ui.sees("Public eval board")).toBe(true);
    expect(ui.sees("Peer Fine-tune")).toBe(true);
    expect(ui.sees("My Fine-tune")).toBe(false);
    expect(ui.sees("75%")).toBe(false);
    await ui.press("Take NPC eval");
    await ui.press("Take eval for Peer Fine-tune");
    await ui.press("Buy an eval");
    expect(ui.sees("Earned cash: $20.50")).toBe(true);
    await ui.press("My Fine-tune");
    await ui.typePrice("20.51", "Eval price in dollars");
    expect(ui.enabled("Post eval order")).toBe(false);
    await ui.typePrice("7.45", "Eval price in dollars");
    await ui.press("Post eval order");
    expect(ui.enabled("Post eval order")).toBe(false);
    await ui.press("My orders");
    expect(ui.sees("Returns if unclaimed by")).toBe(true);
    expect(ui.sees("RUNNING · EVALUATOR · NPC")).toBe(true);
    expect(ui.sees("Due ")).toBe(true);
    expect(ui.sees("Blind routing accuracy: 75%")).toBe(true);
    expect(ui.sees("12 of 16 unseen routes correct.")).toBe(true);
    expect(ui.sees("Cancel eval for My RL Child")).toBe(false);
    await ui.press("Cancel eval for My Fine-tune");
    expect(intents).toEqual([
      { kind: "take-eval" },
      { kind: "take-eval", orderId: peerId },
      { kind: "post-eval", modelId, priceCents: 745 },
      { kind: "cancel-eval", orderId: mineId },
    ]);
    await ui.press("Checkpoints");
    expect(ui.sees("NPC CHECKPOINT")).toBe(true);
  } finally {
    await ui.unmount();
  }
});

test.each([377, 1280])("sells data and manages funded training data requests at %i px", async (width) => {
  const peerId = "peer-data" as DatasetOrderView["id"];
  const ownId = "own-data" as DatasetOrderView["id"];
  const filledId = "filled-data" as DatasetOrderView["id"];
  const soldId = "sold-data" as DatasetOrderView["id"];
  const peer = { id: peerId, dataTokens: 500, priceCents: 850, status: "open", side: "market", npc: false } as const;
  const own = { id: ownId, dataTokens: 500, priceCents: 745, status: "open", side: "buyer", npc: false,
    expiresAt: 1_870_000_000_000 } as const;
  let board: DatasetBoardView = {
    earnedCashCents: 2050, dataTokens: 199, npcAvailable: true, npcPriceCents: 350, npcDataTokens: 200,
    offers: [peer, own], activity: [],
  };
  const intents: ExchangeIntent[] = [];
  function adapter(): ExchangeAdapter {
    return {
      view: { ...phase3ExchangeFixtureView, evals: { kind: "loading" }, data: { kind: "ready", data: board } },
      onIntent: async (intent) => { intents.push(intent); return { ok: true }; },
    };
  }
  const ui = mount(width, adapter());
  await ui.start();
  try {
    await ui.press("Data");
    expect(ui.sees("Data balance: 199 tokens")).toBe(true);
    expect(ui.sees("Collect 1 more data token to sell this lot.")).toBe(true);
    expect(ui.enabled("Sell to NPC")).toBe(false);
    expect(ui.enabled("Sell 500 tokens")).toBe(false);
    expect(ui.sees("$7.45")).toBe(false);
    board = { ...board, dataTokens: 700 };
    await ui.render(adapter());
    await ui.press("Sell to NPC");
    board = { ...board, dataTokens: 500, npcAvailable: false };
    await ui.render(adapter());
    expect(ui.enabled("Sell to NPC")).toBe(false);
    await ui.press("Sell 500 tokens");

    await ui.press("Buy data");
    expect(ui.sees("Earned cash: $20.50")).toBe(true);
    expect(ui.sees("a verifier run uses 200 tokens and a fine-tune uses 500")).toBe(true);
    await ui.press("500 tokens");
    await ui.typePrice("20.51", "Offer price in dollars");
    expect(ui.enabled("Post data request")).toBe(false);
    await ui.typePrice("7.45", "Offer price in dollars");
    await ui.press("Post data request");
    expect(ui.enabled("Post data request")).toBe(false);

    board = { ...board, offers: [], activity: [
      { ...own, canCancel: true },
      { ...own, id: filledId, dataTokens: 200, priceCents: 275, status: "completed" },
      { ...own, id: soldId, dataTokens: 200, priceCents: 350, status: "completed", side: "seller", npc: true },
    ] };
    await ui.render(adapter());
    await ui.press("My requests");
    expect(ui.sees("OPEN · BUYER")).toBe(true);
    expect(ui.sees("Held: $7.45")).toBe(true);
    expect(ui.sees("Cash returns if unfilled by")).toBe(true);
    expect(ui.sees("FILLED · BUYER")).toBe(true);
    expect(ui.sees("Paid: $2.75")).toBe(true);
    expect(ui.sees("FILLED · SELLER · NPC")).toBe(true);
    expect(ui.sees("Earned: $3.50")).toBe(true);
    board = { ...board, activity: board.activity.map(order => order.id === ownId ? own : order) };
    await ui.render(adapter());
    expect(ui.sees("Cancel data request")).toBe(false);
    expect(ui.sees("Cancel this request from the lab that posted it.")).toBe(true);
    board = { ...board, activity: board.activity.map(order => order.id === ownId ? { ...own, canCancel: true } : order) };
    await ui.render(adapter());
    await ui.press("Cancel data request");
    board = { ...board, activity: board.activity.map((order) => order.id === ownId ? { ...order, status: "cancelled" } : order) };
    await ui.render(adapter());
    expect(ui.sees("Returned: $7.45")).toBe(true);
    expect(ui.sees("Cancel data request")).toBe(false);
    expect(intents).toEqual([
      { kind: "fulfill-data" },
      { kind: "fulfill-data", orderId: peerId },
      { kind: "post-data", dataTokens: 500, priceCents: 745 },
      { kind: "cancel-data", orderId: ownId },
    ]);

    await ui.press("Checkpoints");
    expect(ui.sees("NPC CHECKPOINT")).toBe(true);
    await ui.press("Compute");
    expect(ui.sees("Interruptible")).toBe(true);
    await ui.press("Equipment");
    expect(ui.sees("Open equipment auctions")).toBe(true);
    await ui.press("Evals");
    expect(ui.sees("Loading current exchange terms")).toBe(true);
    await ui.press("Data");
    await ui.press("Open GPU Jobs");
    expect(ui.sees("COLLECT DATA")).toBe(true);
  } finally {
    await ui.unmount();
  }
});

test.each([377, 1280])("only clears the unchanged confirmed training data draft at %i px", async (width) => {
  const intents: ExchangeIntent[] = [];
  let reply: ((result: ExchangeResult) => void) | undefined;
  const ui = mount(width, {
    view: { ...exchangeFixtureView, data: { kind: "ready", data: {
      earnedCashCents: 2050, dataTokens: 0, npcAvailable: false, npcDataTokens: 200, npcPriceCents: 350, offers: [], activity: [],
    } } },
    onIntent: (intent) => {
      intents.push(intent);
      return new Promise((resolve) => { reply = resolve; });
    },
  });
  await ui.start();
  try {
    await ui.press("Data");
    await ui.press("Buy data");
    await ui.typePrice("7.45", "Offer price in dollars");
    await ui.press("Post data request");
    expect(ui.enabled("Post data request")).toBe(false);
    await act(async () => reply?.({ ok: false, reason: { code: "connection" } }));
    expect(ui.sees("Couldn't confirm the request")).toBe(true);
    await ui.press("Post data request");
    await ui.typePrice("07.45", "Offer price in dollars");
    await act(async () => reply?.({ ok: true }));
    expect(ui.enabled("Post data request")).toBe(true);
    await ui.press("Post data request");
    await act(async () => reply?.({ ok: true }));
    expect(ui.enabled("Post data request")).toBe(false);
    await ui.typePrice("7.45", "Offer price in dollars");
    expect(ui.enabled("Post data request")).toBe(true);
    expect(intents).toEqual(Array.from({ length: 3 }, () => ({ kind: "post-data", dataTokens: 200, priceCents: 745 })));
  } finally {
    await ui.unmount();
  }
});

test("renders server fit, private leases and NPC work; blocks double submissions on touch", async () => {
  const intents: ExchangeIntent[] = [];
  let reply: ((result: ExchangeResult) => void) | undefined;
  const ui = mount(377, { view: exchangeFixtureView, onIntent: (intent) => {
    intents.push(intent);
    if (intent.kind !== "rent-and-train") return Promise.resolve({ ok: true });
    return new Promise((resolve) => { reply = resolve; });
  } });
  await ui.start();
  try {
    await ui.press("Compute");
    expect(ui.sees("Training ETA: 47 sec")).toBe(true);
    expect(ui.sees("500 starter tokens")).toBe(true);
    expect(ui.sees("doesn't fit the available GPU")).toBe(true);
    expect(ui.enabled("Rent & train · $4.50")).toBe(false);
    expect(ui.sees("AVAILABLE")).toBe(true);
    expect(ui.sees("LEASED")).toBe(true);
    expect(ui.sees("EXPIRED")).toBe(true);
    expect(ui.sees("Held: $5.00")).toBe(true);
    expect(ui.sees("Earned: $3.50")).toBe(true);
    await ui.typePrice("4.20");
    await ui.press("Rent & train · $5.00");
    expect(ui.enabled("Rent & train · $5.00")).toBe(false);
    expect(ui.enabled("Accept NPC GPU job")).toBe(false);
    expect(ui.sees("Working…")).toBe(true);
    await act(async () => reply?.({ ok: false, reason: { code: "price-changed" } }));
    expect(ui.sees("The quote changed.")).toBe(true);
    await ui.press("List idle slot");
    await ui.press("Accept NPC GPU job");
    await ui.press("Withdraw offer");
    expect(intents).toEqual([
      { kind: "rent-and-train", offerId: "cloud-starter", quotedPriceCents: 500, baseModelId: "lanternwick-mini", overtrainBracket: 1 },
      { kind: "offer-gpu", rackId: "rack-a", slotIndex: 0, durationCode: "short", priceCents: 420 },
      { kind: "accept-npc-work", rackId: "rack-a", slotIndex: 0, orderId: "warmup" },
      { kind: "withdraw-gpu", offerId: "listed-slot" },
    ]);
    await ui.press("Open GPU jobs");
    expect(ui.sees("AVAILABLE GPUS")).toBe(true);
  } finally {
    await ui.unmount();
  }
});

test("renders loading and typed rejection states without inventing availability or receipts", async () => {
  const onIntent = async (): Promise<ExchangeResult> => { throw new Error("internal transport details"); };
  const ui = mount(377, { view: { checkpoints: { kind: "loading" }, compute: { kind: "error", reason: { code: "not-owner" } } }, onIntent });
  await ui.start();
  try {
    expect(ui.sees("Loading current exchange terms")).toBe(true);
    expect(ui.sees("Your receipts")).toBe(false);
    await ui.press("Compute");
    expect(ui.sees("Only the lab owner")).toBe(true);
    await ui.render({ view: exchangeFixtureView, onIntent });
    await ui.press("Checkpoints");
    await ui.press("Buy license · $6.00");
    expect(ui.sees("Couldn't confirm the request.")).toBe(true);
    expect(ui.sees("internal transport details")).toBe(false);
  } finally {
    await ui.unmount();
  }
});

test("price entry accepts exact positive cents, not extra decimals or unsafe amounts", () => {
  expect(parseExchangePrice(" 12.50 ")).toBe(1250);
  expect(parseExchangePrice("0.01")).toBe(1);
  for (const input of ["", "1e3", "0", "-0.01", "1.005", "90071992547409.92"]) expect(parseExchangePrice(input)).toBeNull();
});

test.each([377, 1280])("lists real GPU, rack, and rig stock and operates equipment auctions at %i px", async (width) => {
  const intents: ExchangeIntent[] = [];
  const ui = mount(width, { view: phase3ExchangeFixtureView, onIntent: async (intent) => { intents.push(intent); return { ok: true }; } });
  await ui.start();
  try {
    await ui.press("Equipment");
    expect(ui.sees("2× Sprout 60")).toBe(true);
    expect(ui.sees("165 W per GPU")).toBe(true);
    expect(ui.sees("Fits Cairn A1")).toBe(true);
    expect(ui.sees("Due:")).toBe(true);
    expect(ui.sees("Next bid: at least $50.00")).toBe(true);
    expect(ui.sees("can't take your own offer")).toBe(true);
    await ui.typePrice("49.99", "Equipment bid in dollars");
    expect(ui.enabled("Place equipment bid")).toBe(false);
    await ui.typePrice("120.01", "Equipment bid in dollars");
    expect(ui.enabled("Place equipment bid")).toBe(false);
    expect(ui.sees("lab can't cover")).toBe(true);
    await ui.typePrice("50.00", "Equipment bid in dollars");
    await ui.press("Place equipment bid");
    await ui.press("Sell");
    await ui.press("Select Sprout 60");
    await ui.typePrice("30", "Opening bid in dollars");
    await ui.press("List equipment");
    await ui.press("Rack");
    await ui.press("Select Cairn A1");
    await ui.typePrice("65", "Opening bid in dollars");
    await ui.press("List equipment");
    await ui.press("Rig");
    await ui.press("Select Cairn A1");
    expect(ui.sees("Canopy 90")).toBe(false);
    await ui.press("Add Sprout 60");
    await ui.press("Add Sprout 60");
    expect(ui.enabled("Add Sprout 60")).toBe(false);
    expect(ui.sees("2 of 2 slots selected")).toBe(true);
    await ui.press("Select Airflow 500");
    await ui.press("Quick");
    await ui.typePrice("97.50", "Opening bid in dollars");
    await ui.press("List equipment");
    await ui.press("Activity");
    for (const text of ["BID HELD", "OUTBID", "Returned: $28.00", "SETTLED", "Cairn A1 added to inventory."]) expect(ui.sees(text)).toBe(true);
    await ui.press("Claim equipment");
    await ui.press("Cancel auction");
    expect(intents).toEqual([
      { kind: "bid-equipment", lotId: "garden-rig", bidCents: 5_000 },
      { kind: "list-equipment", lot: { kind: "gpu", gpuId: "sprout60" }, durationCode: "day", openingBidCents: 3_000 },
      { kind: "list-equipment", lot: { kind: "rack", rackId: "cairn-a1" }, durationCode: "day", openingBidCents: 6_500 },
      { kind: "list-equipment", lot: { kind: "rig", rackId: "cairn-a1", gpuIds: ["sprout60", "sprout60"], coolerId: "airflow500" },
        durationCode: "quick", openingBidCents: 9_750 },
      { kind: "claim-equipment", lotId: "won-gpu" },
      { kind: "cancel-equipment", lotId: "my-rack" },
    ]);
  } finally {
    await ui.unmount();
  }
});

test.each([377, 1280])("separates firm windows, interruptible checkpoints, and capacity hosting at %i px", async (width) => {
  const intents: ExchangeIntent[] = [];
  const workloadSelections: string[] = [];
  const compute = phase3ExchangeFixtureView.compute;
  if (compute.kind !== "ready" || compute.data.workload === undefined) throw new Error("Missing workload fixture");
  const view = { ...phase3ExchangeFixtureView, compute: { ...compute, data: {
    ...compute.data, workload: { ...compute.data.workload, select: (id: string) => workloadSelections.push(id) },
  } } };
  const ui = mount(width, { view, onIntent: async (intent) => { intents.push(intent); return { ok: true }; } });
  await ui.start();
  try {
    await ui.press("Compute");
    expect(ui.sees(`Starts: ${exactTime.format(1_800_000_024_000)}`)).toBe(true);
    expect(ui.sees(`Ends: ${exactTime.format(1_800_000_144_000)}`)).toBe(true);
    expect(ui.sees("Full price: $9.00")).toBe(true);
    expect(ui.sees("Bounded training ETA: 77 sec")).toBe(true);
    expect(ui.sees("Data reserved: 1,200 tokens")).toBe(true);
    expect(ui.sees("RESERVED")).toBe(true);
    expect(ui.sees("Paid: $5.75")).toBe(true);
    expect(ui.sees("Returned: $3.25")).toBe(true);
    expect(ui.enabled("Reserve firm · $7.00")).toBe(false);
    await ui.press("Reserve firm · $9.00");
    await ui.press("Instant");
    expect(ui.enabled("Rent & train · $5.00")).toBe(true);
    expect(ui.enabled("Accept NPC GPU job")).toBe(true);
    await ui.press("Interruptible");
    expect(ui.sees("Bounded training ETA")).toBe(false);
    for (const text of ["no promised finish", "12 sec per slice", "Bid floor: $1.10", "PAUSED", "COMPLETED", "firm reservation took priority",
      "Saved work: 24 sec · 25% complete", "Returned: $0.20"]) expect(ui.sees(text)).toBe(true);
    await ui.typePrice("1.09", "Spot bid per slice in dollars");
    expect(ui.enabled("Bid for spot time")).toBe(false);
    await ui.typePrice("1.50", "Spot bid per slice in dollars");
    await ui.press("Bid for spot time");
    await ui.typePrice("1.65", "Rebid per slice in dollars");
    await ui.press("Rebid saved job");
    await ui.press("Cancel spot job");
    await ui.press("Change workload");
    await ui.press("Lanternwick Mini · 1× fine-tune");
    expect(workloadSelections).toEqual(["lanternwick-mini:1"]);
    await ui.press("Host");
    await ui.typePrice("1.12", "Spot floor per slice in dollars");
    await ui.typePrice("9.40", "Full firm price in dollars");
    await ui.press("List capacity");
    await ui.press("Withdraw capacity");
    expect(intents).toEqual([
      { kind: "reserve-firm", offerId: "slot-a", startsAt: 1_800_000_024_000, endsAt: 1_800_000_144_000,
        quotedPriceCents: 900, baseModelId: "lanternwick-mini", overtrainBracket: 2 },
      { kind: "bid-spot", offerId: "slot-a", bidCents: 150, baseModelId: "lanternwick-mini", overtrainBracket: 2 },
      { kind: "rebid-spot", bookingId: "paused-spot", bidCents: 165, expectedRevision: 3 },
      { kind: "cancel-spot", bookingId: "paused-spot" },
      { kind: "offer-capacity", rackId: "rack-a", slotIndex: 0, minBidCents: 112, firmPriceCents: 940 },
      { kind: "withdraw-capacity", offerId: "my-capacity" },
    ]);
  } finally {
    await ui.unmount();
  }
});

test("touch can reattach a portable job even if the original slot is gone", async () => {
  const compute = phase3ExchangeFixtureView.compute;
  if (compute.kind !== "ready") throw new Error("Missing compute fixture");
  const intents: ExchangeIntent[] = [];
  const ui = mount(377, {
    view: { ...phase3ExchangeFixtureView, compute: { kind: "ready", data: { ...compute.data, spot: { kind: "ready", data: {
      offers: [], jobs: [{
        bookingId: "detached", name: "Saved fine-tune", status: "detached", role: "renter", workedMs: 30_000,
        heldCents: 0, paidCents: 120, returnedCents: 80, cancel: { kind: "ready" },
        reattach: [{ offerId: "another-host", hardware: "Sprout 60", vramGb: 6, floorCents: 150, availability: { kind: "ready" } }],
      }],
    } } } } },
    onIntent: async intent => { intents.push(intent); return { ok: true }; },
  });
  await ui.start();
  try {
    await ui.press("Compute");
    await ui.press("Interruptible");
    expect(ui.sees("CHECKPOINT READY")).toBe(true);
    expect(ui.sees("Saved work: 30 sec")).toBe(true);
    expect(ui.sees("without buying the data again")).toBe(true);
    expect(ui.enabled("Discard saved job")).toBe(true);
    await ui.typePrice("1.49", "Bid for replacement slot in dollars");
    expect(ui.enabled("Continue saved job")).toBe(false);
    await ui.typePrice("2.00", "Bid for replacement slot in dollars");
    await ui.press("Continue saved job");
    expect(intents).toEqual([{ kind: "reattach-spot", bookingId: "detached", offerId: "another-host", bidCents: 200 }]);
  } finally {
    await ui.unmount();
  }
});
