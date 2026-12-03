import { defineFlow } from "@jgengine/core/play/flow";
import { marketProofControls } from "../marketProofControls";

const text = "(window.__jg?.nativeUi?.text() ?? '')";

export default defineFlow(null, {
  browser: true,
  async run(f) {
    const { phone, tap, go, downTo, dollars, close, openExchange, installCard } = await marketProofControls(f);
    const role = await f.page("new URLSearchParams(location.search).get('proofRole')");
    const savedParent = await f.page("new URLSearchParams(location.search).get('proofParent')");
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
    if (role !== "resume-trainer") {
      await f.click("Play as guest");
      await f.see("Choose your first job", { timeoutMs: 90000 });
    } else {
      const entry = await f.waitForPage(`(() => {
        if (document.body.innerText.includes("Play as guest")) return "guest";
        if (!window.__jg?.loading && ${text}.includes("CASH")) return "lab";
        return null;
      })()`, { timeoutMs: 60000, note: "signed-in lab or guest sign-in" });
      if (entry === "guest") await f.click("Play as guest");
    }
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

    let resumed = "";
    if (typeof savedParent === "string") {
      resumed = "Your first model is revealed";
      await f.waitForPage(`!window.__jg?.loading && ${text}.includes("CASH")`, { timeoutMs: 75000, note: "saved trainer's live lab is ready" });
    } else if (role !== "resume-trainer") {
      await installCard("Train");
    } else {
      const stage = String.raw`(!window.__jg?.loading && ${text}.match(/Give your GPU a home|Place your rack|Buy one GPU|Install your GPU|Collect your first dataset|Assign your training GPU|Start your first fine-tune|Your fine-tune is running|Your first fine-tune is ready|Your first model is revealed/)?.[0])`;
      const first = await f.waitForPage(`${stage} || (${text}.includes("Choose your first job") ? "choose" : null)`,
        { timeoutMs: 90000, note: "resume the live lab's saved tutorial stage" });
      if (first === "choose") await tap("Train");
      resumed = (first === "choose" ? await f.waitForPage(stage) : first) as string;
      if (resumed === "Give your GPU a home" || resumed === "Place your rack" || resumed === "Buy one GPU" || resumed === "Install your GPU") {
        await installCard("Train", resumed);
      }
    }
    if (resumed !== "Your first fine-tune is ready" && resumed !== "Your fine-tune is running" && resumed !== "Your first model is revealed") {
      if (resumed !== "Assign your training GPU" && resumed !== "Start your first fine-tune") {
        await f.see("Collect your first dataset");
        await tap("Open GPU jobs");
        await tap("Collect data for Sprout 60 · slot 1");
        await close();
        await f.see("Assign your training GPU", { timeoutMs: 210000 });
      }
      await f.waitForPage(String.raw`Number((${text}.match(/\bTOKENS\s+([\d,]+)/)?.[1] ?? "").replaceAll(",", "")) >= 900`, {
        timeoutMs: 240000, note: "the lab collects all 900 data tokens for its baseline and both rollouts",
      });
      if (resumed !== "Start your first fine-tune") {
        await tap("Open GPU jobs");
        await tap("Train models for Sprout 60 · slot 1");
        await close();
      }
      await f.see("Start your first fine-tune");
      await tap("Open model library");
      await go("Start fine-tune Lanternwick Mini", "Data commitment · Lanternwick Mini");
      await tap("Start training");
      await close();
    }
    if (resumed === "Your first model is revealed") {
      await f.press("Tab");
      await f.see("Storage");
      await go("GPU jobs", "MODEL DECK");
    } else {
      await f.see("Your first fine-tune is ready", { timeoutMs: 90000 });
      await go("Open GPU jobs", "MODEL DECK");
      await f.see("Unknown Model");
      await downTo("Reveal ");
      await tap("Reveal ");
      await go("Open classified model", "Continue");
      await tap("Continue");
    }
    const parentName = (savedParent ?? await f.waitForPage(String.raw`(() => {
      const visit = (node) => {
        if (node?.props?.label?.startsWith('Details for ')) return node.props.label.slice(12);
        for (const child of node?.children ?? []) { const name = visit(child); if (name) return name; }
      };
      return visit(window.__jg?.nativeUi?.tree());
    })()`, { timeoutMs: 15000, note: "the revealed parent checkpoint" })) as string;
    await tap(`Details for ${parentName}`);
    await go("Verified training (RL)", "CHOOSE A VERIFIER");

    const launch = async (kind: "Format" | "Route") => {
      const action = `Start with ${kind.toLowerCase()} verifier`;
      await go(`${kind} verifier`, action);
      await downTo(action);
      await tap(action);
      await f.waitForPage(`${text}.includes("${kind} verifier running") || ${text}.includes("${kind} verifier comparison")`,
        { timeoutMs: 30000, note: `${kind} rollout is running or completed on the server` });
    };
    if (!await f.page(`${text}.includes("Format verifier · report")`)) await launch("Format");
    else await tap("Format verifier");
    await f.see("Format verifier comparison", { timeoutMs: 120000 });
    await f.expectPage(`(${comparison("Training reward")})?.[1] > (${comparison("Training reward")})?.[0]`, "format reward rises");
    await f.expectPage(`(${comparison("Held-out routing accuracy")})?.[1] < (${comparison("Held-out routing accuracy")})?.[0]`, "held-out routing regresses");
    await tap("Inspect training example");
    await f.see("The verifier rewarded the child’s answer.");
    await downTo("Open child model");
    await shot("format-shortcut");

    if (!await f.page(`${text}.includes("Route verifier · report")`)) await launch("Route");
    else await tap("Route verifier");
    await f.see("Route verifier comparison", { timeoutMs: 120000 });
    await f.expectPage(`(${comparison("Held-out routing accuracy")})?.[1] > (${comparison("Held-out routing accuracy")})?.[0]`, "strict verification improves blind accuracy");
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
