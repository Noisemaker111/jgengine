// The committed Rune UI bundle (native/wasm/jg-ui) mounted in a real browser: it must draw a tree
// without panicking, with WebGPU and without it. A Rust call that has no browser implementation
// (std's clock on wasm32-unknown-unknown, 11 Nov 2026) panics only here, never in `cargo test`, and
// it took every game on jgengine.com down with "RuntimeError: unreachable".
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { buildBrowserFixture, chromeGraphicsArgs, findChromeExecutable } from "../../../../scripts/browser-lib";
import type { RunePointerActivation } from "./rune/element";

setDefaultTimeout(60_000);

const bundle = resolve(import.meta.dir, "../../../../native/wasm/jg-ui");
const PAGE = `<!doctype html><html><body style="margin:0;background:#000">
<canvas id="jg-ui" style="position:fixed;inset:0;width:100%;height:100%"></canvas>
<script type="module">
  window.__frames = [];
  const mod = await import("/jg_ui.js");
  await mod.default();
  mod.mount("jg-ui", "{}", (payload) => window.__frames.push(payload));
  mod.set_layer_spec(1, 40, JSON.stringify({ children: [{ k: "native", id: "root", kind: "box", props: { fill: "#204060", width: 200, height: 80 },
    children: [{ k: "native", id: "label", kind: "text", props: { text: "Play" } }] }] }), 1);
  window.__mod = mod;
</script></body></html>`;

// Two z-ordered layers on ONE shared wasm instance and ONE canvas, removing one layer cleanly,
// then full unmount and reopen on the same wasm instance: what a game with loading cover + UI,
// or a page that closes and reopens a game, does.
const MULTI_LAYER_AND_REOPEN = `<!doctype html><html><body style="margin:0;background:#000">
<canvas id="shared" style="position:fixed;inset:0;width:100%;height:100%"></canvas>
<script type="module">
  const tree = (id, fill, w, h) => JSON.stringify({ children: [{ k: "native", id, kind: "box", props: { fill, width: w, height: h } }] });
  window.__state = { frames: 0, lastRects: [] };
  const mod = await import("/jg_ui.js");
  await mod.default();
  const onFrame = (payload) => {
    window.__state.frames += 1;
    try { window.__state.lastRects = JSON.parse(payload).nativeRects ?? []; } catch {}
  };
  mod.mount("shared", "{}", onFrame);
  mod.set_layer_spec(1, 30, tree("n1", "#204060", 300, 120), 1);
  mod.set_layer_spec(2, 40, tree("n2", "#602040", 120, 60), 1);
  window.__removeLayer1 = () => {
    mod.remove_layer(1);
  };
  // Full teardown + reopen on the same wasm instance with a fresh canvas.
  window.__reopen = () => {
    mod.unmount();
    const old = document.getElementById("shared");
    const fresh = old.cloneNode(false);
    old.remove();
    document.body.appendChild(fresh);
    window.__state.frames = 0;
    window.__state.lastRects = [];
    mod.mount("shared", "{}", onFrame);
    mod.set_layer_spec(3, 40, tree("n3", "#206040", 180, 90), 1);
  };
  window.__mod = mod;
</script></body></html>`;

const POINTER_PAGE = `<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><body>
<button id="world" style="position:fixed;inset:0;touch-action:none">World</button>
<script type="module">
  import { RuneUi } from "/rune-host.js";
  const ui = await RuneUi.create({ baseUrl: "" });
  window.ui = ui;
  window.worldEvents = [];
  window.runeEvents = [];
  window.wheels = [];
  document.addEventListener("wheel", event => window.wheels.push(event.target.id));
  for (const type of ["pointerdown", "pointerup", "pointercancel", "touchstart", "click"]) {
    document.querySelector("#world").addEventListener(type, (event) => window.worldEvents.push(event.type));
  }
  ui.on("*", event => window.runeEvents.push(event));
  window.setModal = modal => ui.setSpec([
    { k: "native", id: "button", kind: "box", props: { width: 100, height: 50, interactive: true, fill: "#234567" } },
    { k: "native", id: "drag", kind: "box", props: { width: 100, height: 50, drag: true, fill: "#456789" } },
    { k: "native", id: "n-scroll", kind: "box", props: { width: 100, height: 100, scroll: true }, children: [
      { k: "native", id: "n-scroll-first", kind: "box", props: { width: 100, height: 80, minHeight: 80, interactive: true } },
      { k: "native", id: "n-scroll-last", kind: "box", props: { width: 100, height: 120, minHeight: 120, interactive: true } },
    ] },
  ], modal);
  window.setModal(false);
</script></body></html>`;

