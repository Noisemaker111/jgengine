import { defineFlow, type BrowserFlow } from "@jgengine/core/play/flow";
import type { ProbeReadings } from "@jgengine/core/game/playableGame";
import { marketProofControls } from "../marketProofControls";

const text = "(window.__jg?.nativeUi?.text() ?? '')";
const tokens = String.raw`(() => {
  const match = ${text}.match(/\bTOKENS\s+([\d,.]+)([kMBT])?/);
  return match ? Number(match[1].replaceAll(",", "")) * ({ k: 1e3, M: 1e6, B: 1e9, T: 1e12 }[match[2]] ?? 1) : -1;
})()`;
const receipt = (tag: string, amount: string) => `${text}.includes(${JSON.stringify(`${tag}\n200 training tokens\n${amount}`)})`;

export async function sellCollectedData(f: BrowserFlow<ProbeReadings>, expectedOrder?: string) {
  const { tap, go, close, openExchange } = await marketProofControls(f);
  await f.waitForPage(`${tokens} >= 400`, { timeoutMs: 180000, note: "the seller makes two 200-token lots on its own GPU" });
  await go("Open GPU jobs", "MODEL DECK");
  await tap("Available for Sprout 60 · slot 1");
  await f.see("1 UNDEDICATED");
  await f.see("0 TOTAL");
  await close();
  await openExchange();
  await go("Data", "Sell training data");
  const stock = await f.waitForPage(String.raw`Number((${text}.match(/Data balance: ([\d,]+) tokens/)?.[1] ?? "0").replaceAll(",", ""))`) as number;
  await tap("Sell to NPC");
  await go("My requests", "Your data activity");
  await f.waitForPage(receipt("FILLED · SELLER · NPC", "Earned: $16.00"));
  await go("Sell data", "Sell training data");
  await f.see(`Data balance: ${(stock - 200).toLocaleString()} tokens`);
  await fulfillHeldRequest(f, stock - 200, expectedOrder);
}

export async function fulfillHeldRequest(f: BrowserFlow<ProbeReadings>, stock: number, expectedOrder?: string) {
  const { go } = await marketProofControls(f);
  await f.see("$8.00 payout", { timeoutMs: 540000 });
  const offerPoint = `(() => {
    if (window.__jg?.loading) return null;
    const matches = [];
    const flatten = (node) => (node?.text ?? "") + (node?.children ?? []).map(flatten).join(" ");
    const visit = (node) => {
      if (!node) return;
      if (node.props?.label === "Sell 200 tokens" && node.props.id?.startsWith("data-sell-")) matches.push(node);
      for (const child of node.children ?? []) visit(child);
    };
    visit(window.__jg?.nativeUi?.tree());
    const [offer] = matches;
    if (matches.length !== 1 || !flatten(offer.parent?.parent).includes("$8.00 payout")) return null;
    const orderId = offer.props.id.slice(10);
    if (${JSON.stringify(expectedOrder ?? null)} !== null && orderId !== ${JSON.stringify(expectedOrder ?? null)}) return null;
    const point = window.__jg.nativeUi.point("Sell 200 tokens");
    if (!point) return null;
    const hit = document.elementFromPoint(point.x, point.y);
    return hit?.matches("canvas[data-rune-live]") || hit?.nextElementSibling?.matches("canvas[data-rune-live]")
      ? { orderId, ...point } : null;
  })()`;
  await f.waitForPage(offerPoint, { note: "the exact $8 request is visible and ready to fill" });
  await f.wait(320);
  const { x, y, orderId } = await f.waitForPage(offerPoint) as { x: number; y: number; orderId: string };
  await f.touch(x, y);
  await go("My requests", "Your data activity");
  await f.waitForPage(`(() => {
    const find = (node) => node?.props?.id === ${JSON.stringify(`data-activity-${orderId}`)} ? node : node?.children?.map(find).find(Boolean);
    const card = find(window.__jg?.nativeUi?.tree());
    const flatten = (node) => (node?.text ?? "") + (node?.children ?? []).map(flatten).join(" ");
    return flatten(card).includes("FILLED · SELLER 200 training tokens Earned: $8.00");
  })()`, { note: "the exact held request is now the supplier's $8 receipt" });
  await f.waitForPage(receipt("FILLED · SELLER · NPC", "Earned: $16.00"));
  await f.wait(800);
  await f.shot("llmville-dataset-phone-both-payouts");
  await go("Sell data", `Data balance: ${(stock - 200).toLocaleString()} tokens`);
  await go("Buy data", "Earned cash: $24.00");
}

