import type { BrowserFlow, FlowKey } from "@jgengine/core/play/flow";
import type { ProbeReadings } from "@jgengine/core/game/playableGame";

const digits = ["Digit0", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9"] as const satisfies readonly FlowKey[];
const uiText = "(window.__jg?.nativeUi?.text() ?? '')";

export async function marketProofControls<T extends ProbeReadings>(f: BrowserFlow<T>) {
  const phone = await f.page("navigator.maxTouchPoints > 0") === true;
  const point = (label: string) => `(() => {
    if (window.__jg?.loading) return null;
    const p = window.__jg?.nativeUi?.point(${JSON.stringify(label)});
    if (!p) return null;
    const hit = document.elementFromPoint(p.x, p.y);
    return hit?.matches('canvas[data-rune-live]') || hit?.nextElementSibling?.matches('canvas[data-rune-live]') ? p : null;
  })()`;
  const tap = async (label: string) => {
    await f.waitForPage("!window.__jg?.loading", { timeoutMs: 150000 });
    if (!phone) {
      await f.click(label);
      return;
    }
    await f.waitForPage(point(label), { note: `visible action: ${label}`, timeoutMs: 60000 });
    await f.wait(320);
    const current = await f.waitForPage(point(label)) as { x: number; y: number };
    await f.touch(current.x, current.y);
  };
  const go = async (label: string, contents: string) => {
    const appeared = `${uiText}.includes(${JSON.stringify(contents)})`;
    for (let attempt = 0; attempt < 3; attempt++) {
      await tap(label);
      try {
        await f.waitForPage(appeared, { timeoutMs: 12000, note: `${label} opens ${contents}` });
        return;
      } catch (error) {
        if (!phone || attempt === 2 || !(await f.page(point(label)))) throw error;
      }
    }
  };
  const downTo = async (label: string) => {
    await f.waitForPage(point(label), { note: `scroll to ${label}` });
    await f.wait(600);
  };
  const dollars = async (label: string, value: string) => {
    const draft = "window.__jg?.nativeUi?.tree().focused?.props.value";
    const focused = `window.__jg?.nativeUi?.tree().focused?.props.label === ${JSON.stringify(label)}`;
    const editingOnPhone = `(${focused}) && document.activeElement?.matches('input, textarea') && document.activeElement.getAttribute('inputmode') === 'text'`;
    if (phone) {
      await downTo(label);
      for (let attempt = 0; attempt < 2; attempt++) {
        await tap(label);
        try {
          await f.waitForPage(editingOnPhone, { timeoutMs: 5000 });
          await f.type(value);
          await f.waitForPage(draft, { value });
          return;
        } catch (error) {
          if (await f.page(editingOnPhone)) throw error;
        }
      }
      const focus = await f.page("({ active: document.activeElement?.tagName, label: document.activeElement?.getAttribute('aria-label'), pointer: matchMedia('(pointer: coarse)').matches, selection: window.__jg?.nativeUi?.tree().focused?.props.label })");
      throw new Error(`Touch did not give ${label} the keyboard: ${JSON.stringify(focus)}`);
    }
    for (let i = 0; i < 24 && !(await f.page(focused)); i++) await f.press("Tab");
    await f.expectPage(focused, `keyboard reaches ${label}`);
    await f.press("Enter");
    await f.waitForPage(`document.activeElement?.matches('canvas[data-rune-live]') && document.activeElement.getAttribute('aria-label') === ${JSON.stringify(label)}`);
    for (let i = 0; i < value.length; i++) {
      await f.press(digits[Number(value[i])]!);
      await f.waitForPage(draft, { value: value.slice(0, i + 1) });
    }
    await f.press("Escape");
  };
  const close = async (label = "Close tablet") => {
    await tap(label);
    await f.waitForPage("document.querySelector('canvas[data-rune-live]')?.style.pointerEvents === 'none'");
  };
  const openExchange = async () => {
    if (phone) await go("Open tablet", "Storage");
    else {
      await f.press("Tab");
      await f.see("Storage");
    }
    await go("Exchange", "Checkpoint licenses");
  };
  const installCard = async (guide: "Train" | "Serve", resumeAt?: "Give your GPU a home" | "Place your rack" | "Buy one GPU" | "Install your GPU") => {
    if (resumeAt === undefined) await go(guide, "Give your GPU a home");
    if (resumeAt === undefined || resumeAt === "Give your GPU a home") {
      await tap("Shop for a rack");
      await tap("Buy 2-Slot GPU Rack");
      await close();
    }
    if (resumeAt !== "Buy one GPU" && resumeAt !== "Install your GPU") {
      await f.see("Place your rack");
      await tap("Place your rack");
      await f.waitForPage("window.__jg?.nativeUi?.point('Cancel placement')");
      if (phone) await go("Place", "Buy one GPU");
      else {
        await f.waitForPage("window.__jg?.nativeUi?.point('Place (E or click)')");
        await f.press("KeyE");
        await f.see("Buy one GPU");
      }
    }
    if (resumeAt !== "Install your GPU") {
      await tap("Shop for GPUs");
      await tap("Buy Sprout 60");
      await close();
    }
    await f.see("Install your GPU");
    await tap("Open your rack");
    await tap("Install GPU in slot 1");
    await tap("Install Sprout 60 in slot 1");
    await close("Close rack hardware");
  };
  const earnCash = async () => {
    await openExchange();
    await go("Compute", "Firm reservations");
    await go("Instant", "Accept NPC GPU job");
    try {
      await downTo("Accept NPC GPU job");
      await go("Accept NPC GPU job", "NPC workload");
    } catch (error) {
      await f.shot(`llmville-npc-job-${phone ? "phone" : "desktop"}-failed`);
      const visible = await f.page(uiText);
      throw new Error(`${String(error)}\n${String(visible).slice(0, 2400)}`);
    }
    await f.see("Earned: $65.00", { timeoutMs: 160000 });
  };
  return { phone, tap, go, downTo, dollars, close, openExchange, installCard, earnCash };
}