const FIELD_PAGE = `<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><body>
<script type="module" src="/field-host.js"></script></body></html>`;

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/") return new Response(PAGE, { headers: { "content-type": "text/html" } });
      if (path === "/two") return new Response(MULTI_LAYER_AND_REOPEN, { headers: { "content-type": "text/html" } });
      if (path === "/pointer") return new Response(POINTER_PAGE, { headers: { "content-type": "text/html" } });
      if (path === "/field") return new Response(FIELD_PAGE, { headers: { "content-type": "text/html" } });
      if (path === "/accessibility") return new Response('<!doctype html><div id="rune-fixture"></div><script type="module" src="/accessibility-host.js"></script>', { headers: { "content-type": "text/html" } });
      if (path === "/rune-host.js") return new Response(buildBrowserFixture(resolve(import.meta.dir, "runeUi.view.ts")), { headers: { "content-type": "text/javascript" } });
      if (path === "/field-host.js") return new Response(buildBrowserFixture(resolve(import.meta.dir, "rune/testFixtures/nativeField.view.ts")), { headers: { "content-type": "text/javascript" } });
      if (path === "/accessibility-host.js") return new Response(buildBrowserFixture(resolve(import.meta.dir, "rune/testFixtures/nativeAccessibility.view.tsx")), { headers: { "content-type": "text/javascript" } });
      if (path === "/activation") return new Response('<script type="module" src="/activation-host.js"></script>', { headers: { "content-type": "text/html" } });
      if (path === "/activation-host.js") return new Response(buildBrowserFixture(resolve(import.meta.dir, "rune/testFixtures/nativePointer.view.ts")), { headers: { "content-type": "text/javascript" } });
      if (path === "/favicon.ico") return new Response(null, { status: 204 });
      const file = Bun.file(join(bundle, ...path.replace(/^\/jg-ui\//, "/").split("/").filter((part) => part !== "" && part !== "..")));
      return file.size > 0 ? new Response(file) : new Response("missing", { status: 404 });
    },
  });
});

afterAll(() => {
  server?.stop(true);
});

/**
 * Software GL for the no-WebGPU test (on Windows hardware ANGLE the first WebGL2 frame waits ~25s
 * on D3D compiling Rune's shaders), and an aligned Vulkan-SwiftShader stack for software WebGPU so
 * Dawn and ANGLE do not split across mismatched GL/Vulkan SwiftShader surfaces or drop the GPU
 * instance on headless Linux CI.
 */
function browserArgs(disableWebGpu: boolean): string[] {
  const linux = process.platform === "linux";
  const base = ["--headless=new", "--no-sandbox", ...(linux ? ["--disable-dev-shm-usage"] : [])];
  if (disableWebGpu) return [...base, ...chromeGraphicsArgs({ JG_CAPTURE_SOFTWARE_GL: "1" })];
  const graphics = chromeGraphicsArgs();
  if (!graphics.includes("--use-angle=swiftshader")) return [...base, ...graphics, "--enable-unsafe-webgpu"];
  return [
    ...base,
    ...(linux ? ["--use-angle=vulkan", "--disable-vulkan-surface"] : []),
    "--use-vulkan=swiftshader",
    "--enable-features=Vulkan",
    "--use-webgpu-adapter=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--enable-unsafe-webgpu",
  ];
}