export default defineFlow(null, {
  browser: true,
  async run(f) {
    const { phone, tap, go, downTo, dollars, close, openExchange, installCard } = await marketProofControls(f);
    const expectedOrder = await f.page("new URLSearchParams(location.search).get('proofOrder')");
    const openData = () => go("Data", "Sell training data");
    const shot = async (name: string) => {
      await f.wait(800);
      await f.shot(`llmville-dataset-${phone ? "phone" : "desktop"}-${name}`);
    };

    await f.click("Join world");
    await f.click("Play as guest");
    await f.see("Choose your first job", { timeoutMs: 90000 });
    await installCard("Train");
    await go("Open GPU jobs", "MODEL DECK");
    await tap("Collect data for Sprout 60 · slot 1");
    await f.see("0 UNDEDICATED");
    await close();

    if (phone) {
      await sellCollectedData(f, typeof expectedOrder === "string" ? expectedOrder : undefined);
      return;
    }

    await f.waitForPage(`${tokens} >= 500`, { timeoutMs: 200000, note: "the trainer collects enough for the parent checkpoint" });
    await go("Open GPU jobs", "MODEL DECK");
    await tap("Train models for Sprout 60 · slot 1");
    await close();
    await f.see("Start your first fine-tune");
    await tap("Open model library");
    await go("Start fine-tune Lanternwick Mini", "Data commitment · Lanternwick Mini");
    await tap("Start training");
    await close();
    await f.see("Your first fine-tune is ready", { timeoutMs: 90000 });
    await go("Open GPU jobs", "MODEL DECK");
    await f.see("Unknown Model");
    await downTo("Reveal ");
    await tap("Reveal ");
    await go("Open classified model", "Continue");
    await tap("Continue");
    const parent = await f.waitForPage(`(() => {
      const visit = (node) => {
        if (node?.props?.label?.startsWith("Details for ")) return node.props.label.slice(12);
        for (const child of node?.children ?? []) { const name = visit(child); if (name) return name; }
      };
      return visit(window.__jg?.nativeUi?.tree());
    })()`, { note: "the revealed parent is in the live model deck" }) as string;
    await close();
    const original = await f.waitForPage(`(${tokens} >= 0 ? { tokens: ${tokens} } : null)`) as { tokens: number };
    if (original.tokens >= 200) throw new Error("The trainer already has enough data for a verifier run");

    await openExchange();
    await go("Evals", "Earn by evaluating");
    await tap("Take NPC eval");
    await go("My orders", "Your eval activity");
    await f.see("Earned: $12.00", { timeoutMs: 65000 });
    await openData();
    await go("Buy data", "Earned cash: $12.00");
    await dollars("Offer price in dollars", "8");
    await tap("Post data request");
    await go("My requests", "Your data activity");
    await f.waitForPage(receipt("OPEN · BUYER", "Held: $8.00"));
    await shot("request-held");
    await go("Buy data", "Earned cash: $4.00");
    await go("My requests", "Your data activity");
    await f.waitForPage(receipt("FILLED · BUYER", "Paid: $8.00"), { timeoutMs: 540000 });
    await shot("delivery");
    await go("Buy data", "Earned cash: $4.00");
    await close();
    await f.waitForPage(`${tokens} === ${original.tokens + 200}`, { note: "the buyer received exactly the ordered 200 tokens" });

    await f.press("Tab");
    await f.see("Storage");
    await go("GPU jobs", "MODEL DECK");
    await tap(`Details for ${parent}`);
    await go("Verified training (RL)", "CHOOSE A VERIFIER");
    await go("Route verifier", "Start with route verifier");
    const focused = "window.__jg?.nativeUi?.tree().focused?.props.label === 'Start with route verifier'";
    for (let i = 0; i < 16 && !(await f.page(focused)); i++) await f.press("Tab");
    await f.expectPage(focused, "the verifier run is ready for the bought lot");
    await f.press("Enter");
    await f.see("Route verifier comparison", { timeoutMs: 120000 });
    await downTo("Open child model");
    await shot("bought-data-used");
    await tap("Close verified training");
    await close();
    await f.waitForPage(`${tokens} === ${original.tokens}`, { note: "the verifier consumed exactly the 200 purchased tokens" });
  },
});
