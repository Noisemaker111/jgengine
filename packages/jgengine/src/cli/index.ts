#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { bunExecutable } from "../bunExecutable";
import { runCreate } from "../create";
import { runHas } from "../find/has";
import { runFind } from "../find/runFind";
import { renderRecipe, renderRecipeList } from "../recipes";
import { runDeploy } from "../deploy";
import { runDesktop } from "../desktop";
import { runDev } from "../dev";
import { runDoctor } from "../doctor";
import { runHarness } from "../harness";
import { cliVersion, findUp, pickPackageManager, readPackageJson, sdkVersion } from "../pkg";
import { runSkills } from "../skills";
import { runningCli, staleCliWarnings } from "../staleCli";
import { runSync } from "../sync";
import { editorScaffold } from "../templates";

const ENGINE_PACKAGES = ["core", "ws", "sql", "convex", "cloudflare", "node", "assets", "editor"];

const HELP = `jgengine ${cliVersion()} — agent-side CLI for the JGengine TypeScript game SDK
Packages: ${ENGINE_PACKAGES.map((name) => `@jgengine/${name}`).join(", ")}.
docs: https://jgengine.com · source: https://github.com/Noisemaker111/jgengine

HUMAN INTERFACE (what people say to you — not a shell they must run):
  Make a game that ... with jgengine

AGENT RESPONSE (you run these; do not dump this as homework for the user):
  npx jgengine create "Game Name" --template 3d   # scaffold + install skills into the project
  cd Game-Name
  # intake → foundation + only needed domains → build (see jgengine skill)

The game is its own project on the npm packages. NEVER clone the jgengine
GitHub repo to build a game, and NEVER copy code/assets/content from its
games/* directory — those are private in-repo test games, not templates.

usage: jgengine <command> [...args]

  create "<Game Name>"  scaffold playable base + install agent skills into the project
                        --template 3d|2d|builder (default 3d); writes jgengine.json, the game's config
                        --from-scene <folder> promotes an authored editor.scene.json into the game
                        --player/--ground/--scene pick the starting look · create --help for all flags
  sync [dir...]         bring a game, or a workspace root and its games, to this engine and to each
                        game's jgengine.json: @jgengine deps and catalogs, template files, capability
                        answers (monorepo); prints the release notes crossed · --check changes nothing
  desktop [dir]         ship a Windows NSIS installer (local project or --url https://…)
                        [--url] [--name] [--id] [--version] [--icon] [--out] [--dry-run]
                        [--allow-remote] (required for --url hosts outside jgengine.com)
  editor [dir]          open the standalone 3D scene editor on a folder (default cwd) —
                        loads its editor.scene.json + models, Ctrl+S writes back
                        [--assets <dir>] [--port <n>] [--out <workspace-dir>] [--pm bun|npm|pnpm]
  shoot [...]           screenshot the current game (WebGL-safe, headless) to shots/shot.png —
                        boots this project's dev server, waits for an honest frame, captures.
                        [--device desktop|mobile|mobile-landscape] [--out <path>] [--url <page>]
                        [--settle <ms>] [--timeout <s>] · needs Chrome/Chromium (CHROME_PATH) · --help
  drive [...]           play/test the current game headlessly — ordered --click/--click-at/--key/--wait/--shot
                        steps, --rpc '{"method":"agent_status"}', and --playtest --strict for a
                        softlock verdict. Same boot + capture engine as shoot. --help for all flags
  find <words>          where a concept lives: its home folder in each layer (core model, shell
                        draw, react view, editor author) with files and exports, plus the shipped
                        capabilities, imports and assets for it. Reach for this before hand-rolling.
                        [--json] [--limit 1..100]; --text <regex> for a plain ripgrep search
  has <feature> ...     does the engine already ship these features? one JSON answer for all
                        (verdict covered|partial|gap, engine folders, capabilities and imports)
  recipe [name]         print a vetted wired composition (imports + snippet); no name lists them
  skills -p | -g        re-install skills (recovery only — create already installs them)
  doctor [dir]          diagnose version skew, missing peers, unstyled HUD, prototype look, shape drift
                       --workspace [--json]: root + declared owners' installed SDK identities only
  dev [dir]             run the project's Vite dev server with hot reload; [--port <n>]
                        --share opens a temporary public HTTPS link with no account
  deploy --preview      build the game and upload static files to its dedicated Cloudflare Pages preview
  assets [...]          @jgengine/assets CLI: list, search, pull CC0 packs
  editor-mcp [...]      scene editor agent bridge (document RPC / localhost server)
  suite <game|all>      game suite score (monorepo): runs the game's headless proofs in bun test, then
                        proven / required by area, failing, cut with reasons, missing. [--no-run] [--markdown]
                        --genres <a,b>: the entries those genres require, to plan a proof for each
  plants <verb> [id...] plant species library (monorepo): import field data, fit, write records, report
  versions              CLI + installed @jgengine/* versions
  help                  this map
`;