test("Rune shell semantics reach Chromium's AX tree and operate the native surface", async () => {
  const browser = await chromium.launch({ executablePath: findChromeExecutable(), args: browserArgs(true) });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
    await page.goto(new URL("/accessibility", server.url).href);
    type Fixture = { runeAxFixture: { rename(): void; submitted: string; unmount(): void } };
    await page.waitForFunction(() => (window.__jg?.nativeUi?.stats() as { frames?: number } | undefined)?.frames);
    const session = await page.context().newCDPSession(page);
    await session.send("Accessibility.enable");
    const tree = async () => (await session.send("Accessibility.getFullAXTree")).nodes.filter(node => !node.ignored);
    let nodes = await tree();
    const ax = (role: string, name: string) => {
      const matches = nodes.filter(node => node.role?.value === role && node.name?.value === name);
      expect(matches.length).toBeLessThanOrEqual(1);
      return matches[0];
    };
    const focus = (name: string) => session.send("DOM.focus", { backendNodeId: ax("button", name)!.backendDOMNodeId! });
    const toggle = ax("button", "Toggle grid");
    expect(toggle?.properties).toContainEqual({ name: "pressed", value: { type: "tristate", value: "false" } });
    expect(ax("button", "Open palette")).toBeDefined();
    expect(ax("button", "Other Rune surface")).toBeDefined();
    expect(ax("button", "Not opted in")).toBeDefined();
    expect(ax("button", "Grid")).toBeUndefined();
    expect(ax("button", "Unavailable action")?.properties).toContainEqual({ name: "disabled", value: { type: "boolean", value: true } });

    const live = ax("button", "Live label");
    expect(live).toBeDefined();
    await page.evaluate(() => (window as unknown as Fixture).runeAxFixture.rename());
    await page.locator("button").and(page.getByLabel("Updated live label", { exact: true })).waitFor({ state: "attached" });
    nodes = await tree();
    expect(ax("button", "Updated live label")?.backendDOMNodeId).toBe(live?.backendDOMNodeId);

    await focus("Toggle grid");
    await page.keyboard.press("Space");
    nodes = await tree();
    expect(ax("button", "Toggle grid")?.backendDOMNodeId).toBe(toggle?.backendDOMNodeId);
    expect(ax("button", "Toggle grid")?.properties).toContainEqual({ name: "pressed", value: { type: "tristate", value: "true" } });
    expect(ax("button", "Updated live label")).toBeUndefined();

    await focus("Open palette");
    await page.keyboard.press("Enter");
    nodes = await tree();
    const dialog = ax("dialog", "Command palette");
    const input = ax("textbox", "Search commands");
    expect(dialog?.properties).toContainEqual({ name: "modal", value: { type: "boolean", value: true } });
    expect(dialog?.childIds).toContain(input?.nodeId);
    expect(ax("StaticText", "Type to search commands.")).toBeDefined();
    expect(input?.properties).toContainEqual({ name: "focused", value: { type: "booleanOrUndefined", value: true } });
    expect(ax("button", "Close palette")).toBeDefined();
    expect(ax("button", "Open palette")).toBeUndefined();
    expect(ax("button", "Other Rune surface")).toBeUndefined();
    expect(ax("button", "Not opted in")).toBeUndefined();
    await page.keyboard.type("Save scene");
    expect(await page.evaluate(() => window.__jg?.nativeUi?.tree().focused?.props.value)).toBe("Save scene");
    nodes = await tree();
    expect(ax("textbox", "Search commands")?.value?.value).toBe("Save scene");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as unknown as Fixture).runeAxFixture.submitted)).toBe("Save scene");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Close palette");
    await page.keyboard.press("Enter");
    nodes = await tree();
    expect(ax("dialog", "Command palette")).toBeUndefined();
    expect(ax("button", "Other Rune surface")).toBeDefined();
    expect(ax("button", "Not opted in")).toBeDefined();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Open palette");

    await page.evaluate(() => (window as unknown as Fixture).runeAxFixture.unmount());
    nodes = await tree();
    expect(ax("button", "Toggle grid")).toBeUndefined();
    expect(ax("button", "Other Rune surface")).toBeUndefined();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("Rune pointer activation preserves browser click metadata and drops only onto clipped native rows", async () => {
  const browser = await chromium.launch({ executablePath: findChromeExecutable(), args: browserArgs(true) });
  try {
    const page = await browser.newPage({ viewport: { width: 377, height: 600 }, hasTouch: true });
    await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
    await page.goto(new URL("/activation", server.url).href);
    type Fixture = { pointerFixture: {
      events: { name: string; activation?: RunePointerActivation; value?: string }[];
      contains(x: number, y: number): boolean[];
    } };
    await page.waitForFunction(() => (window as unknown as Fixture).pointerFixture?.contains(30, 105)[2] === true);
    expect(await page.evaluate(() => (window as unknown as Fixture).pointerFixture.contains(30, 125))).toEqual([false, false, false]);
    const records = () => page.evaluate(() => (window as unknown as Fixture).pointerFixture.events);
    await page.keyboard.down("Shift");
    await page.keyboard.down("Control");
    await page.keyboard.down("Meta");
    await page.mouse.dblclick(30, 20);
    await page.keyboard.up("Shift");
    await page.keyboard.up("Control");
    await page.keyboard.up("Meta");
    expect(await records()).toEqual([1, 2].map(clickCount => ({
      name: "source",
      activation: { clientX: 30, clientY: 20, button: 0, clickCount, altKey: false, ctrlKey: true, shiftKey: true, metaKey: true },
    })));
    await page.mouse.click(30, 20, { button: "right" });
    expect((await records()).at(-1)).toMatchObject({ name: "context", activation: { clientX: 30, clientY: 20, button: 2 } });
    await page.keyboard.press("Enter");
    expect((await records()).at(-1)).toEqual({ name: "keyboard" });
    const drag = async (x: number, y: number) => {
      await page.mouse.move(30, 20);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 5 });
      await page.mouse.up();
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    };
    await drag(90, 20);
    await drag(30, 125);
    expect(await records()).toHaveLength(4);
    await drag(30, 70);
    expect((await records()).slice(4)).toEqual([{ name: "drop first", value: "source" }]);
    await drag(30, 105);
    expect((await records()).slice(5)).toEqual([{ name: "drop last", value: "source" }]);
    // A drag's press reaches the page a Rune frame late. On a node the page activates on click it
    // moves no focus, so what the page focused since (here a click on the first row) stays.
    const focused = () => page.evaluate(() => window.__jg?.nativeUi?.tree().focused?.props.label);
    await page.mouse.click(30, 70);
    expect((await records()).at(-1)).toMatchObject({ name: "first", activation: { clickCount: 1 } });
    expect(await focused()).toBe("First row");
    await drag(30, 70);
    expect((await records()).at(-1)).toEqual({ name: "drop first", value: "source" });
    expect(await focused()).toBe("First row");
    await page.touchscreen.tap(30, 70);
    expect((await records()).at(-1)).toMatchObject({ name: "first", activation: { button: 0, clickCount: 1 } });
  } finally {
    await browser.close();
  }
});

