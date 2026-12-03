/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { act } from "@jgengine/core/ui/jsx";
import { Root } from "@jgengine/core/ui/jsx/reconciler";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneNode, nativeEnabled, nativeLabel, nativeTreeHost, visibleNativeNodes } from "@jgengine/core/ui/rune/nativeTree";
import { LlmRoot } from "../ui/kit";
import { parseExchangePrice, type ExchangeAdapter, type ExchangeIntent, type ExchangeResult } from "./exchange";
import { ExchangeTabletFixture, exchangeFixtureView } from "./exchangeFixture";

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
    typePrice: (value: string) => {
      const field = nodes().find((node) => node.tag === "rune-field" && nativeLabel(node) === "Price in dollars");
      if (field === undefined) throw new Error("Missing native Exchange price field");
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
