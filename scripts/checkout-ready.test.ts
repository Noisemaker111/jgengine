import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "bun:test";

import { checkoutProblem, EXIT_NOT_SET_UP, missingDependencies, tsgoBin } from "./checkout-ready";

const checkoutRoot = fileURLToPath(new URL("..", import.meta.url));
const scratch = join(checkoutRoot, ".scratch");

function bareCheckout(): { root: string; cleanup: () => void } {
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "checkout-ready-"));
  mkdirSync(join(root, "scripts"), { recursive: true });
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function run(script: string, args: string[], root: string) {
  return spawnSync(process.execPath, [join(checkoutRoot, "scripts", script), ...args], {
    cwd: checkoutRoot,
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, JG_CHECKOUT_ROOT: root, JG_LANDING_LOCAL: "1" },
  });
}

describe("probe", () => {
  test("no node_modules is a checkout problem naming the fix", () => {
    const { root, cleanup } = bareCheckout();
    try {
      const problem = checkoutProblem(root);
      expect(problem).not.toBeNull();
      expect(problem?.detail).toContain("node_modules is missing");
      expect(problem?.fix).toBe("bun install");
    } finally {
      cleanup();
    }
  });

  test("an incomplete node_modules counts, and is not read as a test failure", () => {
    const { root, cleanup } = bareCheckout();
    try {
      mkdirSync(join(root, "node_modules"), { recursive: true });
      expect(checkoutProblem(root)?.detail).toContain("incomplete");
    } finally {
      cleanup();
    }
  });

  test("this checkout is set up", () => {
    expect(checkoutProblem(checkoutRoot)).toBeNull();
  });

  test("a declared package the tree cannot resolve is a checkout problem, though tsgo is there", () => {
    const { root, cleanup } = bareCheckout();
    try {
      writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: ["games/*"] }));
      mkdirSync(join(root, "games", "g"), { recursive: true });
      writeFileSync(join(root, "games", "g", "package.json"), JSON.stringify({ dependencies: { "fake-dep": "10" } }));
      mkdirSync(join(root, "node_modules", ".bin"), { recursive: true });
      writeFileSync(tsgoBin(root), "");
      expect(missingDependencies(root)).toEqual(["games/g/fake-dep"]);
      expect(checkoutProblem(root)?.detail).toContain("games/g/fake-dep");
      mkdirSync(join(root, "games", "g", "node_modules", "fake-dep"), { recursive: true });
      writeFileSync(join(root, "games", "g", "node_modules", "fake-dep", "package.json"), "{}");
      expect(checkoutProblem(root)).toBeNull();
    } finally {
      cleanup();
    }
  });
});

describe("commands in a checkout that cannot run them", () => {
  test("verify:fast prints the fix and exits 78, never a raw module error", () => {
    const { root, cleanup } = bareCheckout();
    try {
      const result = run("verify-fast.ts", [], root);
      expect(result.status).toBe(EXIT_NOT_SET_UP);
      expect(result.status).toBe(78);
      expect(result.stderr).toContain("verify:fast: this checkout cannot run that yet");
      expect(result.stderr).toContain("Fix: bun install");
      expect(result.stderr).toContain("bun run agent:bootstrap");
      expect(`${result.stdout}${result.stderr}`).not.toContain("command not found");
      expect(result.stdout).not.toContain("Cannot find module");
    } finally {
      cleanup();
    }
  });

  test("land and lane:close say the same thing instead of failing inside git", () => {
    const { root, cleanup } = bareCheckout();
    try {
      for (const [script, line] of [
        ["land.ts", "land: this checkout cannot run that yet"],
        ["lane-close.ts", "lane:close: this checkout cannot run that yet"],
      ] as const) {
        const result = run(script, [], root);
        expect(result.status).toBe(EXIT_NOT_SET_UP);
        expect(result.stderr).toContain(line);
        expect(result.stderr).toContain("Fix: bun install");
      }
    } finally {
      cleanup();
    }
  });

  test("--help still answers in a checkout with no node_modules", () => {
    const { root, cleanup } = bareCheckout();
    try {
      for (const [script, first] of [
        ["land.ts", "land: "],
        ["lane-close.ts", "lane-close: "],
        ["ci-status.ts", "ci-status: "],
        ["lane-audit.ts", "lane-audit: "],
        ["verify-fast.ts", "verify-fast: "],
      ] as const) {
        const result = run(script, ["--help"], root);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(first);
        expect(result.stdout).toContain("--help, -h");
      }
    } finally {
      cleanup();
    }
  });
});

describe("a real failure stays a real failure", () => {
  test("an installed checkout is not refused: verify:fast plans and exits on its own verdict", () => {
    const result = run("verify-fast.ts", ["--plan"], checkoutRoot);
    expect(result.status).not.toBe(EXIT_NOT_SET_UP);
    expect(`${result.stdout}${result.stderr}`).not.toContain("this checkout cannot run that yet");
  }, 30_000);
});