test("a real touch tap hands a Rune field to the phone keyboard after native activation", async () => {
  const browser = await chromium.launch({ executablePath: findChromeExecutable(), args: browserArgs(true) });
  try {
    const page = await browser.newPage({ viewport: { width: 377, height: 812 }, hasTouch: true, isMobile: true });
    await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
    await page.goto(new URL("/field", server.url).href);
    const point = await (await page.waitForFunction(() => window.__jg?.nativeUi?.point("Offer price"), null, { timeout: 10000 })).jsonValue();
    if (!point) throw new Error("No touch point for the Rune field");
    const input = await page.context().newCDPSession(page);
    await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction(() => document.activeElement?.matches('textarea[inputmode="text"]')
      && window.__jg?.nativeUi?.tree().focused?.props.label === "Offer price", null, { timeout: 5000 });
    await page.keyboard.insertText("12.50");
    await page.waitForFunction(() => window.__jg?.nativeUi?.tree().focused?.props.value === "12.50", null, { timeout: 5000 });
    expect(await page.locator("textarea:focus").inputValue()).toBe("12.50");
  } finally {
    await browser.close();
  }
});

test("real touch targets non-modal Rune first, owns its drag, and leaves the world and modal routing intact", async () => {
  const browser = await chromium.launch({ executablePath: findChromeExecutable(), args: browserArgs(true) });
  try {
    const page = await browser.newPage({ viewport: { width: 377, height: 600 }, hasTouch: true });
    await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
    await page.goto(new URL("/pointer", server.url).href);
    type Fixture = {
      ui: { hitRegions: readonly [number, number, number, number][]; nativeRects: Map<string, [number, number, number, number]>; modal: boolean; destroy(): void };
      setModal(modal: boolean): void;
      worldEvents: string[];
      wheels: string[];
      runeEvents: { id: string; kind: string; text?: string }[];
    };
    await page.waitForFunction(() => (window as unknown as Fixture).ui?.hitRegions.length >= 2);
    const input = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", ...touchPoints: { x: number; y: number; id: number }[]) =>
      input.send("Input.dispatchTouchEvent", { type, touchPoints });
    const world = () => page.evaluate(() => (window as unknown as Fixture).worldEvents);
    const settle = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const presses = async (count: number) => {
      await page.waitForFunction(count => (window as unknown as Fixture).runeEvents.filter(event => event.kind === "press").length >= count, count, { timeout: 5000 });
      return page.evaluate(() => (window as unknown as Fixture).runeEvents.filter(event => event.kind === "press").map(event => event.id));
    };

    await page.touchscreen.tap(20, 20);
    expect(await presses(1)).toEqual(["button"]);
    expect(await world()).toEqual([]);
    await page.touchscreen.tap(200, 200);
    expect(await world()).toEqual(["pointerdown", "touchstart", "pointerup", "click"]);

    const regions = await page.evaluate(() => (window as unknown as Fixture).ui.hitRegions);
    const [x1, y1, x2, y2] = regions[1]!;
    await touch("touchStart", { x: (x1 + x2) / 2, y: (y1 + y2) / 2, id: 1 });
    await touch("touchMove", { x: x2 + 50, y: (y1 + y2) / 2, id: 1 });
    await page.waitForFunction(() => (window as unknown as Fixture).runeEvents.some(event => event.kind === "drag" && JSON.parse(event.text ?? "{}").phase === "move"));
    await touch("touchCancel");
    await page.waitForFunction(() => (window as unknown as Fixture).runeEvents.some(event => event.kind === "drag" && JSON.parse(event.text ?? "{}").cancelled));
    expect(await world()).toHaveLength(4);
    await touch("touchStart", { x: 300, y: 300, id: 1 });
    await touch("touchMove", { x: 20, y: 20, id: 1 });
    await touch("touchEnd");
    await settle();
    expect(await presses(1)).toEqual(["button"]);
    expect((await world()).slice(4)).toContain("pointerup");

    const beforeTwoTouches = (await world()).length;
    const first = { x: 20, y: 20, id: 1 };
    await touch("touchStart", first);
    await touch("touchStart", first, { x: 200, y: 200, id: 2 });
    await touch("touchCancel");
    await settle();
    expect((await world()).slice(beforeTwoTouches)).toEqual(["pointerdown", "touchstart", "pointercancel"]);
    expect(await presses(1)).toEqual(["button"]);

    const beforeMouseDrag = (await world()).length;
    await page.mouse.move(300, 300);
    await page.mouse.down();
    await page.mouse.move(20, 20, { steps: 6 });
    await page.mouse.up();
    expect((await world()).slice(beforeMouseDrag)).toContain("pointerup");
    expect(await presses(1)).toEqual(["button"]);

    const [scroll, firstChild] = await page.evaluate(() => {
      const { nativeRects } = (window as unknown as Fixture).ui;
      return [nativeRects.get("n-scroll"), nativeRects.get("n-scroll-first")];
    });
    const [sx, sy, width, height] = scroll!;
    const point = { x: sx + width / 2, y: sy + height / 2 };
    await page.mouse.move(point.x, point.y);
    await page.mouse.wheel(0, 80);
    await page.waitForFunction(before => ((window as unknown as Fixture).ui.nativeRects.get("n-scroll-last")?.[1] ?? Infinity) < before, firstChild![1] + 80, { timeout: 5000 });
    await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.dispatchEvent(new WheelEvent("wheel", {
      clientX: x, clientY: y, deltaY: 20, bubbles: true, cancelable: false,
    })), point);
    await page.mouse.move(200, 220);
    await page.mouse.wheel(0, 80);
    await page.waitForFunction(() => (window as unknown as Fixture).wheels.length > 0);
    expect(await page.evaluate(() => (window as unknown as Fixture).wheels)).toEqual(["world"]);

    await page.mouse.move(20, 20);
    await page.mouse.click(20, 20);
    expect(await presses(2)).toEqual(["button", "button"]);
    await page.mouse.down();
    await page.evaluate(() => (window as unknown as Fixture).setModal(true));
    await page.waitForFunction(() => (window as unknown as Fixture).ui.modal);
    await page.mouse.up();
    expect(await presses(3)).toEqual(["button", "button", "button"]);
    const events = await world();
    await page.touchscreen.tap(200, 200);
    await page.touchscreen.tap(20, 20);
    expect(await presses(4)).toEqual(["button", "button", "button", "button"]);
    expect(await world()).toEqual(events);
    await page.mouse.move(200, 200);
    await page.mouse.down();
    await page.evaluate(() => (window as unknown as Fixture).setModal(false));
    await page.waitForFunction(() => !(window as unknown as Fixture).ui.modal);
    await page.mouse.up();
    expect(await world()).toEqual(events);
    await page.touchscreen.tap(200, 200);
    expect((await world()).slice(events.length)).toContain("pointerup");
    await page.touchscreen.tap(20, 20);
    expect(await presses(5)).toEqual(["button", "button", "button", "button", "button"]);
    await page.evaluate(() => (window as unknown as Fixture).ui.destroy());
  } finally {
    await browser.close();
  }
});

