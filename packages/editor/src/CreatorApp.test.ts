import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { decodePng } from "../../assets/src/imageCodec";
import { computeShotMetrics } from "../../../scripts/shot-metrics";
import { creatorAppFixture, type CreatorAppSession } from "../../../scripts/creator-app-fixture";

setDefaultTimeout(30_000);

const fixture = creatorAppFixture("creator-app-chain");
let session: CreatorAppSession;

beforeAll(async () => {
  session = await fixture.start();
}, 60000);

afterAll(() => fixture.stop());

// The game's 3D view; Rune composites all UI and loading layers onto one shared canvas.
const VIEW = "canvas:not([data-rune-live])";
const RUNE_CANVAS = "canvas[data-rune-live]";

test("production menu mounts the actual editor and repeats save/play/return/reopen across reload", async () => {
  const { page, evidence } = session;
  await page.getByRole("button", { name: "Create or edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Scene name" }).fill("Cloud course");
  await page.getByRole("button", { name: "Create scene", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.documentElement.dataset["jgEditor"] === "1");
  expect(await page.locator("[data-game-host-sibling]").evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.position, style.padding, style.getPropertyValue("--jg-editor-spacing")];
  })).toEqual(["static", "0px", ""]);
  expect(await page.locator("[data-jg-editor-surface]").evaluate((element) => getComputedStyle(element).position)).toBe("relative");
  expect(await page.evaluate(() => window.__jg?.editorHost !== undefined)).toBe(false);
  for (let iteration = 0; iteration < 2; iteration += 1) {
    await page.getByRole("treeitem").filter({ hasText: iteration === 0 ? "Start marker" : "Saved start 0" }).last().getByRole("button").first().click();
    await page.getByRole("textbox", { name: "Object name" }).fill(`Saved start ${iteration}`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction((label) => JSON.parse(localStorage.getItem("creator-fixture:v1")!).documents[0].document.markers[0].label === label, `Saved start ${iteration}`);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.getByRole("button", { name: "Return to editor", exact: true }).waitFor();
    expect(await page.locator(VIEW).count()).toBe(1);
    expect(await page.locator(RUNE_CANVAS).count()).toBeLessThanOrEqual(1);
    expect(await page.locator("canvas").count()).toBeLessThanOrEqual(2);
    if (iteration === 0) {
      await page.waitForFunction(() => Number(document.querySelector('[aria-label="Simulation seconds"]')?.textContent) > 0.1);
      // The play surface paints a loading cover over the canvas until the scene's shaders compile.
      // The simulation clock ticks behind that cover, so screenshot before it clears captures one
      // flat colour and the pixel check below reads it as a dead 3D view.
      await page.waitForFunction(() => (window as unknown as { __jg?: { loading?: unknown } }).__jg?.loading === undefined, undefined, { timeout: 20000 });
      await mkdir(evidence, { recursive: true });
      const image = decodePng(await page.locator(VIEW).screenshot({ path: `${evidence}/play.png` }));
      const pixels = computeShotMetrics(image.width, image.height, image.data, { region: { x: 0, y: 100, width: image.width, height: image.height - 100 } });
      expect(pixels.nonblank).toBe(true);
      expect(pixels.dominantColorShare).toBeLessThan(0.97);
    }
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Return to editor", exact: true }).click();
    await page.getByRole("button", { name: "Return to saved scenes", exact: true }).click();
    await page.getByRole("button", { name: "Edit Cloud course", exact: true }).click();
    await page.getByRole("button", { name: "Save", exact: true }).waitFor();
  }
  await page.reload();
  await page.getByRole("button", { name: "Create or edit", exact: true }).click();
  await page.getByRole("button", { name: "Edit Cloud course", exact: true }).click();
  await page.getByRole("treeitem").filter({ hasText: "Saved start 1" }).waitFor();
  expect(await page.evaluate(() => window.__jg?.editorHost !== undefined)).toBe(false);
  await page.locator(VIEW).waitFor({ state: "visible" });
  expect(await page.locator(VIEW).count()).toBe(1);
  expect(await page.locator(RUNE_CANVAS).count()).toBeLessThanOrEqual(1);
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: `${evidence}/editor.png` });
  expect(session.errors).toEqual([]);
}, 180000);