function runRecipe(argv: string[]): number {
  const name = argv.find((arg) => !arg.startsWith("-"));
  if (name === undefined) {
    console.log("jgengine recipes — copy-paste wired compositions (intent → imports + snippet):\n");
    console.log(renderRecipeList());
    console.log("\nprint one: npx jgengine recipe <name>");
    return 0;
  }
  const code = renderRecipe(name);
  if (code === null) {
    console.error(`unknown recipe: ${name}\n`);
    console.error(renderRecipeList());
    return 1;
  }
  console.log(code);
  return 0;
}

function runVersions(): number {
  console.log(`jgengine ${cliVersion()}`);
  const projectDir = findUp(process.cwd(), (dir) => existsSync(join(dir, "package.json")));
  if (projectDir === null) return 0;
  const pkg = readPackageJson(join(projectDir, "package.json"));
  const declared = Object.entries({ ...pkg?.dependencies, ...pkg?.devDependencies }).filter(([name]) =>
    name.startsWith("@jgengine/"),
  );
  for (const [name, range] of declared) {
    const installed = readPackageJson(join(projectDir, "node_modules", name, "package.json"))?.version;
    console.log(`  ${name}  declared ${range}  installed ${installed ?? "(not installed — run install)"}`);
  }
  if (declared.length === 0) console.log("  no @jgengine/* dependencies in the nearest package.json");
  return 0;
}

function runAssets(argv: string[]): number {
  const require = createRequire(import.meta.url);
  let cliPath: string;
  try {
    cliPath = require.resolve("@jgengine/assets/cli/pull");
  } catch {
    console.error("error: @jgengine/assets is not resolvable from the jgengine CLI installation");
    return 1;
  }
  const result = spawnSync(process.execPath, [cliPath, ...argv], { stdio: "inherit" });
  return result.status ?? 1;
}

function runEditor(argv: string[]): number {
  const usage = "usage: jgengine editor [dir] [--assets <dir>] [--port <n>] [--out <workspace-dir>] [--pm bun|npm|pnpm]";
  const positional: string[] = [];
  let assetsDir: string | undefined;
  let port: string | undefined;
  let outDir: string | undefined;
  let pmFlag: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--help" || arg === "-h") { console.log(usage); return 0; }
    if (["--assets", "--port", "--out", "--pm"].includes(arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("-")) { console.error(`error: ${arg} needs a value\n${usage}`); return 1; }
      if (arg === "--assets") assetsDir = value;
      else if (arg === "--port") port = value;
      else if (arg === "--out") outDir = value;
      else pmFlag = value;
    } else if (arg.startsWith("-")) { console.error(`error: unknown option ${arg}\n${usage}`); return 1; }
    else positional.push(arg);
  }
  if (positional.length > 1 || (pmFlag !== undefined && !["bun", "npm", "pnpm"].includes(pmFlag)) ||
      (port !== undefined && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535))) {
    console.error(`error: invalid editor arguments\n${usage}`);
    return 1;
  }

  const targetDir = resolve(positional[0] ?? ".");
  if (!existsSync(targetDir)) {
    console.error(`error: folder not found: ${targetDir}`);
    return 1;
  }
  const workspace = resolve(outDir ?? join(targetDir, ".jgengine-editor"));
  const pm = pickPackageManager(pmFlag);

  for (const file of editorScaffold(sdkVersion())) {
    const dest = join(workspace, file.path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, file.contents);
  }

  if (!existsSync(join(workspace, "node_modules"))) {
    console.error("jgengine editor: installing the editor workspace (first run only)…");
    const install = spawnSync(pm, ["install"], { cwd: workspace, stdio: "inherit", shell: process.platform === "win32" });
    if ((install.status ?? 1) !== 0) {
      console.error(`error: workspace install failed — is \`${pm}\` on PATH? (retry with --pm npm or --pm pnpm)`);
      return install.status ?? 1;
    }
  }

  console.error(`jgengine editor: authoring ${targetDir} — Ctrl+S saves editor.scene.json`);
  const env = {
    ...process.env,
    JG_EDITOR_DIR: targetDir,
    ...(assetsDir === undefined ? {} : { JG_EDITOR_ASSETS: resolve(assetsDir) }),
  };
  const devArgs = ["run", "dev", ...(port === undefined ? [] : ["--", "--port", port])];
  const result = spawnSync(pm, devArgs, { cwd: workspace, stdio: "inherit", env, shell: process.platform === "win32" });
  return result.status ?? 1;
}

