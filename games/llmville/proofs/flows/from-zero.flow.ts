import { defineFlow } from "@jgengine/core/play/flow";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { TUTORIAL_TRAIN_BASE_MODEL_ID } from "@llmville/game/tutorial/tutorialProgress";

export default defineFlow(null, {
  browser: true,
  async run(f) {
    const starter = getBaseModelDefinition(TUTORIAL_TRAIN_BASE_MODEL_ID);
    if (starter === undefined) throw new Error("The quick start is missing its base model");
    const touch = await f.page("navigator.maxTouchPoints > 0") === true;
    const capture = async (name: string) => {
      await f.wait(1000);
      await f.shot(`llmville-${touch ? "phone" : "desktop"}-${name}`);
    };
    const cash = String.raw`window.__jg?.nativeUi?.text().match(/\bCASH\s+([^\n]+)/)?.[1]`;
    const activate = async (label: string) => {
      await f.waitForPage("!window.__jg?.loading", { timeoutMs: 150000 });
      if (!touch) await f.click(label);
      else {
        const expression = `(() => {
          if (window.__jg?.loading) return null;
          const point = window.__jg?.nativeUi?.point(${JSON.stringify(label)});
          if (!point) return null;
          const hit = document.elementFromPoint(point.x, point.y);
          return hit?.matches('canvas[data-rune-live]') || hit?.nextElementSibling?.matches('canvas[data-rune-live]') ? point : null;
        })()`;
        await f.waitForPage(expression, { timeoutMs: 150000 });
        const point = await f.page(expression) as { x: number; y: number } | null;
        if (point === null) throw new Error(`No touch target for ${label}`);
        await f.touch(point.x, point.y);
      }
      if (label === "Close tablet" || label === "Close rack hardware") {
        await f.waitForPage("document.querySelector('canvas[data-rune-live]')?.style.pointerEvents === 'none'");
        if (touch) await f.expectPage("document.pointerLockElement === null", "closing a phone menu leaves touch unlocked");
      }
    };
    await f.click("Join world");
    await f.click("Play as guest");
    await f.see("Choose your first job", { timeoutMs: 60000 });
    await activate("Train");
    await f.see("Give your GPU a home");
    if (touch) {
      await activate("Change guide");
      await f.see("Choose your first job");
      await activate("Serve");
    }
    await activate("Shop for a rack");
    const beforeRack = await f.page(cash);
    await activate("Buy 2-Slot GPU Rack");
    await f.waitForPage(`(${cash}) !== ${JSON.stringify(beforeRack)}`);
    await activate("Close tablet");
    await f.see("Place your rack");
    await activate("Place your rack");
    await f.waitForPage("window.__jg?.nativeUi?.point('Cancel placement')");
    if (touch) await activate("Cancel placement");
    else await f.press("Escape");
    await f.see("Place your rack");
    await activate("Place your rack");
    await f.waitForPage("window.__jg?.nativeUi?.point('Cancel placement')");
    if (touch) await activate("Place");
    else {
      await f.waitForPage("window.__jg?.nativeUi?.point('Place (E or click)')");
      await f.press("KeyE");
    }
    await f.see("Buy one GPU");
    await activate("Shop for GPUs");
    const beforeGpu = await f.page(cash);
    await activate("Buy Sprout 60");
    await f.waitForPage(`(${cash}) !== ${JSON.stringify(beforeGpu)}`);
    await activate("Close tablet");
    await activate("Open your rack");
    await activate("Install GPU in slot 1");
    await activate("Install Sprout 60 in slot 1");
    await activate("Close rack hardware");
    if (!touch) {
      await f.see("Collect your first dataset");
      await activate("Open GPU jobs");
      await activate("Collect data for Sprout 60 · slot 1");
      await f.see("0 UNDEDICATED");
      await activate("Close tablet");
      await f.see("Assign your training GPU", { timeoutMs: 210000 });
      await activate("Open GPU jobs");
      await activate("Train models for Sprout 60 · slot 1");
      await activate("Close tablet");
      await f.see("Start your first fine-tune");
      await activate("Open model library");
      await activate(`Start fine-tune ${starter.name}`);
      await f.see(`Data commitment · ${starter.name}`);
      await f.waitForPage("window.__jg?.nativeUi?.point('Start training')");
      await capture("train-commitment");
      await activate("Start training");
      await activate("Close tablet");
      await f.see("Your first fine-tune is ready", { timeoutMs: 210000 });
      await activate("Open GPU jobs");
      await activate("Reveal ");
      await activate("Open classified model");
      await activate("Continue");
      await f.see("No models are serving yet");
      await f.see("data/token");
      await f.expectPage(String.raw`!/\d+\.\d{5,} (?:tok\/s|data\/token)\b/.test(window.__jg?.nativeUi?.text() ?? '')`, "model rates use bounded display precision");
      await f.wheel(900, 720, 550);
      await capture("trained-model-revealed");
      await activate("Close tablet");
      await f.see("Your first model is revealed");
      return;
    }
    await f.see("Choose a base model");
    await activate("Open model library");
    await f.see(starter.name);
    await capture("model-library");
    await activate(`Serve base ${starter.name}`);
    await activate("Open GPU jobs");
    await activate(`Serve ${starter.name} (licensed) for Sprout 60 · slot 1`);
    await f.see("0 UNDEDICATED");
    await capture("gpu-jobs");
    await activate("Close tablet");
    await f.see("Your base model is earning", { timeoutMs: 60000 });
    const balance = await f.page(cash);
    await f.waitForPage(`(${cash}) && (${cash}) !== ${JSON.stringify(balance)}`, { timeoutMs: 60000 });
    await f.expectPage(String.raw`/\bTOKENS\s+0\n/.test(window.__jg?.nativeUi?.text() ?? '')`, "the serving opening earned with no collected data");
    await capture("base-model-earning");
  },
});
