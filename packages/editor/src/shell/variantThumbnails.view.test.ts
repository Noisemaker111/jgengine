import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { buildBrowserFixture, chromeGraphicsArgs, findChromeExecutable } from "../../../../scripts/browser-lib";
import { takeRenderSlot } from "../../../../scripts/renderSlots";

type Fixture = { variantFixture: { frames: (readonly string[] | null)[]; release: () => void } };

test("a late preview mesh repaints its detached thumbnail without a reroll", async () => {
  const script = buildBrowserFixture(resolve(import.meta.dir, "../../testFixtures/variantThumbnails.view.tsx"));
  const slot = takeRenderSlot({ label: "Rune variant thumbnails" });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request =>
    new URL(request.url).pathname === "/fixture.js"
      ? new Response(script, { headers: { "content-type": "text/javascript" } })
      : new Response('<!doctype html><body><script type="module" src="/fixture.js"></script>', { headers: { "content-type": "text/html" } }),
  });
  try {
    const browser = await chromium.launch({ executablePath: findChromeExecutable(), args: ["--no-sandbox", ...chromeGraphicsArgs()] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url.href);
      const before = await (await page.waitForFunction(() => (window as unknown as Fixture).variantFixture?.frames[0])).jsonValue();
      expect(before?.[0]).toMatch(/^data:image\/jpeg;base64,/);
      expect(before?.[1]).toMatch(/^data:image\/jpeg;base64,/);
      await page.evaluate(() => (window as unknown as Fixture).variantFixture.release());
      const after = await (await page.waitForFunction(previous => {
        const latest = (window as unknown as Fixture).variantFixture.frames.at(-1);
        return latest !== null && latest?.[0] !== previous ? latest : false;
      }, before?.[0])).jsonValue();
      expect(after && after[0]).toMatch(/^data:image\/jpeg;base64,/);
      expect(after && after[1]).toBe(before?.[1]);
      expect(await page.locator("canvas").count()).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  } finally {
    slot.release();
    server.stop(true);
  }
}, 60_000);
