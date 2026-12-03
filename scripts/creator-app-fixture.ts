// Setup shared by the two creator browser tests in packages/editor. Each test file pays
// its own copy - packing the packages, bundling the page, booting Chromium - so a
// file holds one scenario and the two halves of the old single scenario time separately.
import { mkdir, readdir, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { buildBrowserFixture, chromeGraphicsArgs, findChromeExecutable, killPid } from "./browser-lib";
import { cleanupBrowserFixture, ownBrowserProcess, type OwnedBrowserProcess } from "./browser-fixture-cleanup";
import { installPublicPackages } from "./browser-test-fixture";
import { removeDir } from "./removeDir";
import { takeRenderSlot, type RenderSlot } from "./renderSlots";

const repoRoot = resolve(import.meta.dir, "..");
const editorRoot = resolve(repoRoot, "packages/editor");

export async function runeClick(page: Page, label: string, button: "left" | "right" = "left"): Promise<void> {
  const point = await (await page.waitForFunction((name) => window.__jg?.nativeUi?.point(name), label)).jsonValue();
  if (point == null) throw new Error(`Rune control did not lay out: ${label}`);
  await page.mouse.click(point.x, point.y, { button });
}

export async function runeFill(page: Page, label: string, value: string): Promise<void> {
  await runeClick(page, label);
  await page.waitForFunction(name => {
    const focused = window.__jg?.nativeUi?.tree().focused;
    return focused?.tag === "rune-field" && focused.props.label === name &&
      document.activeElement?.matches("canvas[data-rune-live]") === true;
  }, label);
  await page.keyboard.press("Control+a");
  await page.keyboard.type(value);
  try {
    await page.waitForFunction(({ label, value }) => {
      const field = window.__jg?.nativeUi?.tree().focused;
      return field?.props.label === label && field.props.value === value;
    }, { label, value }, { timeout: 10000 });
  } catch (error) {
    const focused = await page.evaluate(() => {
      const props = window.__jg?.nativeUi?.tree().focused?.props;
      return { label: props?.label, value: props?.value };
    });
    throw new Error(`Rune input ${label} did not accept ${value}: ${JSON.stringify(focused)}`, { cause: error });
  }
  await page.keyboard.press("Tab");
}

export async function runeText(page: Page, text: string, present = true): Promise<void> {
  await page.waitForFunction(({ text, present }) => (window.__jg?.nativeUi?.text().split("\n").includes(text) ?? false) === present, { text, present });
}

export interface CreatorAppSession {
  page: Page;
  server: ReturnType<typeof Bun.serve>;
  scratch: string;
  /** Where a scenario writes its screenshots; one directory per fixture name. */
  evidence: string;
  /** Page errors the scenario asserts are empty at its end. */
  errors: string[];
  /** Resolves once the save the fixture is holding has actually reached the server. */
  heldSaveArrived(): Promise<void>;
}

export interface CreatorAppFixture {
  start(): Promise<CreatorAppSession>;
  /** Frees whatever start got to, so a start that timed out still leaves no browser or server behind. */
  stop(): Promise<void>;
}

export function creatorAppFixture(name: string): CreatorAppFixture {
  const scratch = resolve(repoRoot, ".scratch", name);
  const evidence = resolve(repoRoot, ".scratch/creator-evidence", name);
  let browser: Browser | undefined;
  let ownedBrowserProcess: OwnedBrowserProcess | undefined;
  let slot: RenderSlot | undefined;
  let server: ReturnType<typeof Bun.serve> | undefined;
  let holdNextSave = false;
  let releaseFailedSave: (() => void) | null = null;
  let heldSaveArrived: Promise<void> = Promise.resolve();
  let markHeldSaveArrived = () => {};

  async function start(): Promise<CreatorAppSession> {
    const errors: string[] = [];
    // A start past its test's time limit only reports "a hook timed out" (CI run 41662514726);
    // a step that takes over 10 s says so, so the next one names where the time went.
    let stepStart = Date.now();
    const step = (name: string): void => {
      const took = Date.now() - stepStart;
      if (took > 10_000) console.error(`creator fixture: ${name} took ${(took / 1000).toFixed(1)}s`);
      stepStart = Date.now();
    };
    await removeDir(scratch);
    await mkdir(`${scratch}/node_modules/@jgengine`, { recursive: true });
    await symlink(resolve(editorRoot, "node_modules/three"), `${scratch}/node_modules/three`, "junction");
    const store = resolve(repoRoot, "node_modules/.bun");
    const stdlib = (await readdir(store)).find((entry) => entry.startsWith("three-stdlib@"));
    if (stdlib === undefined) throw new Error("three-stdlib is unavailable");
    await symlink(`${store}/${stdlib}/node_modules/three-stdlib`, `${scratch}/node_modules/three-stdlib`, "junction");
    await symlink(resolve(editorRoot, "../navbake/node_modules/recast-navigation"), `${scratch}/node_modules/recast-navigation`, "junction");
    await installPublicPackages(scratch, ["core", "ws", "navbake", "editor"]);
    step("linking the packages");
    await Bun.write(`${scratch}/fixture.tsx`, `
    import React,{useState,useEffect} from '@jgengine/core/ui/jsx';import {createRoot} from '@jgengine/core/ui/jsx/client.view';
    import {useGameContext} from '@jgengine/core/ui/provider.view';
    import {GameHost} from '@jgengine/core/shell/GameHost.draw';
    import {defineGame} from '@jgengine/core/shell/defineGame.draw';import {createAssetCatalog} from '@jgengine/core/scene/assetCatalog';
    import {normalizeEditorLayers} from '@jgengine/core/editor/document';import {createCreatorDocumentStorage} from '@jgengine/core/editor/creatorStorage';
    import {environment,terrain} from '@jgengine/core/world/features';
    const policy={maxDocuments:2,maxBytes:12000,maxObjects:4,maxPathPoints:16,maxGridCells:0,maxTerrainVertices:0,allowedKinds:['player_spawn','prop'],allowedAssets:[]};
    const initialDocument=()=>normalizeEditorLayers({markers:[{id:'spawn',kind:'player_spawn',label:'Start marker',position:{x:0,y:0,z:0}}]});
    function ClockHud(){const ctx=useGameContext();window.simClock=ctx.time;const[time,setTime]=useState(ctx.time.now());useEffect(()=>{const timer=setInterval(()=>setTime(ctx.time.now()),50);return()=>clearInterval(timer)},[ctx]);return <output aria-label="Simulation seconds" style={{position:'absolute',top:60,left:8,color:'white'}}>{time.toFixed(6)}</output>}
    const createPlayable=document=>defineGame({name:'Creator fixture',assets:createAssetCatalog(),editorLayers:document,world:environment({terrain:terrain({bounds:{w:24,d:24},height:0,material:'grass'})}),GameUI:ClockHud,postProcessing:{enabled:false},shadows:false,graphics:{low:{renderScale:0.5},medium:{renderScale:0.5},high:{renderScale:0.5}},server:{mode:'single'},save:'none'});
    const durable=createCreatorDocumentStorage({storage:localStorage,key:'creator-fixture:v1',policy});
    // A scenario that only needs a saved scene seeds it here instead of re-driving the
    // create/rename/save clicks, which cost 20 s of browser frames per test file.
    window.seedCreator=(name,label)=>durable.save({version:1,id:crypto.randomUUID(),name,revision:0,document:normalizeEditorLayers({markers:[{id:'spawn',kind:'player_spawn',label,position:{x:0,y:0,z:0}}]})},null);
    const config={policy,initialDocument,createPlayable,storage:{...durable,save:async(...args)=>{const check=await(await fetch('/save-check')).json();if(!check.ok)throw new Error(check.error);return durable.save(...args)}}};
    const playable=createPlayable(initialDocument());const loader=()=>import('@jgengine/editor');
    function Fixture(){const[open,setOpen]=useState(false);return <>{!open&&<button onClick={()=>setOpen(true)}>Create or edit</button>}<GameHost playable={playable} editor={loader} creator={config} creatorOpen={open} onCreatorOpenChange={setOpen}/><div data-game-host-sibling="" className="relative p-2" /></>}
    createRoot(document.getElementById('root')).render(<Fixture/>);
  `);
    const script = buildBrowserFixture(`${scratch}/fixture.tsx`);
    const css = await Bun.file(resolve(editorRoot, "src/editor.css")).text();
    step("bundling the page and its CSS");
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request, held) => {
      const path = new URL(request.url).pathname;
      if (path === "/hold-next-save") {
        holdNextSave = true;
        heldSaveArrived = new Promise((arrived) => { markHeldSaveArrived = arrived; });
        return Response.json({ ok: true });
      }
      if (path === "/release-failed-save") { releaseFailedSave?.(); releaseFailedSave = null; return Response.json({ ok: true }); }
      if (path === "/save-check") {
        if (!holdNextSave) return Response.json({ ok: true });
        holdNextSave = false;
        // The scenario releases this save explicitly; fixture cleanup also drains it.
        held.timeout(request, 0);
        markHeldSaveArrived();
        return new Promise<Response>((done) => { releaseFailedSave = () => done(Response.json({ ok: false, error: "Durable quota rejected" })); });
      }
      if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
      if (path === "/fixture.css") return new Response(css, { headers: { "content-type": "text/css" } });
      if (path.startsWith("/jg-ui/")) {
        const file = Bun.file(join(repoRoot, "native/wasm/jg-ui", ...path.slice(7).split("/").filter((part) => part !== "" && part !== "..")));
        return file.size > 0 ? new Response(file) : new Response("missing", { status: 404 });
      }
      return new Response('<style>html,body,#root{height:100%;margin:0}</style><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>', { headers: { "content-type": "text/html" } });
    } });
    // The machine's limit on rendering browsers (scripts/renderSlots.ts), like every capture.
    slot = takeRenderSlot({ label: `creator-app fixture in ${process.cwd()}` });
    const launchedBrowser = await chromium.launch({ executablePath: findChromeExecutable(), headless: true, args: ["--no-sandbox", ...chromeGraphicsArgs()] });
    browser = launchedBrowser;
    const inspection = await launchedBrowser.newBrowserCDPSession();
    try {
      ownedBrowserProcess = ownBrowserProcess((await inspection.send("SystemInfo.getProcessInfo")).processInfo, async (pid) => {
        if (launchedBrowser.isConnected()) killPid(pid, true);
        await launchedBrowser.close();
      });
    } finally { await inspection.detach(); }
    step("launching Chrome");
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on("pageerror", (failure) => errors.push(failure.message));
    await page.goto(`http://127.0.0.1:${server.port}`);
    step("loading the page");
    return { page, server, scratch, evidence, errors, heldSaveArrived: () => heldSaveArrived };
  }

  async function stop(): Promise<void> {
    await cleanupBrowserFixture({
      releasePending: () => {
        const release = releaseFailedSave;
        releaseFailedSave = null;
        release?.();
      },
      ownedBrowserProcess,
      browser,
      server,
      // The killed browser can still hold a served file here for a moment on Windows.
      removeScratch: () => removeDir(scratch),
    });
    slot?.release();
  }

  return { start, stop };
}
