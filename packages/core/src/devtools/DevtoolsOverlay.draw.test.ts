import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import type { Browser } from "playwright-core";

import { buildBrowserFixture } from "../../../../scripts/browser-lib";
import { sharedChromium } from "../../../../scripts/sharedChromium";

const scratch = resolve(import.meta.dir, "../../../../.scratch/devtools-overlay-test");
let server: ReturnType<typeof Bun.serve>;
let browser: Browser;

beforeAll(async () => {
  await mkdir(scratch, { recursive: true });
  const entry = resolve(scratch, "fixture.tsx");
  await Bun.write(entry, `
    import React, { useEffect, useState } from "@jgengine/core/ui/jsx";
    import { createRoot } from "@jgengine/core/ui/jsx/client.view";
    import { DevtoolsOverlay } from "@jgengine/core/devtools/DevtoolsOverlay.draw";
    import { devtools } from "@jgengine/core/devtools/devtools";
    import { createShellKeyHandlers } from "@jgengine/core/shell/ShellChrome.draw";

    const ctx = { subscribe: () => () => {}, version: () => 0 };
    const playable = { game: { name: "Fixture", input: { move: ["KeyW"] } } };
    const noop = () => {};
    for (let i = 0; i < 48; i++) devtools.logs.push("log", "Sample log " + i);

    function Fixture() {
      const [open, setDevtoolsOpen] = useState(false);
      useEffect(() => {
        const keys = createShellKeyHandlers({
          f2HeldRef: { current: false },
          tracker: { handleDown: noop, handleUp: noop, reset: noop },
          devtoolsEnabled: true,
          setDevtoolsOpen,
          controlsActive: () => false,
        });
        window.addEventListener("keydown", keys.onKeyDown);
        window.addEventListener("keyup", keys.onKeyUp);
        return () => {
          window.removeEventListener("keydown", keys.onKeyDown);
          window.removeEventListener("keyup", keys.onKeyUp);
        };
      }, []);
      return <div style={{ position: "fixed", inset: 0, pointerEvents: "none" }}>
        <DevtoolsOverlay open={open} ctx={ctx} playable={playable} multiplayer={null} />
      </div>;
    }
    createRoot(document.getElementById("root")).render(<Fixture />);
  `);
  const script = buildBrowserFixture(entry);
  const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>';
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => new URL(request.url).pathname === "/fixture.js"
      ? new Response(script, { headers: { "Content-Type": "text/javascript" } })
      : new Response(html, { headers: { "Content-Type": "text/html" } }),
  });
  browser = await sharedChromium();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.stop(true);
  await rm(scratch, { recursive: true, force: true });
});

test("F2+D opens positioned, interactive, scrollable devtools without host CSS", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 360 } });
  try {
    await page.goto(`http://127.0.0.1:${server.port}`);
    await page.keyboard.press("F2+d");
    const overlay = page.locator(".jg-devtools-overlay");
    await overlay.waitFor();
    expect(await overlay.boundingBox()).toMatchObject({ x: 16, y: 16, width: 288 });
    expect(await overlay.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.position, style.pointerEvents, style.zIndex, style.backgroundColor];
    })).toEqual(["absolute", "auto", "50", "rgba(12, 14, 18, 0.95)"]);
    expect(await page.getByRole("button", { name: "Perf" }).getAttribute("aria-pressed")).toBe("true");

    await page.getByRole("button", { name: "Keys" }).click();
    await overlay.getByText("move", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Col" }).click();
    await page.getByRole("button", { name: "All on" }).click();
    expect(await page.getByRole("checkbox", { name: "Damage hitboxes" }).isChecked()).toBe(true);
    await page.getByRole("button", { name: "All off" }).click();

    await page.getByRole("button", { name: "Logs" }).click();
    const logs = overlay.getByText("Sample log 0", { exact: false }).first().locator("..");
    expect(await logs.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return getComputedStyle(el).overflowY === "auto" && el.scrollTop > 0;
    })).toBe(true);
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await overlay.getByText("No logs captured yet.").waitFor();
    await page.keyboard.press("F2+d");
    await overlay.waitFor({ state: "detached" });
  } finally {
    await page.close();
  }
}, 30_000);
