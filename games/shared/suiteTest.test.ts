import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { SUITE_REPORT_FILE, SUITE_RUN_OUT_ENV } from "./suiteReport";

test("a failed registered proof fails the runner even when another proof covers its entry", () => {
  const root = join(import.meta.dir, "../..");
  const scratch = join(root, ".scratch");
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "suite-test-"));
  try {
    const testFile = join(dir, "runner.test.ts");
    const runner = relative(dir, join(import.meta.dir, "suiteTest")).split(sep).join("/");
    writeFileSync(testFile, `import { suiteTest } from ${JSON.stringify(runner)}; suiteTest(import.meta.dir);\n`);
    writeFileSync(join(dir, "jgengine.json"), JSON.stringify({ id: "fixture", suite: { genres: [] } }));
    const proofDir = join(dir, "proofs", "sim");
    mkdirSync(proofDir, { recursive: true });
    writeFileSync(join(proofDir, "fixture.ts"), `
import { defineGame } from "@jgengine/core/shell/defineGame.draw";
import { defineProof } from "@jgengine/core/suite/suiteProof";
import { environment, terrain } from "@jgengine/core/world/features";

export const proof = (expected: number) => defineProof(defineGame({
  name: "Runner Fixture",
  world: environment({ terrain: terrain() }),
  loop: { onInit(ctx) {
    ctx.game.store.set("progress", 0);
    ctx.game.commands.define("progress", { apply: (state) => state.game.store.set("progress", 1) });
  } },
  capture: { probe: (ctx) => ({ progress: ctx.game.store.get("progress") }) },
}), {
  proves: ["save.continue"],
  async play(p) {
    await p.act("progress");
    await p.expect((r) => r.progress === expected, "progress reached the target");
  },
});
`);
    const { CI: _ci, ...env } = process.env;
    const report = join(dir, SUITE_REPORT_FILE);
    const runOut = join(dir, "run.json");
    const run = () => {
      const result = Bun.spawnSync([process.execPath, "test", testFile], {
        cwd: root,
        env: { ...env, [SUITE_RUN_OUT_ENV]: runOut },
        timeout: 8_000,
      });
      return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
    };
    const empty = run();
    expect(empty.code, empty.output).toBe(0);
    expect(empty.output).toContain("0/0 registered proofs passed");

    writeFileSync(join(proofDir, "passing.proof.ts"), 'import { proof } from "./fixture"; export default proof(1);\n');
    const passing = run();
    expect(passing.code, passing.output).toBe(0);
    expect(passing.output).toContain("1/1 registered proofs passed");
    const previous = readFileSync(report, "utf8");

    writeFileSync(join(proofDir, "failing.proof.ts"), 'import { proof } from "./fixture"; export default proof(2);\n');
    const failing = run();
    expect(failing.code, failing.output).toBe(1);
    expect(failing.output).toContain("1/2 registered proofs passed");
    expect(failing.output).toContain("proofs/sim/failing.proof.ts:");
    expect(failing.output).toContain("expected progress reached the target");
    expect(readFileSync(report, "utf8")).toBe(previous);
    expect(readFileSync(runOut, "utf8")).toContain('"ok": false');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
