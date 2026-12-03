import { describe, expect, test } from "bun:test";

/**
 * The runner's environment module is read by tests and tools that load the registry, not only by the
 * browser app. Outside a browser it must still import and answer with empty defaults instead of
 * touching `window` or an undefined Vite base URL.
 */
describe("runner environment outside a browser", () => {
  test("imports without a window and defaults every URL param", async () => {
    const env = await import("./appEnv");
    expect(env.GAME_ID).toBeNull();
    expect(env.STATE_PARAM).toBeNull();
    expect(env.MODE).toBe("play");
    expect(env.resolvedRun()).toEqual([]);
  });

  test.each([
    { preview: "", host: " " },
    { preview: "1", host: "https://backend.example" },
  ])("doesn't force multiplayer for blank URLs or repository previews: $preview $host", ({ preview, host }) => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, "-e", `import { CONVEX_URL, WS_URL } from "./appEnv.ts";
        if (CONVEX_URL !== undefined || WS_URL !== undefined) throw new Error("Unexpected multiplayer backend");`],
      cwd: import.meta.dir,
      env: { ...process.env, VITE_JG_REPO_PREVIEW: preview, VITE_CONVEX_URL: host, VITE_JG_WS_URL: host },
    });
    expect({ code: result.exitCode, stderr: result.stderr.toString() }).toEqual({ code: 0, stderr: "" });
  });
});