/**
 * Rune's own notice that the browser took its GPU device away (reason "unknown": Chrome's software
 * GPU process restarting under a loaded CI runner, run 44802931142). Rune handled it as designed, and
 * this file proves Rune does not panic; the frames it drew first still have to be there.
 */
function browserLostDevice(text: string): boolean {
  return text.startsWith("The GPU device was lost (unknown:");
}

async function draws(disableWebGpu: boolean, noAdapter = false): Promise<{ errors: string[]; frames: number }> {
  // With no adapter only WebGL2 draws, so that case gets the software GL the no-WebGPU case uses:
  // on hardware ANGLE its first frame waited ~20 s on D3D compiling Rune's shaders.
  const args = noAdapter ? [...browserArgs(true), "--enable-unsafe-webgpu"] : browserArgs(disableWebGpu);
  const browser = await chromium.launch({ executablePath: findChromeExecutable(), args });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    // No WebGPU is what older Safari, Firefox and blocklisted GPUs give a visitor.
    if (disableWebGpu) await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
    // WebGPU that finds no adapter is what headless Linux CI's software WebGPU sometimes gives, and a
    // visitor whose driver the browser refuses.
    if (noAdapter) await page.addInitScript(() => { GPU.prototype.requestAdapter = () => Promise.resolve(null); });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource") && !browserLostDevice(message.text())) errors.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`); });
    await page.goto(server.url.href);
    let frames = 0;
    for (let waited = 0; waited < 15_000 && frames === 0 && errors.length === 0; waited += 250) {
      await page.waitForTimeout(250);
      frames = await page.evaluate(() => (window as unknown as { __mod?: { frames_drawn(): number } }).__mod?.frames_drawn() ?? 0);
    }
    // Unmount Rune cleanly before closing the tab so its WebGPU device is destroyed with reason
    // "destroyed" and the winit event loop exits instead of racing page teardown.
    if (errors.length === 0) {
      await page.evaluate(async () => {
        (window as unknown as { __mod?: { unmount(): void } }).__mod?.unmount();
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      });
    }
    await page.close();
    return { errors, frames };
  } finally {
    await browser.close();
  }
}

