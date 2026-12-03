import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createEmptyEditorDocument, normalizeEditorLayers, withDerivedEditorLayers, type EditorEnvironment } from "@jgengine/core/editor/index";

import { keepSceneCatalogs, parseEditorCliArgs, saveSceneDocument, validSceneFile } from "./cli";

const cliEntry = join(import.meta.dir, "cli.ts");
const repoRoot = join(import.meta.dir, "../../../..");

function buildLargeImportRpc(objectCount: number): { method: "import_document"; json: string } {
  const markers = Array.from({ length: objectCount }, (_, i) => ({
    id: `obj_${i}`,
    kind: "prop",
    position: { x: i % 40, y: 0, z: Math.floor(i / 40) },
    label: `Object ${i}`,
  }));
  const document = {
    version: 1,
    markers,
    volumes: [],
    paths: [],
    annotations: [],
  };
  return { method: "import_document", json: JSON.stringify(document) };
}

async function runCli(args: string[], stdin?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["bun", cliEntry, ...args], {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdin === undefined ? "ignore" : "pipe",
  });
  if (stdin !== undefined && proc.stdin) {
    proc.stdin.write(stdin);
    proc.stdin.end();
  }
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

describe("parseEditorCliArgs", () => {
  test("inline --rpc keeps the JSON string", () => {
    const opts = parseEditorCliArgs(["--game", "demo", "--rpc", '{"method":"scene_summary"}']);
    expect(opts.gameId).toBe("demo");
    expect(opts.serve).toBe(false);
    expect(opts.rpcSources).toEqual([{ kind: "inline", raw: '{"method":"scene_summary"}' }]);
  });

  test("--rpc - selects stdin", () => {
    const opts = parseEditorCliArgs(["--rpc", "-"]);
    expect(opts.rpcSources).toEqual([{ kind: "stdin" }]);
    expect(opts.serve).toBe(false);
  });

  test("--rpc-file selects a file source", () => {
    const opts = parseEditorCliArgs(["--rpc-file", "payload.json"]);
    expect(opts.rpcSources).toEqual([{ kind: "file", path: "payload.json" }]);
    expect(opts.serve).toBe(false);
  });

  test("repeated --rpc flags are kept in order", () => {
    const opts = parseEditorCliArgs([
      "--rpc",
      '{"method":"scene_summary"}',
      "--rpc",
      '{"method":"scene_apply"}',
      "--rpc-file",
      "payload.json",
    ]);
    expect(opts.rpcSources).toEqual([
      { kind: "inline", raw: '{"method":"scene_summary"}' },
      { kind: "inline", raw: '{"method":"scene_apply"}' },
      { kind: "file", path: "payload.json" },
    ]);
    expect(opts.serve).toBe(false);
  });

  test("--save is off by default and set by the flag", () => {
    expect(parseEditorCliArgs(["--rpc", '{"method":"scene_summary"}']).save).toBe(false);
    expect(parseEditorCliArgs(["--rpc", '{"method":"scene_summary"}', "--save"]).save).toBe(true);
  });
});

describe("--scene: a game's other scene documents", () => {
  test("parses the scene file, defaults to editor.scene.json, and refuses anything but a sibling *.scene.json", () => {
    expect(parseEditorCliArgs(["--game", "demo"]).sceneFile).toBe("editor.scene.json");
    expect(parseEditorCliArgs(["--game", "demo", "--scene", "downtown.scene.json"]).sceneFile).toBe("downtown.scene.json");
    expect(validSceneFile("downtown.scene.json")).toBe(true);
    expect(validSceneFile("../other/editor.scene.json")).toBe(false);
    expect(validSceneFile("notes.json")).toBe(false);
  });

  test("saves into the named scene file and leaves the default scene alone", () => {
    const root = mkdtempSync(join(tmpdir(), "editor-cli-scene-"));
    const src = join(root, "demo", "src");
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, "editor.scene.json"), "main scene bytes\n");
    const document = createEmptyEditorDocument();
    document.markers.push({ id: "spawn", kind: "player_spawn", position: { x: 1, y: 0, z: 2 } });
    expect(saveSceneDocument("demo", document, root, "downtown.scene.json")).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(join(src, "downtown.scene.json"), "utf8")).markers[0].id).toBe("spawn");
    expect(readFileSync(join(src, "editor.scene.json"), "utf8")).toBe("main scene bytes\n");
    expect(saveSceneDocument("demo", document, root, "../escape.scene.json").ok).toBe(false);
  });

  test("a map keeps its own catalogs, and a batch that edited the game's catalogs is refused for a map", () => {
    const seeded = [{ id: "towers", entries: [{ id: "a", meta: { cost: 5 } }] }] as unknown as ReturnType<typeof createEmptyEditorDocument>["catalogs"];
    const document = { ...createEmptyEditorDocument(), catalogs: seeded };
    const kept = keepSceneCatalogs(document, seeded, []);
    expect(kept.ok && kept.document.catalogs).toEqual([]);
    const edited = { ...document, catalogs: [{ id: "towers", entries: [{ id: "a", meta: { cost: 9 } }] }] } as typeof document;
    const refused = keepSceneCatalogs(edited, seeded, []);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error).toContain("editor.scene.json");
  });
});

