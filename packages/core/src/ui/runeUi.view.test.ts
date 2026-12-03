import { expect, test } from "bun:test";
import { acquireTestDom } from "../frame/testEngineHost.draw";
import { createRunePointerSurface, RuneUi, type JgUiModule } from "./runeUi.view";

function mockHost() {
  const calls: string[] = [];
  let removed = false;
  const style: Record<string, string> = {};
  const canvas = { id: "jg-ui-test", style, remove: () => { removed = true; } } as unknown as HTMLCanvasElement;
  const memory = new WebAssembly.Memory({ initial: 1 });
  const api: JgUiModule = {
    default: async () => ({ memory }),
    mount: () => calls.push("mount"),
    set_layer_spec: (id, z) => calls.push(`set_layer_spec:${id}:${z}`),
    remove_layer: (id) => calls.push(`remove_layer:${id}`),
    add_fonts: (urls) => calls.push(`add_fonts:${urls}`),
    patch_layer_native: (id) => calls.push(`patch_layer_native:${id}`),
    scroll_native_into_view: () => {},
    scroll_native_to: (id, x, y) => calls.push(`scroll_native_to:${id}:${x}:${y}`),
    focus_native: () => {},
    blur_native: () => {},
    values_changed: () => calls.push("values_changed"),
    frames_drawn: () => 1,
    unmount: () => calls.push("unmount"),
    values_ptr: () => 0,
    values_len: () => 256,
  };
  return { calls, canvas, style, memory, api, isRemoved: () => removed };
}

test("multiple concurrent layers share one canvas and host; removing one keeps the host alive until the last layer goes", () => {
  const host = mockHost();
  const under = RuneUi.createForTest(host.canvas, host.api, host.memory, 30);
  const game = RuneUi.createForTest(host.canvas, host.api, host.memory, 40);
  const over = RuneUi.createForTest(host.canvas, host.api, host.memory, 200);

  expect(under.ui.surfaceCanvas).toBe(game.ui.surfaceCanvas);
  expect(game.ui.surfaceCanvas).toBe(over.ui.surfaceCanvas);
  expect(host.style["zIndex"]).toBe("200");

  under.ui.setSpec([]);
  game.ui.setSpec([], true);
  game.ui.patchNative([{ id: "n1", field: "fill", value: "#123456" }]);
  expect(host.calls).toEqual([
    `set_layer_spec:${under.ui.layerId}:30`,
    `set_layer_spec:${game.ui.layerId}:40`,
    `patch_layer_native:${game.ui.layerId}`,
  ]);

  // Removing the top overlay layer lowers the shared canvas z-index and keeps the host alive.
  over.ui.destroy();
  expect(host.calls.at(-1)).toBe(`remove_layer:${over.ui.layerId}`);
  expect(host.style["zIndex"]).toBe("40");
  expect(host.isRemoved()).toBe(false);

  // Removing the game layer leaves the under layer live.
  game.ui.destroy();
  expect(host.calls.at(-1)).toBe(`remove_layer:${game.ui.layerId}`);
  expect(host.style["zIndex"]).toBe("30");
  expect(host.isRemoved()).toBe(false);

  // Removing the last layer unmounts Rune and removes the canvas.
  under.ui.destroy();
  expect(host.calls.at(-1)).toBe("unmount");
  expect(host.isRemoved()).toBe(true);
});

test("per-layer revisions gate nativeRects updates and shared frame modal state propagates", () => {
  const host = mockHost();
  const a = RuneUi.createForTest(host.canvas, host.api, host.memory, 30);
  const b = RuneUi.createForTest(host.canvas, host.api, host.memory, 40);
  try {
    a.ui.setSpec([]);
    b.ui.setSpec([], true);
    a.onFrame(JSON.stringify({
      revisions: [[a.ui.layerId, 1], [b.ui.layerId, 1]],
      events: [],
      regions: [[0, 0, 100, 40]],
      modal: true,
      nativeRects: [["n1", [10, 20, 80, 30]]],
    }));
    expect(a.ui.modal).toBe(true);
    expect(b.ui.modal).toBe(true);
    expect(a.ui.nativeRects.get("n1")).toEqual([10, 20, 80, 30]);
    expect(b.ui.nativeRects.get("n1")).toEqual([10, 20, 80, 30]);
    expect(b.ui.overUi(50, 20)).toBe(true);
    expect(b.ui.overUi(200, 200)).toBe(false);
  } finally {
    a.ui.destroy();
    b.ui.destroy();
  }
});

test("a scroll seek addresses the viewport, and its reports reach the Rune layer", () => {
  const host = mockHost();
  const layer = RuneUi.createForTest(host.canvas, host.api, host.memory, 40);
  try {
    const seen: unknown[] = [];
    layer.ui.on("n-viewport", event => seen.push(event.scroll));
    layer.ui.scrollNativeTo("n-viewport", 0, 1200);
    expect(host.calls.at(-1)).toBe("scroll_native_to:n-viewport:0:1200");
    layer.onFrame(JSON.stringify({
      revisions: [], regions: [], modal: false,
      events: [{ id: "n-viewport", kind: "scroll", scroll: [0, 1200, 200, 100, 200, 5000] }],
    }));
    expect(seen).toEqual([[0, 1200, 200, 100, 200, 5000]]);
  } finally {
    layer.ui.destroy();
  }
});

