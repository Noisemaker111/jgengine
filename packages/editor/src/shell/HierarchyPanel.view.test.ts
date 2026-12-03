import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { buildBrowserFixture, chromeGraphicsArgs, findChromeExecutable } from "../../../../scripts/browser-lib";

type State = {
  hierarchyFixture: {
    selection(): string[];
    markers(): { id: string; label: string; parentId?: string; hidden?: boolean; materialId?: unknown }[];
    visibility(): Record<string, boolean>;
    cameras: string[];
    requests: string[];
  };
};

test("Rune hierarchy navigation, editing and parent actions preserve the authored scene", async () => {
  const script = buildBrowserFixture(resolve(import.meta.dir, "../../testFixtures/hierarchy.view.tsx"));
  const wasm = resolve(import.meta.dir, "../../../../native/wasm/jg-ui");
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/") return new Response('<!doctype html><meta charset="utf-8"><body style="background:#262b35"><script type="module" src="/fixture.js"></script>', { headers: { "content-type": "text/html" } });
      if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
      if (!path.startsWith("/jg-ui/")) return new Response(null, { status: 404 });
      const file = Bun.file(join(wasm, path.slice("/jg-ui/".length)));
      return await file.exists() ? new Response(file) : new Response(null, { status: 404 });
    },
  });
  try {
    const browser = await chromium.launch({ executablePath: findChromeExecutable(), args: ["--no-sandbox", ...chromeGraphicsArgs({ JG_CAPTURE_SOFTWARE_GL: "1" })] });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 460 } });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(() => { delete (Navigator.prototype as { gpu?: unknown }).gpu; });
      await page.goto(server.url.href);
      const point = async (label: string) => {
        try {
          const value = await (await page.waitForFunction(name => window.__jg?.nativeUi?.point(name), label)).jsonValue();
          if (value) return value;
        } catch (error) {
          const native = await page.evaluate(() => ({
            text: window.__jg?.nativeUi?.text(), stats: window.__jg?.nativeUi?.stats(),
            bridge: typeof (window as unknown as State).hierarchyFixture,
          }));
          throw new Error(`No Rune point for ${label}: ${JSON.stringify({ native, errors })}`, { cause: error });
        }
        throw new Error(`No Rune point for ${label}: ${errors.join(", ")}`);
      };
      const click = async (label: string, button: "left" | "right" = "left") => {
        const { x, y } = await point(label);
        await page.mouse.click(x, y, { button });
      };
      const drag = async (from: string, x: number, y: number) => {
        const start = await point(from);
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 6 });
        await page.mouse.up();
      };
      const marker = (id: string) => page.evaluate(id => (window as unknown as State).hierarchyFixture.markers().find(entry => entry.id === id), id);
      const selected = () => page.evaluate(() => (window as unknown as State).hierarchyFixture.selection());
      const draft = (text: string) => page.waitForFunction(value => window.__jg?.nativeUi?.tree().focused?.props.value === value, text, { timeout: 5000 });
      await click("Alpha");
      const tree = page.getByRole("tree", { name: "Scene hierarchy" });
      await tree.getByRole("treeitem", { name: "Alpha", selected: true }).waitFor();
      const modeSwitch = await point("Tree");
      await page.mouse.move(modeSwitch.x, modeSwitch.y);
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.keyboard.press("ArrowDown");
      await tree.getByRole("treeitem", { name: "Beta", selected: true }).waitFor();
      await click("Alpha");
      await page.keyboard.down("Control");
      await click("Beta");
      await page.keyboard.up("Control");
      expect(await selected()).toEqual(["alpha", "beta"]);
      await page.keyboard.press("Shift+ArrowDown");
      expect(await selected()).toEqual(["alpha", "beta", "gamma"]);
      await page.keyboard.press("End");
      expect(await selected()).toEqual(["gamma"]);
      await page.keyboard.press("Enter");
      expect(await page.evaluate(() => (window as unknown as State).hierarchyFixture.cameras.at(-1))).toBe("gamma");

      await page.keyboard.press("F2");
      await point("Rename object");
      await page.keyboard.press("Control+a");
      await page.keyboard.type("Cancelled name");
      await draft("Cancelled name");
      await page.keyboard.press("Escape");
      expect((await marker("gamma"))?.label).toBe("Gamma");
      const gamma = await point("Gamma");
      await page.mouse.dblclick(gamma.x, gamma.y);
      await point("Rename object");
      await page.keyboard.press("Control+a");
      await page.keyboard.type("Gamma Prime");
      await draft("Gamma Prime");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.markers().some(row => row.label === "Gamma Prime"));

      const renamed = await point("Gamma Prime");
      await page.mouse.dblclick(renamed.x, renamed.y);
      await point("Rename object");
      await page.keyboard.press("Control+a");
      await page.keyboard.type("Gamma Tab");
      await draft("Gamma Tab");
      await page.keyboard.press("Tab");
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.markers().some(row => row.label === "Gamma Tab"), null, { timeout: 5000 });

      const tabbed = await point("Gamma Tab");
      await page.mouse.dblclick(tabbed.x, tabbed.y);
      await point("Rename object");
      await page.keyboard.press("Control+a");
      await page.keyboard.type("Gamma Blur");
      await draft("Gamma Blur");
      await click("Search scene objects");
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.markers().some(row => row.label === "Gamma Blur"));
      await page.keyboard.type("beta");
      await page.waitForFunction(() => !window.__jg?.nativeUi?.text().includes("Alpha"));
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
      await point("Alpha");
      await click("Hide prop layer");
      expect(await page.evaluate(() => (window as unknown as State).hierarchyFixture.visibility()["prop"])).toBe(false);
      await click("Show prop layer");
      await click("Collapse prop");
      await page.waitForFunction(() => !window.__jg?.nativeUi?.text().includes("Alpha"));
      await click("Expand prop");
      await click("Hide in viewport");
      expect((await marker("alpha"))?.hidden).toBe(true);
      await click("Show in viewport");
      expect((await marker("alpha"))?.hidden).not.toBe(true);
      const materialTarget = await point("Beta");
      await page.evaluate(({ x, y }) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData("application/x-jgengine-material", "granite");
        const target = document.elementFromPoint(x, y);
        for (const type of ["dragover", "drop"]) target?.dispatchEvent(new DragEvent(type, { dataTransfer, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      }, materialTarget);
      expect((await marker("beta"))?.materialId).toBe("granite");
      await click("Tree");
      await page.waitForFunction(() => window.__jg?.nativeUi?.text().includes("Drag to reparent"));

      const alpha = await point("Alpha");
      await drag("Beta", alpha.x, alpha.y);
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.markers().find(row => row.id === "beta")?.parentId === "alpha");
      await click("Collapse children");
      await page.waitForFunction(() => !window.__jg?.nativeUi?.text().includes("Beta"));
      await click("Expand children");
      const beta = await point("Beta");
      await drag("Alpha", beta.x, beta.y);
      expect((await marker("alpha"))?.parentId).toBeUndefined();
      await drag("Beta", 90, 365);
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.markers().find(row => row.id === "beta")?.parentId === undefined);

      await click("Beta", "right");
      await click("Parent to…");
      await point("Filter parent candidates");
      await page.keyboard.type("alp");
      await page.waitForFunction(() => !window.__jg?.nativeUi?.text().includes("Gamma Blur"));
      await click("Alpha (alpha)");
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.markers().find(row => row.id === "beta")?.parentId === "alpha");

      await page.goto(new URL("?large=1", server.url).href);
      await click("Tree");
      await page.waitForFunction(() => window.__jg?.nativeUi?.text().includes("Drag to reparent"));
      const countRows = () => page.evaluate(() => {
        const root = window.__jg?.nativeUi?.tree();
        if (root === undefined) return 0;
        const pending = [root];
        let count = 0;
        for (const node of pending) {
          if (node.props.role === "treeitem") count += 1;
          pending.push(...node.children);
        }
        return count;
      });
      const projectedRows = () => page.locator('button[aria-label^="Object "]').count();
      const start = await point("Object 0001");
      expect(await countRows()).toBeGreaterThan(10);
      expect(await countRows()).toBeLessThan(35);
      expect(await projectedRows()).toBeGreaterThan(10);
      expect(await projectedRows()).toBeLessThan(35);
      await page.mouse.move(start.x, start.y);
      await page.mouse.wheel(0, 26 * 120);
      const middle = await point("Object 0125");
      expect(middle.y).toBeLessThan(425);
      expect(await countRows()).toBeLessThan(35);
      expect(await projectedRows()).toBeLessThan(35);
      await page.mouse.click(middle.x, middle.y);
      expect(await selected()).toEqual(["object-0125"]);

      await page.locator('button[aria-label="Object 0126"]').focus();
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Object 0126");
      await page.keyboard.press("ArrowUp");
      expect(await selected()).toEqual(["object-0125"]);
      await page.keyboard.press("End");
      expect(await selected()).toEqual(["object-1999"]);
      await tree.getByRole("treeitem", { name: "Object 1999", selected: true }).waitFor();
      expect(await tree.evaluate(element => {
        const id = element.getAttribute("aria-activedescendant");
        return document.activeElement === element && id !== null && document.getElementById(id)?.getAttribute("aria-label") === "Object 1999";
      })).toBe(true);
      await page.keyboard.press("ArrowUp");
      expect(await selected()).toEqual(["object-1998"]);
      await page.keyboard.press("End");
      const last = await point("Object 1999");
      expect(last.y).toBeGreaterThan(370);
      expect(await countRows()).toBeLessThan(35);
      await page.mouse.move(last.x, last.y);
      await page.mouse.down();
      await page.mouse.move(last.x - 10, last.y - 10);
      await page.mouse.wheel(0, -26 * 120);
      const destination = await point("Object 1870");
      expect(await countRows()).toBeLessThan(35);
      await page.mouse.move(destination.x, destination.y, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.markers().find(row => row.id === "object-1999")?.parentId === "object-1870");
      await click("Search scene objects");
      await page.keyboard.type("Object 0315");
      await draft("Object 0315");
      await click("Object 0315");
      await page.waitForFunction(() => (window as unknown as State).hierarchyFixture.selection()[0] === "object-0315", null, { timeout: 5000 });
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  } finally {
    server.stop(true);
  }
}, 60_000);
