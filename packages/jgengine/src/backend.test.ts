import { describe, expect, test } from "bun:test";

import { assertPreviewWorkerName, generateBackendFiles, previewWorkerName } from "./backend";

describe("preview Worker names", () => {
  test("names a game's branch Worker under the preview prefix", () => {
    expect(previewWorkerName("llmville", "pr-3340")).toBe("jgengine-preview-llmville-pr-3340");
    expect(previewWorkerName("llmville", "capy/Move_LLMville")).toBe("jgengine-preview-llmville-capy-move-llmville");
  });

  test("cuts a long branch to 63 characters and keeps distinct branches distinct", () => {
    const a = previewWorkerName("llmville", `capy/${"x".repeat(80)}-a`);
    const b = previewWorkerName("llmville", `capy/${"x".repeat(80)}-b`);
    expect(a.length).toBeLessThanOrEqual(63);
    expect(a.startsWith("jgengine-preview-llmville-capy-xxx")).toBe(true);
    expect(a).not.toBe(b);
  });

  test("refuses every name a preview token must never touch", () => {
    for (const name of ["llmville", "jgengine-site", "jgengine-preview", "jgengine-preview-", "jgengine-previewer-x", "JGENGINE-PREVIEW-X", "jgengine-preview-x_y", `jgengine-preview-${"a".repeat(60)}`]) {
      expect(() => assertPreviewWorkerName(name)).toThrow("Refusing to deploy Worker");
    }
    expect(() => assertPreviewWorkerName("jgengine-preview-llmville-main")).not.toThrow();
  });
});

test("the generated Worker binds one SQLite-backed World object", () => {
  const { entry, config } = generateBackendFiles({ name: "jgengine-preview-llmville-main", entryImport: "../../backend/index.ts" });
  expect(entry).toContain('import definition from "../../backend/index.ts";');
  expect(config["compatibility_flags"]).toEqual(["nodejs_compat"]);
  expect(config["durable_objects"]).toEqual({ bindings: [{ name: "JG_WORLD", class_name: "WorldObject" }] });
  expect(config["migrations"]).toEqual([{ tag: "v1", new_sqlite_classes: ["WorldObject"] }]);
});