test("the Rune bundle mounts and draws a tree in the browser without panicking", async () => {
  const result = await draws(false);
  expect(result.errors).toEqual([]);
  expect(result.frames).toBeGreaterThan(0);
});

test("without WebGPU the Rune bundle still draws, through WebGL2", async () => {
  const result = await draws(true);
  expect(result.errors).toEqual([]);
  expect(result.frames).toBeGreaterThan(0);
});

// The canvas keeps the first context it is asked for, so WebGPU must not take it before it has an
// adapter, or the WebGL2 fallback finds the canvas "already in use" and nothing draws.
test("WebGPU without an adapter leaves the canvas free, and the bundle draws through WebGL2", async () => {
  const fallback = await draws(false, true);
  expect(fallback.errors).toEqual([]);
  expect(fallback.frames).toBeGreaterThan(0);
});

// On WebGL2, as a visitor without WebGPU draws: headless Linux CI's software WebGPU finds no adapter
// for a reopened device in one page once one was destroyed (run 44536132147), which says nothing
// about Rune's reopen, and a hardware GPU reopens on WebGPU (checked on Windows).
test("one shared Rune instance composites multiple z-ordered layers, removes one cleanly, and tears down + reopens", async () => {
  const browser = await chromium.launch({ executablePath: findChromeExecutable(), args: browserArgs(true) });
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
  const errors: string[] = [];
  const log: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    log.push(`${message.type()}: ${message.text()}`);
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) errors.push(message.text());
  });
  await page.goto(new URL("/two", server.url).href);
  const readState = () => (window as unknown as { __state?: { frames: number; lastRects: [string, number[]][] } }).__state;
  await page.waitForFunction(() => {
    const s = (window as unknown as { __state?: { frames: number; lastRects: [string, number[]][] } }).__state;
    return s !== undefined && s.frames > 0 && s.lastRects.some(([id]) => id === "n1") && s.lastRects.some(([id]) => id === "n2");
  });
  const bothLayers = await page.evaluate(readState);
  expect(await page.locator("canvas").count()).toBe(1);

  await page.evaluate(() => (window as unknown as { __removeLayer1(): void }).__removeLayer1());
  await page.waitForFunction(() => {
    const s = (window as unknown as { __state?: { lastRects: [string, number[]][] } }).__state;
    return s !== undefined && !s.lastRects.some(([id]) => id === "n1") && s.lastRects.some(([id]) => id === "n2");
  });

  await page.evaluate(() => (window as unknown as { __reopen(): void }).__reopen());
  // A reopen that never draws says what the page printed, not only that the wait ran out.
  const drew = await page.waitForFunction(() => {
    const s = (window as unknown as { __state?: { frames: number; lastRects: [string, number[]][] } }).__state;
    return s !== undefined && s.frames > 0 && s.lastRects.some(([id]) => id === "n3");
  }).then(() => true, () => false);
  const after = await page.evaluate(readState);
  await browser.close();
  expect(errors).toEqual([]);
  expect(drew, `the reopened instance never drew; the page printed:\n${log.join("\n")}`).toBe(true);
  expect(bothLayers!.frames).toBeGreaterThan(0);
  expect(after!.frames).toBeGreaterThan(0);
});
