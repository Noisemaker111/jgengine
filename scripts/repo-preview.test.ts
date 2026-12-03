import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addPreviewBackends, preparePreview } from "./repo-preview";

const commit = "a".repeat(40);

function withPreview(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "repo-preview-"));
  try {
    mkdirSync(join(dir, "play"));
    for (const file of ["index.html", "previews.html", "games.html", "play/index.html", "_headers"]) {
      writeFileSync(join(dir, file), "untrusted build output");
    }
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("replaces build headers with noindex and serves current commit metadata", () => {
  withPreview((dir) => {
    preparePreview(dir, "pr-21", commit);
    expect(JSON.parse(readFileSync(join(dir, "__preview.json"), "utf8"))).toEqual({ branch: "pr-21", commit });
    const headers = readFileSync(join(dir, "_headers"), "utf8");
    expect(headers).toContain("X-Robots-Tag: noindex, nofollow");
    expect(headers).toContain("Access-Control-Allow-Origin: *");
    expect(headers).not.toContain("untrusted");
    expect(readFileSync(join(dir, "robots.txt"), "utf8")).toBe("User-agent: *\nDisallow: /\n");
  });
});

test("will not prepare arbitrary branches or use worker/control files from the build", () => {
  withPreview((dir) => {
    expect(() => preparePreview(dir, "no-production", commit)).toThrow("Expected preview branch");
    writeFileSync(join(dir, "_worker.js"), "throw new Error('untrusted')");
    expect(() => preparePreview(dir, "main", commit)).toThrow("Unexpected deployment control file");
  });
});

test("main needs the index; an older conflicted PR can publish without it", () => {
  withPreview((dir) => {
    rmSync(join(dir, "previews.html"));
    expect(() => preparePreview(dir, "main", commit)).toThrow("previews.html");
    expect(() => preparePreview(dir, "pr-21", commit)).not.toThrow();
  });
});

test.skipIf(process.platform === "win32")("refuses symlinks before overwriting any generated metadata", () => {
  withPreview((dir) => {
    symlinkSync(join(dir, "index.html"), join(dir, "__preview.json"));
    expect(() => preparePreview(dir, "main", commit)).toThrow("Not a regular file");
    expect(readFileSync(join(dir, "index.html"), "utf8")).toBe("untrusted build output");
  });
});

test("records preview Workers in the manifest and lets the games connect to exactly those", () => {
  withPreview((dir) => {
    preparePreview(dir, "pr-21", commit);
    const url = "https://jgengine-preview-llmville-pr-21.jk10192000.workers.dev";
    addPreviewBackends(dir, { llmville: url });
    expect(JSON.parse(readFileSync(join(dir, "__preview.json"), "utf8"))).toEqual({ branch: "pr-21", commit, backends: { llmville: url } });
    const csp = readFileSync(join(dir, "_headers"), "utf8").split("\n").find((line) => line.includes("Content-Security-Policy"));
    expect(csp).toContain(` ${url}`);
    expect(csp).toContain(" wss://jgengine-preview-llmville-pr-21.jk10192000.workers.dev");
  });
});

test("refuses a backend that is not a preview Worker", () => {
  withPreview((dir) => {
    preparePreview(dir, "pr-21", commit);
    for (const url of ["https://llmville.com", "https://llmville.jk10192000.workers.dev", "http://jgengine-preview-x.a.workers.dev", "https://jgengine-preview-x.a.workers.dev/path"]) {
      expect(() => addPreviewBackends(dir, { llmville: url })).toThrow("Not a preview backend");
    }
  });
});
