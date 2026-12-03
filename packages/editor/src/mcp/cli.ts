#!/usr/bin/env bun
/**
 * Headless editor control plane for agents.
 *
 * Usage:
 *   bun packages/editor/src/mcp/cli.ts --game the-robots --rpc '{"method":"scene_summary"}'
 *   bun packages/editor/src/mcp/cli.ts --game the-robots --rpc '{"method":"set_marker",...}' --save
 *   bun packages/editor/src/mcp/cli.ts --game the-robots --rpc-file payload.json
 *   bun packages/editor/src/mcp/cli.ts --game the-robots --rpc - < payload.json
 *   bun packages/editor/src/mcp/cli.ts --game the-robots --serve
 *   bun packages/editor/src/mcp/cli.ts --game the-robots --stdio
 */

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { authoredEditorDocument, decodeEditorDocument, type EditorDocument } from "@jgengine/core/editor/index";

import { createEditorHost } from "../session";
import { startEditorBridgeServerNode } from "./bridgeServer.node.ts";
import { loadGameCatalogs } from "./loadGameCatalogs.ts";
import { loadGameLayers, loadGameSceneFile } from "./loadGameLayers.ts";
import { decodeEditorBridgeRequest } from "./rpcRequest.ts";
import { loadRpcPayload, type RpcPayloadSource } from "./rpcPayload.ts";
import { runEditorMcpStdio } from "./stdioServer.ts";
import { EDITOR_MCP_TOOLS } from "./tools";

function printHelp(): void {
  console.log(`jgengine editor-mcp

  --game <id>          game id under games/ (default the-robots)
  --port <n>           HTTP bridge port (default 17373)
  --rpc '<json>'       run an RPC and exit; repeat to run several in order on one session
  --scene <file>       work on another of the game's scene documents (a map or level), e.g.
                       downtown.scene.json under games/<id>/src/ (default editor.scene.json)
  --save               after a successful --rpc/--rpc-file batch, write the session document
                       back to games/<id>/src/<scene file>
  --stdio              MCP JSON-RPC over stdin/stdout
  --tools              list MCP tool names
  --serve              keep the localhost HTTP bridge up (default when no --rpc/--rpc-file/--stdio)
`);
}

/** Parsed CLI flags for the headless editor control plane. */
export type EditorCliOptions = {
  gameId: string;
  /** The scene document under the game's `src/`; `editor.scene.json` unless `--scene` names another. */
  sceneFile: string;
  port: number;
  rpcSources: RpcPayloadSource[];
  save: boolean;
  serve: boolean;
  stdio: boolean;
};

/**
 * Parses argv into editor-mcp flags. `--rpc -` and `--rpc-file` both set a non-inline
 * {@link RpcPayloadSource} so large documents never ride a shell argument.
 * @internal
 */
export function parseEditorCliArgs(argv: string[]): EditorCliOptions {
  let gameId = "the-robots";
  let sceneFile = DEFAULT_SCENE_FILE;
  let port = 17373;
  const rpcSources: RpcPayloadSource[] = [];
  let save = false;
  let serve = true;
  let stdio = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--game") gameId = argv[++i] ?? gameId;
    else if (arg === "--scene") sceneFile = argv[++i] ?? sceneFile;
    else if (arg === "--port") port = Number(argv[++i] ?? port);
    else if (arg === "--rpc") {
      const value = argv[++i];
      if (value === undefined || value === "") {
        rpcSources.push({ kind: "inline", raw: "" });
      } else if (value === "-") {
        rpcSources.push({ kind: "stdin" });
      } else {
        rpcSources.push({ kind: "inline", raw: value });
      }
      serve = false;
    } else if (arg === "--rpc-file") {
      const path = argv[++i];
      rpcSources.push({ kind: "file", path: path ?? "" });
      serve = false;
    } else if (arg === "--save") {
      save = true;
    } else if (arg === "--stdio") {
      stdio = true;
      serve = false;
    } else if (arg === "--serve") serve = true;
  }

  return { gameId, sceneFile, port, rpcSources, save, serve, stdio };
}

/** The scene document a game ships by default. */
export const DEFAULT_SCENE_FILE = "editor.scene.json";

/** Whether a `--scene` value names a scene document file directly under the game's `src/`. @internal */
export function validSceneFile(file: string): boolean {
  return /^[A-Za-z0-9_-]+(\.scene)?\.json$/.test(file) && file.endsWith(".scene.json");
}

/** Result of a `--save` write-back: the path written and how many derived entries it left out, or why nothing was written. */
export type SaveSceneResult = { ok: true; saved: string; derivedSkipped: number } | { ok: false; error: string };

/**
 * Writes a session document to `<gamesRoot>/<gameId>/src/editor.scene.json` in the exact format
 * the dev-server save endpoint uses (2-space JSON + trailing newline), so headless `--save` and
 * the GUI's Ctrl+S round-trip identically. Refuses invalid documents before writing or inventing a game directory.
 * @internal
 */
