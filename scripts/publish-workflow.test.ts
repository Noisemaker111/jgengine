import { describe, expect, test } from "bun:test";
import { parseCheckArgs } from "./run-stages";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * A release publishes a commit `main` already proved: every main commit passed the door, so the publish job
 * on the release tag does not run the whole suite a second time (#2279).
 * One environment-sensitive test used to block a release the PR had passed. These read the
 * workflow, so the duplicate suite cannot come back and no release-only check can quietly leave.
 */
const workflow = readFileSync(fileURLToPath(new URL("../.github/workflows/publish.yml", import.meta.url)), "utf8");

describe("publish workflow", () => {
  test("starts from a release tag only, never a branch push", () => {
    expect(/^ {2}push:\n {4}tags: \["v\*"\]$/m.test(workflow)).toBe(true);
    expect(/^ {2}workflow_dispatch:$/m.test(workflow)).toBe(true);
    expect(workflow).not.toContain("branches:");
    expect(workflow).not.toContain("workflow_run");
  });

  test("no test shard runs in the release, so no environment-sensitive test can block it", () => {
    expect(/shard: \[/.test(workflow)).toBe(false);
    expect(workflow).not.toContain("scripts/test-shard.ts");
    expect(/^ {6}- run: bun test/m.test(workflow)).toBe(false);
  });

  test("refuses a tag that names another version", () => {
    expect(workflow).toContain('if [ "$GITHUB_REF_NAME" != "v$version" ]; then');
  });

  test("keeps every check a release alone can make", () => {
    for (const step of [
      "bun run check artifacts",
      "bun run check release-set",
      "bun run check --sdk",
      "bun scripts/check-release-artifacts.ts",
      "bun scripts/check-release-ancestor.ts",
    ]) {
      expect(workflow).toContain(step);
    }
    // `check --sdk` builds the packages before the checks that read dist.
    const sdk = parseCheckArgs(["--sdk"]);
    expect(sdk.kind === "plan" && sdk.stages.some((stage) => stage.name === "build")).toBe(true);
  });
});
