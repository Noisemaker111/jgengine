import { defineFlow } from "@jgengine/core/play/flow";
import { marketProofControls } from "../marketProofControls";

export default defineFlow(null, {
  browser: true,
  async run(f) {
    const phone = await f.page("navigator.maxTouchPoints > 0") === true;
    const device = phone ? "phone" : "desktop";
    const role = await f.page("new URLSearchParams(location.search).get('proofRole')");
    const text = "(window.__jg?.nativeUi?.text() ?? '')";
    const cash = String.raw`${text}.match(/\bCASH\s+([^\n]+)/)?.[1]`;
    const hit = (label: string) => `(() => {
      if (window.__jg?.loading) return null;
      const point = window.__jg?.nativeUi?.point(${JSON.stringify(label)});
      if (!point) return null;
      const hit = document.elementFromPoint(point.x, point.y);
      return hit?.matches('canvas[data-rune-live]') || hit?.nextElementSibling?.matches('canvas[data-rune-live]') ? point : null;
    })()`;
    const activate = async (label: string) => {
      const point = await f.waitForPage(hit(label), { timeoutMs: 45000, note: `visible Rune action: ${label}` }) as { x: number; y: number };
      if (phone) await f.touch(point.x, point.y);
      else {
        await f.moveMouse(point.x, point.y);
        await f.clickAt(point.x, point.y);
      }
      if (label === "Close tablet" || label === "Close rack hardware") {
        await f.waitForPage("document.querySelector('canvas[data-rune-live]')?.style.pointerEvents === 'none'");
      }
    };
    const downTo = async (label: string) => {
      const viewport = await f.page("({ width: innerWidth, height: innerHeight })") as { width: number; height: number };
      const x = viewport.width / 2;
      const y = Math.floor(viewport.height * 0.83);
      for (let attempt = 0; attempt < 8 && !(await f.page(hit(label))); attempt++) {
        if (phone) await f.drag({ x, y }, { x, y: y - 290 }, { pointer: "touch" });
        else await f.wheel(x, y, 255);
        await f.wait(220);
      }
      await f.waitForPage(hit(label), { note: `reached scroll target: ${label}` });
    };
    const openExchange = async () => {
      if (phone) await activate("Open tablet");
      else await f.press("Tab");
      await f.see("Storage");
      await activate("Exchange");
      try {
        await f.see("Checkpoint licenses", { timeoutMs: 30000 });
      } catch {
        const visible = await f.page(text);
        await f.shot(`llmville-exchange-${device}-failed-open`);
        throw new Error(`Exchange did not open: ${String(visible).slice(0, 1500)}`);
      }
    };
    const capture = async (label: string) => {
      await f.wait(1000);
      await f.shot(`llmville-exchange-${device}-${label}`);
    };
    const backToHome = async () => {
      await activate("Back to tablet home");
      await f.see("Storage");
    };
    const openInstant = async () => {
      await activate("Compute");
      await activate("Instant");
    };
    const enterPrice = async (price: "20" | "32") => {
      const focused = "window.__jg?.nativeUi?.tree().focused?.props.label === 'Price in dollars'";
      for (let step = 0; step < 16 && !(await f.page(focused)); step++) await f.press("Tab");
      await f.expectPage(focused, "the price field is reachable on the keyboard");
      await f.press("Enter");
      await f.waitForPage("document.activeElement?.matches('canvas[data-rune-live][aria-label=\"Price in dollars\"]')", { timeoutMs: 10000 });
      await f.press(price === "20" ? "Digit2" : "Digit3");
      const fieldValue = "window.__jg?.nativeUi?.tree().focused?.props.value";
      await f.waitForPage(fieldValue, { value: price[0], timeoutMs: 12000 });
      await f.press(price === "20" ? "Digit0" : "Digit2");
      await f.waitForPage(fieldValue, { value: price, timeoutMs: 12000 });
      await f.press("Escape");
    };
    const installCard = async () => {
      await activate("Serve");
      await activate("Shop for a rack");
      await activate("Buy 2-Slot GPU Rack");
      await activate("Close tablet");
      await f.see("Place your rack");
      await activate("Place your rack");
      await f.waitForPage("window.__jg?.nativeUi?.point('Cancel placement')");
      if (phone) await activate("Place");
      else {
        await f.waitForPage("window.__jg?.nativeUi?.point('Place (E or click)')");
        await f.press("KeyE");
      }
      await f.see("Buy one GPU");
      await activate("Shop for GPUs");
      await activate("Buy Sprout 60");
      await activate("Close tablet");
      await f.see("Install your GPU");
      await activate("Open your rack");
      await activate("Install GPU in slot 1");
      await activate("Install Sprout 60 in slot 1");
      await activate("Close rack hardware");
      await f.see("Choose a base model");
    };

    await f.click("Join world");
    await f.click("Play as guest");
    await f.see("Choose your first job", { timeoutMs: 60000 });
    if (role === "host") {
      await installCard();
      await openExchange();
      await openInstant();
      await f.see("YOUR GPU SLOT");
      await downTo("Accept NPC GPU job");
      await enterPrice("20");
      await activate("List idle slot");
      await f.see("$20.00 · 2 min dedicated");
      await downTo("Withdraw offer");
      await capture("host-listing");
      return;
    }
    if (!phone) {
      const rent = role === "trainer" ? "$20.00" : "$40.00";
      if (role === "trainer") {
        await installCard();
        await (await marketProofControls(f)).earnCash();
      } else {
        await activate("Skip guide");
        await openExchange();
        await openInstant();
      }
      await f.see("From your lab: 0 tokens");
      await f.see("Offer includes 500 starter tokens.");
      await downTo(`Rent & train · ${rent}`);
      await capture("compute");
      await f.expectPage(`${text}.includes("Rent compute")`, "the Exchange stays on Compute when live boards update");
      await activate(`Rent & train · ${rent}`);
      await f.see(`Held: ${rent}`);
      if (role === "trainer") await f.see("Player GPU lease");
      await backToHome();
      await activate("GPU jobs");
      await f.see("MODEL DECK");
      await f.see("Unknown Model", { timeoutMs: 45000 });
      await activate("Reveal ");
      await activate("Open classified model");
      await activate("Continue");
      await backToHome();
      await activate("Exchange");
      await f.see("Fill NPC order · $250.00");
      await downTo("Fill NPC order · $250.00");
      await enterPrice("32");
      await activate("List checkpoint");
      await f.see("$32.00 per license");
      await downTo("Delist checkpoint");
      await capture("trainer-listing");
      await downTo("Fill NPC order · $250.00");
      await activate("Fill NPC order · $250.00");
      await f.see("Earned: $250.00");
      return;
    }

    await installCard();
    await (await marketProofControls(f)).earnCash();
    await activate("Checkpoints");
    await downTo("Buy license · $32.00");
    await capture("checkpoints");
    await activate("Buy license · $32.00");
    await f.see("OWNED LICENSE");
    await downTo("Deploy license");
    await activate("Deploy license");
    await f.see("DEPLOYED IN THIS LAB");
    await backToHome();
    await activate("GPU jobs");
    await f.see("SERVE-ONLY LICENSE");
    await activate("Serve ");
    await f.see("0 UNDEDICATED");
    await activate("Close tablet");
    const startingCash = await f.waitForPage(cash, { timeoutMs: 45000 });
    await f.waitForPage(`(${cash}) && (${cash}) !== ${JSON.stringify(startingCash)}`, { timeoutMs: 60000 });
    await f.expectPage(String.raw`/\bTOKENS\s+0\n/.test(${text})`, "the licensed deployment serves without training or data");
    await openExchange();
    await f.see(/\b[1-9][\d,]* output tokens accepted/, { timeoutMs: 45000 });
    await f.see(/Earned: \$[\d,.]+/);
  },
});