describe("saveSceneDocument", () => {
  test("rejects an invalid whole document before replacing existing bytes", () => {
    const root = mkdtempSync(join(tmpdir(), "editor-cli-save-"));
    const src = join(root, "demo", "src");
    mkdirSync(src, { recursive: true });
    const path = join(src, "editor.scene.json");
    writeFileSync(path, "existing authored bytes\n");
    const document = createEmptyEditorDocument();
    document.environment = { preset: "dawn" } as EditorEnvironment;
    const result = saveSceneDocument("demo", document, root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("$.environment.preset");
    expect(readFileSync(path, "utf8")).toBe("existing authored bytes\n");
    document.environment = { preset: "day" };
    document.markers.push({ id: "invalid", kind: "prop", position: { x: "invalid" as unknown as number, y: 0, z: 0 } });
    expect(saveSceneDocument("demo", document, root).ok).toBe(false);
    expect(readFileSync(path, "utf8")).toBe("existing authored bytes\n");
  });

  test("save, load, save is stable and never writes a game's derived layers", () => {
    const root = mkdtempSync(join(tmpdir(), "editor-cli-save-"));
    mkdirSync(join(root, "demo", "src"), { recursive: true });
    const scenePath = join(root, "demo", "src", "editor.scene.json");
    const authored = createEmptyEditorDocument();
    authored.volumes.push({ id: "zone_a", kind: "zone", shape: "box", center: { x: 0, y: 0, z: 0 }, size: { x: 4, y: 2, z: 4 } });
    writeFileSync(scenePath, `${JSON.stringify(authored, null, 2)}\n`);
    // What a game's `editorLayers` does: the scene file plus volumes built from its spawn table.
    const load = () =>
      withDerivedEditorLayers(normalizeEditorLayers(JSON.parse(readFileSync(scenePath, "utf8"))), {
        volumes: Array.from({ length: 87 }, (_, i) => ({ id: `aggro_${i}`, kind: "aggro", shape: "cylinder" as const, center: { x: i, y: 0, z: 0 }, radius: 6 })),
      });

    expect(load().volumes).toHaveLength(88);
    const first = saveSceneDocument("demo", load(), root);
    expect(first).toMatchObject({ ok: true, derivedSkipped: 87 });
    const afterFirst = readFileSync(scenePath, "utf8");
    expect(saveSceneDocument("demo", load(), root)).toMatchObject({ ok: true, derivedSkipped: 87 });
    const afterSecond = readFileSync(scenePath, "utf8");
    expect(afterSecond).toBe(afterFirst);
    expect(afterSecond).not.toContain("aggro_");
    expect(afterSecond).not.toContain("derived");
    expect(normalizeEditorLayers(JSON.parse(afterSecond)).volumes.map((v) => v.id)).toEqual(["zone_a"]);
  });

  test("writes dev-save-format JSON into the game's src directory", () => {
    const root = mkdtempSync(join(tmpdir(), "editor-cli-save-"));
    mkdirSync(join(root, "demo", "src"), { recursive: true });
    const document = createEmptyEditorDocument();

    const result = saveSceneDocument("demo", document, root);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.saved).toBe(join(root, "demo", "src", "editor.scene.json"));
    expect(readFileSync(result.saved, "utf8")).toBe(`${JSON.stringify(document, null, 2)}\n`);
  });

  test("refuses to invent a missing game src directory", () => {
    const root = mkdtempSync(join(tmpdir(), "editor-cli-save-"));
    const result = saveSceneDocument("missing", createEmptyEditorDocument(), root);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("missing");
  });
});