function runPlants(argv: string[]): number {
  const here = dirname(fileURLToPath(import.meta.url));
  const monorepoCli = join(here, "..", "..", "..", "..", "scripts", "species-import", "plantsCommand.ts");
  if (!existsSync(monorepoCli)) {
    console.error("error: the plants CLI fits the engine's species library and runs only inside the jgengine monorepo.");
    return 1;
  }
  return spawnSync(bunExecutable(), [monorepoCli, ...argv], { stdio: "inherit" }).status ?? 1;
}

function runSuite(argv: string[]): number {
  const here = dirname(fileURLToPath(import.meta.url));
  const monorepoCli = join(here, "..", "..", "..", "..", "scripts", "game-suite.ts");
  if (!existsSync(monorepoCli)) {
    console.error("error: the suite command runs the in-repo games' proofs and runs only inside the jgengine monorepo.");
    return 1;
  }
  return spawnSync(bunExecutable(), [monorepoCli, ...argv], { stdio: "inherit" }).status ?? 1;
}

function runEditorMcp(argv: string[]): number {
  const here = dirname(fileURLToPath(import.meta.url));
  const monorepoCli = join(here, "..", "..", "..", "editor", "src", "mcp", "cli.ts");
  if (existsSync(monorepoCli)) {
    const result = spawnSync(bunExecutable(), [monorepoCli, ...argv], { stdio: "inherit" });
    return result.status ?? 1;
  }
  console.error(
    [
      "error: the editor-mcp CLI runs only inside the jgengine monorepo.",
      "In a game project, run editor verbs on the live page instead:",
      `  bun run drive -- --rpc '{"method":"editor_summon"}' --rpc '{"method":"scene_summary"}' --rpc '{"method":"save_scene"}'`,
    ].join("\n"),
  );
  return 1;
}

const [command, ...rest] = process.argv.slice(2);
if (command !== undefined && !["help", "--help", "-h", "--version", "-v"].includes(command)) {
  const running = runningCli(dirname(fileURLToPath(import.meta.url)), cliVersion(), sdkVersion());
  for (const warning of staleCliWarnings(process.cwd(), running)) console.error(`jgengine: warning — ${warning}`);
}

switch (command) {
  case "create":
    process.exit(await runCreate(rest));
    break;
  case "sync":
    process.exit(await runSync(rest));
    break;
  case "find":
    process.exit(await runFind(rest));
    break;
  case "has":
    process.exit(runHas(rest));
    break;
  case "recipe":
    process.exit(runRecipe(rest));
    break;
  case "desktop":
    runDesktop(rest);
    break;
  case "doctor":
    process.exitCode = runDoctor(rest);
    break;
  case "dev":
    process.exit(await runDev(rest));
    break;
  case "deploy":
    process.exit(await runDeploy(rest));
    break;
  case "skills":
    process.exit(runSkills(rest));
    break;
  case "assets":
    process.exit(runAssets(rest));
    break;
  case "editor":
    process.exit(runEditor(rest));
    break;
  case "editor-mcp":
    process.exit(runEditorMcp(rest));
    break;
  case "plants":
    process.exit(runPlants(rest));
    break;
  case "suite":
    process.exit(runSuite(rest));
    break;
  case "shoot":
    process.exit(runHarness("shoot", rest));
    break;
  case "drive":
    process.exit(runHarness("drive", rest));
    break;
  case "versions":
    process.exit(runVersions());
    break;
  case "--version":
  case "-v":
    console.log(cliVersion());
    break;
  case undefined:
  case "help":
  case "--help":
  case "-h":
    console.log(HELP);
    break;
  default:
    console.error(`unknown command: ${command}\n`);
    console.log(HELP);
    process.exit(1);
}