test("a frame for an older spec still places the nodes it drew; the current spec's frame replaces the layout", () => {
  const host = mockHost();
  const layer = RuneUi.createForTest(host.canvas, host.api, host.memory, 30);
  const frame = (revision: number, rects: [string, [number, number, number, number]][]) =>
    layer.onFrame(JSON.stringify({ revisions: [[layer.ui.layerId, revision]], events: [], regions: [], modal: false, nativeRects: rects }));
  try {
    layer.ui.setSpec([]);
    frame(1, [["old", [0, 0, 10, 10]]]);
    layer.ui.setSpec([]);
    layer.ui.setSpec([]);
    frame(2, [["pause", [100, 0, 44, 44]]]);
    expect(layer.ui.nativeRects.get("pause")).toEqual([100, 0, 44, 44]);
    expect(layer.ui.nativeRects.get("old")).toEqual([0, 0, 10, 10]);
    expect(layer.ui.overUi(5, 5)).toBe(false);
    frame(3, [["pause", [100, 0, 44, 44]]]);
    expect(layer.ui.nativeRects.has("old")).toBe(false);
    expect([...layer.ui.nativeRects.keys()]).toEqual(["pause"]);
    // A late frame for an older spec after the exact one cannot bring a removed control back.
    frame(2, [["old", [0, 0, 10, 10]]]);
    expect(layer.ui.nativeRects.has("old")).toBe(true);
    frame(3, [["pause", [100, 0, 44, 44]]]);
    expect(layer.ui.nativeRects.has("old")).toBe(false);
  } finally {
    layer.ui.destroy();
  }
});

test("the Rune bundle loads under the app base, so the site's /play/ runner finds /play/jg-ui", async () => {
  const { runeBundleUrl } = await import("./runeUi.view");
  const { setAssetBase } = await import("../assets/assetBase");
  try {
    expect(runeBundleUrl()).toBe("/jg-ui/jg_ui.js");
    setAssetBase("/play/");
    expect(runeBundleUrl()).toBe("/play/jg-ui/jg_ui.js");
    expect(runeBundleUrl("https://cdn.example/jg-ui")).toBe("https://cdn.example/jg-ui/jg_ui.js");
  } finally {
    setAssetBase("/");
  }
});

test("Rune copies pointer phases to the canvas once without creating clicks or duplicate bubbled events", async () => {
  const release = await acquireTestDom();
  const listeners = new AbortController();
  let canvas: HTMLCanvasElement | undefined;
  let pointer: ReturnType<typeof createRunePointerSurface> | undefined;
  try {
    canvas = document.body.appendChild(document.createElement("canvas"));
    pointer = createRunePointerSurface(canvas, () => "40");
    const surface = canvas.previousElementSibling as HTMLElement;
    const seen: PointerEvent[] = [];
    const bubbled: Event[] = [];
    const clicks: Event[] = [];
    for (const type of ["pointermove", "pointerdown", "pointercancel"] as const) {
      canvas.addEventListener(type, event => { seen.push(event); event.preventDefault(); });
      document.body.addEventListener(type, event => bubbled.push(event), { signal: listeners.signal });
    }
    document.body.addEventListener("click", event => clicks.push(event), { signal: listeners.signal });
    pointer.update([[10, 20, 80, 50], [60, 30, 100, 70]], false);
    expect(surface.style.clipPath).toBe('path("M10 20H80V50H10ZM60 30H100V70H60Z")');
    expect(surface.style.pointerEvents).toBe("auto");
    expect(canvas.style.pointerEvents).toBe("none");

    const move = new PointerEvent("pointermove", { pointerType: "mouse", clientX: 40, clientY: 60, pointerId: 1, bubbles: true, cancelable: true });
    const down = new PointerEvent("pointerdown", { pointerType: "touch", clientX: 42, clientY: 62, pointerId: 2, buttons: 1, bubbles: true, cancelable: true });
    const cancel = new PointerEvent("pointercancel", { pointerType: "touch", pointerId: 2, bubbles: true });
    for (const event of [move, down, cancel]) surface.dispatchEvent(event);
    expect(bubbled).toEqual([move, down, cancel]);
    expect(seen.map(({ type, pointerId, clientX, clientY, bubbles }) => [type, pointerId, clientX, clientY, bubbles])).toEqual([
      ["pointermove", 1, 40, 60, false], ["pointerdown", 2, 42, 62, false], ["pointercancel", 2, 0, 0, false],
    ]);
    expect(down.defaultPrevented).toBe(true);
    expect(clicks).toEqual([]);

    canvas.style.cssText = "left:12px;top:8px;width:360px;height:600px";
    pointer.update([], true);
    expect(surface.style.pointerEvents).toBe("none");
    expect(canvas.style.pointerEvents).toBe("auto");
    expect(canvas.style.zIndex).toBe("40");
    expect(surface.style).toMatchObject({ left: "12px", top: "8px", width: "360px", height: "600px", zIndex: "40" });
    pointer.update([], false);
    expect(surface.style.pointerEvents).toBe("none");
    expect(canvas.style.pointerEvents).toBe("none");
    pointer.destroy();
    expect(surface.isConnected).toBe(false);
  } finally {
    listeners.abort();
    pointer?.destroy();
    canvas?.remove();
    await release();
  }
});