export function saveSceneDocument(gameId: string, document: EditorDocument, gamesRoot?: string, sceneFile: string = DEFAULT_SCENE_FILE): SaveSceneResult {
  if (!validSceneFile(sceneFile)) return { ok: false, error: `--save: "${sceneFile}" is not a scene document file name (want <name>.scene.json)` };
  const root = gamesRoot ?? fileURLToPath(new URL("../../../../games/", import.meta.url));
  const srcDir = join(root, gameId, "src");
  if (!existsSync(srcDir)) return { ok: false, error: `--save: no src directory for game "${gameId}" at ${srcDir}` };
  const decoded = decodeEditorDocument(document);
  if (!decoded.ok) {
    return { ok: false, error: `--save: invalid editor document: ${decoded.errors.map((error) => `${error.path} ${error.message}`).join("; ")}` };
  }
  const path = join(srcDir, sceneFile);
  const authored = authoredEditorDocument(decoded.document);
  writeFileSync(path, `${JSON.stringify(authored.document, null, 2)}\n`);
  return { ok: true, saved: path, derivedSkipped: authored.derivedSkipped };
}

/**
 * The game's catalogs seed every editor session, but a non-default scene (a map) never owns them: the
 * game reads every table from `editor.scene.json`. A `--scene` save keeps the map file's own catalogs,
 * and refuses a batch that edited the seeded tables, since that edit would land where nothing reads it.
 * @internal
 */
export function keepSceneCatalogs(document: EditorDocument, seeded: EditorDocument["catalogs"], own: EditorDocument["catalogs"]): SceneCatalogsResult {
  if (JSON.stringify(document.catalogs) !== JSON.stringify(seeded)) {
    return { ok: false, error: `--save: catalogs live in ${DEFAULT_SCENE_FILE}; edit them there, not in another scene` };
  }
  return { ok: true, document: { ...document, catalogs: own } };
}

/** What {@link keepSceneCatalogs} hands `--save`: the map document to write, or why nothing is written. */
export type SceneCatalogsResult = { ok: true; document: EditorDocument } | { ok: false; error: string };

async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    return 0;
  }
  if (argv.includes("--tools")) {
    for (const tool of EDITOR_MCP_TOOLS) {
      console.log(`${tool.name}\t${tool.description}`);
    }
    return 0;
  }

  const { gameId, sceneFile, port, rpcSources, save, serve, stdio } = parseEditorCliArgs(argv);
  if (!validSceneFile(sceneFile)) {
    console.error(`--scene: "${sceneFile}" is not a scene document file name (want <name>.scene.json)`);
    return 1;
  }

  if (save && rpcSources.length === 0) {
    console.error("--save applies to a --rpc/--rpc-file batch; nothing to persist without one");
    return 1;
  }

  if (stdio) {
    await runEditorMcpStdio({ gameId });
    return 0;
  }

  const [layers, catalogs] = await Promise.all([
    sceneFile === DEFAULT_SCENE_FILE ? loadGameLayers(gameId) : loadGameSceneFile(gameId, sceneFile),
    loadGameCatalogs(gameId),
  ]);
  if (!layers.ok) {
    console.error(
      `invalid editorLayers for ${gameId}: ${layers.errors.map((e) => `${e.path} ${e.message}`).join("; ")}`,
    );
    return 1;
  }
  if (!catalogs.ok) {
    console.error(`invalid editorCatalogs for ${gameId}: ${catalogs.errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);
    return 1;
  }
  const { session, api, dispose } = createEditorHost({
    gameId: gameId,
    layers: layers.document,
    catalogs: catalogs.catalogs,
  });

  const seededCatalogs = session.getState().document.catalogs;

  if (rpcSources.length > 0) {
    for (const rpcSource of rpcSources) {
      const payload = await loadRpcPayload(rpcSource);
      if (!payload.ok) {
        console.error(payload.error);
        dispose();
        return 1;
      }
      const decoded = decodeEditorBridgeRequest(payload.value);
      if (!decoded.ok) {
        console.log(
          JSON.stringify(
            { ok: false, error: decoded.errors.map((e) => `${e.path} ${e.message}`).join("; ") },
            null,
            2,
          ),
        );
        dispose();
        return 1;
      }
      const response = api.handle(decoded.request);
      console.log(JSON.stringify(response, null, 2));
      if (!response.ok) {
        dispose();
        return 1;
      }
    }
    if (save) {
      const edited = session.getState().document;
      const kept = sceneFile === DEFAULT_SCENE_FILE ? { ok: true as const, document: edited } : keepSceneCatalogs(edited, seededCatalogs, layers.document.catalogs);
      const result = kept.ok ? saveSceneDocument(gameId, kept.document, undefined, sceneFile) : kept;
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) {
        dispose();
        return 1;
      }
    }
    dispose();
    return 0;
  }

  if (serve) {
    const server = startEditorBridgeServerNode({ host: api, port });
    console.log(`editor bridge for ${gameId} at ${server.url}`);
    console.log(`POST ${server.url}/rpc  body: {"method":"scene_summary"}`);
    console.log("tools:", EDITOR_MCP_TOOLS.map((tool) => tool.name).join(", "));
    await new Promise(() => undefined);
  }

  dispose();
  return 0;
}

if (import.meta.main) {
  void main(process.argv.slice(2)).then((code) => process.exit(code));
}
