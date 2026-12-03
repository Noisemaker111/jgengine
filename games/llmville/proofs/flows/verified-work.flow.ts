import { defineFlow } from "@jgengine/core/play/flow";
import { marketProofControls } from "../marketProofControls";

const text = "(window.__jg?.nativeUi?.text() ?? '')";

export default defineFlow(null, {
  browser: true,
  async run(f) {
    const { phone, tap, go, downTo, dollars, close, openExchange, installCard } = await marketProofControls(f);
    const role = await f.page("new URLSearchParams(location.search).get('proofRole')");
    const comparison = (label: string) => String.raw`${text}.match(/${label}: (\d+)% → (\d+)%/)?.slice(1).map(Number)`;
    const receipt = (side: "BUYER" | "EVALUATOR", name: string) => `${text}.includes(${JSON.stringify(
      `COMPLETED · ${side}\n${name}\n${side === "BUYER" ? "Paid" : "Earned"}: $8.00\nPRIVATE EVAL REPORT\nBlind routing accuracy:`,
    )})`;
    const shot = async (name: string) => {
      await f.wait(800);
      await f.shot(`llmville-verified-work-${phone ? "phone" : "desktop"}-${name}`);
    };
    const openEvals = async () => {
      await openExchange();
      await go("Evals", "Earn by evaluating");
    };
    const starterEval = async () => {
      await tap("Take NPC eval");
      await go("My orders", "Your eval activity");
      await f.see("Earned: $12.00", { timeoutMs: 65000 });
      await f.see("PRIVATE EVAL REPORT");
    };

    await f.click("Join world");
    await f.click("Play as guest");
    await f.see("Choose your first job", { timeoutMs: 90000 });
    if (phone) {
      await tap("Skip guide");
      await openEvals();
      await starterEval();
      await shot("npc-payout");
      await go("Buy an eval", "Train and reveal a model before posting");
      await f.see("Earned cash: $12.00");
      if (role === "npc-evaluator") return;
      await go("Find work", "Public eval board");
      const offer = await f.waitForPage(String.raw`${text}.match(/^PLAYER ORDER\n([^\n]+)\n\$8\.00 payout on delivery/m)?.[1]?.trim()`, {
        timeoutMs: 360000, note: "the desktop lab's pinned route checkpoint appears on the shared board",
      }) as string;
      await tap(`Take eval for ${offer}`);
      await go("My orders", "Your eval activity");
      await f.waitForPage(receipt("EVALUATOR", offer), { timeoutMs: 65000 });
      await shot("peer-payout");
      await go("Buy an eval", "Earned cash: $20.00");
      return;
    }

    await installCard("Train");
    await f.see("Collect your first dataset");
    await go("Open GPU jobs", "MODEL DECK");
    await tap("Collect data for Sprout 60 · slot 1");
    await close();
    await f.waitForPage(String.raw`Number((${text}.match(/\bTOKENS\s+([\d,]+)/)?.[1] ?? "").replaceAll(",", "")) >= 900`, {
      timeoutMs: 240000, note: "the lab collects all 900 data tokens for its baseline and both rollouts",
    });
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
    const parentName = await f.waitForPage(String.raw`(() => {
      const visit = (node) => {
        if (node?.props?.label?.startsWith('Details for ')) return node.props.label.slice(12);
        for (const child of node?.children ?? []) { const name = visit(child); if (name) return name; }
      };
      return visit(window.__jg?.nativeUi?.tree());
    })()`, { timeoutMs: 15000, note: "the revealed parent checkpoint" }) as string;
    await tap(`Details for ${parentName}`);
    await go("Verified training (RL)", "CHOOSE A VERIFIER");

    const launch = async (kind: "Format" | "Route") => {
      const action = `Start with ${kind.toLowerCase()} verifier`;
      await go(`${kind} verifier`, action);
      if (kind === "Format") await tap(action);
      else {
        const focused = `window.__jg?.nativeUi?.tree().focused?.props.label === ${JSON.stringify(action)}`;
        for (let i = 0; i < 16 && !(await f.page(focused)); i++) await f.press("Tab");
        await f.expectPage(focused, "the strict verifier confirmation has keyboard focus");
        await f.press("Enter");
      }
      await f.waitForPage(`${text}.includes("${kind} verifier running") || ${text}.includes("${kind} verifier comparison")`,
        { timeoutMs: 30000, note: `${kind} rollout is running or completed on the server` });
    };
    await launch("Format");
    await f.see("Format verifier comparison", { timeoutMs: 120000 });
    await f.expectPage(`(${comparison("Training reward")})?.[1] > (${comparison("Training reward")})?.[0]`, "format reward rises");
    await f.expectPage(`(${comparison("Held-out routing accuracy")})?.[1] < (${comparison("Held-out routing accuracy")})?.[0]`, "held-out routing regresses");
    await tap("Inspect training example");
    await f.see("The verifier rewarded the child’s answer.");
    await downTo("Open child model");
    await shot("format-shortcut");

    await launch("Route");
    await f.see("Route verifier comparison", { timeoutMs: 120000 });
    await f.expectPage(`(${comparison("Held-out routing accuracy")})?.[1] > (${comparison("Held-out routing accuracy")})?.[0]`, "strict verification improves blind accuracy");
    await downTo("Open child model");
    await downTo("Open child model");
    await shot("route-improvement");
    const childName = await f.waitForPage(String.raw`${text}.match(/^Open ([^\n]+)$/m)?.[1]?.trim()`) as string;
    await tap("Open child model");
    await f.see(childName.toUpperCase());
    await tap("Close model details");
    await close();

    await openEvals();
    await starterEval();
    await go("Buy an eval", "Order an independent eval");
    await f.see("Earned cash: $12.00");
    await tap(childName);
    await dollars("Eval price in dollars", "8");
    await tap("Post eval order");
    await go("My orders", "Your eval activity");
    await f.see("Held: $8.00");
    await shot("peer-escrow");
    await f.waitForPage(receipt("BUYER", childName), { timeoutMs: 360000 });
    await shot("peer-report");
    await go("Buy an eval", "Earned cash: $4.00");
  },
});
