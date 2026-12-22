import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { decodePng } from "../../assets/src/imageCodec";
import { computeShotMetrics } from "../../../scripts/shot-metrics";
import { creatorAppFixture, runeClick, runeFill, runeText, type CreatorAppSession } from "../../../scripts/creator-app-fixture";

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
  await runeText(page, "Save");
  await page.waitForFunction(() => document.documentElement.dataset["jgEditor"] === "1");
  expect(await page.locator("[data-game-host-sibling]").evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.position, style.padding, style.getPropertyValue("--jg-editor-spacing")];
  })).toEqual(["static", "0px", ""]);
  expect(await page.locator("[data-jg-editor-surface]").evaluate((element) => getComputedStyle(element).position)).toBe("relative");
  expect(await page.evaluate(() => window.__jg?.editorHost !== undefined)).toBe(false);
  for (let iteration = 0; iteration < 2; iteration += 1) {
    await runeClick(page, iteration === 0 ? "Start marker" : "Saved start 0");
    await runeFill(page, "Object name", `Saved start ${iteration}`);
    await runeText(page, "Unsaved changes");
    await runeClick(page, "Save");
    await page.waitForFunction((label) => JSON.parse(localStorage.getItem("creator-fixture:v1")!).documents[0].document.markers[0].label === label, `Saved start ${iteration}`);
    await runeClick(page, "Enter Play mode");
    await runeText(page, "Return to editor");
    expect(await page.locator(VIEW).count()).toBe(1);
    expect(await page.locator(RUNE_CANVAS).count()).toBeLessThanOrEqual(1);
    expect(await page.locator("canvas").count()).toBeLessThanOrEqual(2);
    if (iteration === 0) {
      await page.waitForFunction(() => Number(document.querySelector('[aria-label="Simulation seconds"]')?.textContent) > 0.1);
      // The play surface paints a loading cover over the canvas until the scene's shaders compile.
      // The simulation clock ticks behind that cover, so screenshot before it clears captures one
      // flat colour and the pixel check below reads it as a dead 3D view.
      await page.waitForFunction(() => (window as unknown as { __jg?: { loading?: unknown } }).__jg?.loading === undefined, undefined, { timeout: 90_000 });
      await mkdir(evidence, { recursive: true });
      const image = decodePng(await page.locator(VIEW).screenshot({ path: `${evidence}/play.png` }));
      const pixels = computeShotMetrics(image.width, image.height, image.data, { region: { x: 0, y: 100, width: image.width, height: image.height - 100 } });
      expect(pixels.nonblank).toBe(true);
      expect(pixels.dominantColorShare).toBeLessThan(0.97);
    }
    await page.keyboard.press("Escape");
    await runeClick(page, "Return to the editor");
    await runeClick(page, "Return to saved scenes");
    await page.getByRole("button", { name: "Edit Cloud course", exact: true }).click();
    await runeText(page, "Save");
  }
  await page.reload();
  await page.getByRole("button", { name: "Create or edit", exact: true }).click();
  await page.getByRole("button", { name: "Edit Cloud course", exact: true }).click();
  await page.getByRole("treeitem", { name: "Saved start 1" }).waitFor();
  await page.waitForFunction(() => window.__jg?.nativeUi?.point("Editor menu"));
  // After reload, SwiftShader software WebGL compiles ~16 editor shaders from scratch (~15 s locally, >30 s on 4-core CI),
  // which exceeds Playwright's default 30 s waitForFunction limit.
  await page.waitForFunction(() => window.__jg?.loading === undefined, undefined, { timeout: 90_000 });
  const canvas = page.locator(RUNE_CANVAS);
  await canvas.focus();
  const firstFocus = await canvas.getAttribute("aria-label");
  await page.keyboard.press("Shift+Tab");
  expect(await canvas.evaluate((element) => document.activeElement === element)).toBe(false);
  await page.keyboard.press("Tab");
  expect(await canvas.evaluate((element) => document.activeElement === element)).toBe(true);
  await page.keyboard.press("Tab");
  expect(await canvas.getAttribute("aria-label")).not.toBe(firstFocus);
  for (let i = 0; i < 60 && await canvas.getAttribute("aria-label") !== "Editor menu"; i += 1) {
    await page.keyboard.press("Tab");
  }
  expect(await canvas.getAttribute("aria-label")).toBe("Editor menu");
  await page.keyboard.press("Enter");
  await runeText(page, "Export scene JSON");
  await page.keyboard.press("Escape");
  await runeText(page, "Export scene JSON", false);
  await runeClick(page, "Saved start 1");
  const objectName = page.getByRole("textbox", { name: "Object name" });
  await objectName.focus();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  expect(await objectName.inputValue()).toBe("Saved start 1!");
  await runeClick(page, "Saved start 1!", "right");
  await page.getByRole("menu").waitFor();
  await page.keyboard.press("Control+k");
  await page.getByRole("menu").waitFor({ state: "hidden" });
  await page.waitForFunction(() => window.__jg?.nativeUi?.point("Search commands and objects"));
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("creator-fixture:v1")!).documents[0].document.markers[0].label === "Saved start 1!");
  await page.keyboard.press("Escape");
  await runeText(page, "Save");
  await objectName.focus();
  await page.keyboard.press("Control+k");
  await page.waitForFunction(() => window.__jg?.nativeUi?.point("Search commands and objects"));
  await page.keyboard.press("Escape");
  await runeText(page, "Save");
  expect(await objectName.evaluate((element) => document.activeElement === element)).toBe(true);
  expect(await page.evaluate(() => window.__jg?.editorHost !== undefined)).toBe(false);
  await page.locator(VIEW).waitFor({ state: "visible" });
  expect(await page.locator(VIEW).count()).toBe(1);
  expect(await page.locator(RUNE_CANVAS).count()).toBeLessThanOrEqual(1);
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: `${evidence}/editor.png` });
  await runeClick(page, "Open command palette");
  await page.keyboard.down("F2");
  try {
    await page.keyboard.press("q");
  } finally {
    await page.keyboard.up("F2");
  }
  await page.getByRole("button", { name: "Edit Cloud course", exact: true }).waitFor();
  expect(session.errors).toEqual([]);
}, 300_000);