describe("editor CLI entry", () => {
  test("command patch authors a region in one RPC and rolls back a bad batch", async () => {
    const patch = {
      type: "commands", baseRevision: 0, commands: [
        { type: "addMarker", marker: { id: "placed", kind: "prop", catalogId: "game-model", position: { x: 1, y: 0, z: 2 } } },
        { type: "addPath", path: { id: "route", kind: "route", points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 2 }] } },
        { type: "createCollection", id: "region", name: "Region", memberIds: ["placed", "route"] },
      ],
    };
    const authored = await runCli(["--game", "__no-such-game__", "--rpc", JSON.stringify({ method: "push_document_patch", patch }), "--rpc", '{"method":"export_document"}']);
    expect(authored.code).toBe(0);
    const responses = JSON.parse(`[${authored.stdout.trim().replace(/\}\n\{/g, "},{")}]`);
    expect(responses[0]).toMatchObject({ ok: true, result: { revision: 1, markers: 1, paths: 1 } });
    const document = JSON.parse(responses[1].result.json);
    expect(document.markers[0].id).toBe("placed");
    expect(document.collections[0].memberIds).toEqual(["placed", "route"]);
    const rejected = await runCli(["--game", "__no-such-game__", "--rpc", JSON.stringify({ method: "push_document_patch", patch: {
      ...patch, commands: [...patch.commands, { type: "remove", id: "missing" }],
    } })]);
    expect(rejected.code).toBe(1);
    expect(JSON.parse(rejected.stdout)).toMatchObject({ ok: false, result: { commandIndex: 3, revision: 0 } });
  }, 20_000);

  test("--save without an RPC batch is an error", async () => {
    const { code, stderr } = await runCli(["--game", "__no-such-game__", "--save"]);
    expect(code).toBe(1);
    expect(stderr).toContain("--save applies to a --rpc/--rpc-file batch");
  }, 20_000);

  test(
    "malformed inline --rpc prints a diagnostic pointing at --rpc-file",
    async () => {
      const { code, stdout, stderr } = await runCli([
        "--game",
        "__no-such-game__",
        "--rpc",
        '{"method":"import_document","json":"{',
      ]);
      expect(code).toBe(1);
      const text = `${stdout}\n${stderr}`;
      expect(text).toContain("failed to parse RPC JSON");
      expect(text).toContain("--rpc-file");
    },
    // First test in this file to spawn a real `bun cli.ts` subprocess, so it pays the cold
    // module-resolution cost that later spawns here don't (those land in ~100ms once bun's
    // module cache is warm). Under CI's parallel test load that cold start has repeatedly
    // exceeded the default 5000ms timeout and gotten SIGTERM'd (issue #1050); give it real
    // headroom instead of racing the runner.
    20_000,
  );

  test("imports a multi-hundred-object document via --rpc-file end-to-end", async () => {
    const objectCount = 400;
    const rpc = buildLargeImportRpc(objectCount);
    const raw = JSON.stringify(rpc);
    expect(Buffer.byteLength(raw, "utf8")).toBeGreaterThan(20_000);

    const dir = mkdtempSync(join(tmpdir(), "editor-cli-rpc-"));
    const path = join(dir, "import_document.json");
    writeFileSync(path, raw);

    const { code, stdout, stderr } = await runCli([
      "--game",
      "__no-such-game__",
      "--rpc-file",
      path,
    ]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const response = JSON.parse(stdout) as {
      ok: boolean;
      result?: { markers?: number };
    };
    expect(response.ok).toBe(true);
    expect(response.result?.markers).toBe(objectCount);
  });

  test("--serve starts the HTTP bridge and answers /health (#996)", async () => {
    // Before the fix the serve branch referenced `options.serve`/`options.port` after those values
    // were destructured into bare bindings, so `--serve` threw `options is not defined` and never
    // bound. Spawn it for real and prove the bridge comes up. The port comes from the OS because a
    // fixed one can already be taken on a busy runner, and the child's own error is what says so.
    const reservation = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
    const port = reservation.port;
    reservation.stop(true);
    const proc = Bun.spawn(["bun", cliEntry, "--game", "__no-such-game__", "--serve", "--port", String(port)], {
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    const errors: Uint8Array[] = [];
    const drained = (async () => {
      for await (const chunk of proc.stderr) errors.push(chunk as Uint8Array);
    })();
    let healthy = false;
    try {
      for (let attempt = 0; attempt < 150 && !healthy && proc.exitCode === null; attempt += 1) {
        // node:http, not fetch: a proxy in the environment sends fetch's localhost request to the
        // proxy instead of the bridge, which is how this test failed on a runner where the other
        // spawned CLI tests passed.
        healthy = await new Promise<boolean>((resolve) => {
          const probe = request({ host: "127.0.0.1", port, path: "/health", timeout: 1_000 }, (response) => {
            let body = "";
            response.on("data", (chunk) => (body += chunk));
            response.on("end", () => {
              try {
                resolve(response.statusCode === 200 && (JSON.parse(body) as { ok?: boolean }).ok === true);
              } catch {
                resolve(false);
              }
            });
          });
          probe.on("error", () => resolve(false));
          probe.on("timeout", () => {
            probe.destroy();
            resolve(false);
          });
          probe.end();
        });
        if (!healthy) await Bun.sleep(100);
      }
      if (!healthy) {
        proc.kill();
        await proc.exited;
        await drained;
        throw new Error(
          `the bridge never answered http://127.0.0.1:${port}/health (exit ${proc.exitCode}): ` +
            Buffer.concat(errors).toString("utf8"),
        );
      }
    } finally {
      proc.kill();
      await proc.exited;
      await drained;
    }
    expect(healthy).toBe(true);
  }, 60000);

  test("imports a large document via --rpc - (stdin)", async () => {
    const objectCount = 400;
    const rpc = buildLargeImportRpc(objectCount);
    const { code, stdout, stderr } = await runCli(
      ["--game", "__no-such-game__", "--rpc", "-"],
      JSON.stringify(rpc),
    );
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const response = JSON.parse(stdout) as {
      ok: boolean;
      result?: { markers?: number };
    };
    expect(response.ok).toBe(true);
    expect(response.result?.markers).toBe(objectCount);
  });
});
