import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", timeout: 30_000 }).trim();
}

describe("pr-shots", () => {
  test("--dry does not move HEAD", () => {
    const beforeSym = (() => {
      try {
        return git(["symbolic-ref", "-q", "HEAD"]);
      } catch {
        return null;
      }
    })();
    const beforeRev = git(["rev-parse", "HEAD"]);

    const dir = mkdtempSync(join(tmpdir(), "pr-shots-test-"));
    const png = join(dir, "probe.png");
    // Minimal valid-enough bytes for --dry (never hashed into git).
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    execFileSync("bun", ["run", join(import.meta.dir, "pr-shots.ts"), "--dry", "--branch", "pr-shots-test", png], {
      encoding: "utf8",
      cwd: join(import.meta.dir, ".."),
      timeout: 60_000,
    });

    const afterSym = (() => {
      try {
        return git(["symbolic-ref", "-q", "HEAD"]);
      } catch {
        return null;
      }
    })();
    const afterRev = git(["rev-parse", "HEAD"]);
    expect(afterRev).toBe(beforeRev);
    expect(afterSym).toBe(beforeSym);
  });

  test("publishes onto the archive branch of PR_SHOTS_REMOTE without touching this checkout", () => {
    const dir = mkdtempSync(join(tmpdir(), "pr-shots-remote-"));
    const remote = join(dir, "archive.git");
    const seed = join(dir, "seed");
    git(["init", "-q", "--bare", remote]);
    git(["config", "--file", join(remote, "config"), "uploadpack.allowFilter", "true"]);
    git(["init", "-q", seed]);
    writeFileSync(join(seed, "old.png"), "old");
    git(["-C", seed, "add", "old.png"]);
    git(["-C", seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "seed"]);
    git(["-C", seed, "push", "-q", remote, "HEAD:refs/heads/pr-shots"]);
    const before = git(["--git-dir", remote, "rev-parse", "pr-shots"]);
    const head = git(["rev-parse", "HEAD"]);
    const png = join(dir, "new.png");
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));

    const out = execFileSync("bun", ["run", join(import.meta.dir, "pr-shots.ts"), "--branch", "t", "--dir", "t/x", png], {
      encoding: "utf8",
      cwd: join(import.meta.dir, ".."),
      timeout: 60_000,
      env: { ...process.env, PR_SHOTS_REMOTE: `file://${remote}`, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
    });

    expect(out).toContain("https://raw.githubusercontent.com/Noisemaker111/jgengine-pr-shots/pr-shots/pr-shots/t/x/new.png");
    expect(git(["--git-dir", remote, "rev-parse", "pr-shots^"])).toBe(before);
    expect(git(["--git-dir", remote, "cat-file", "-e", "pr-shots:old.png"])).toBe("");
    const stored = execFileSync("git", ["--git-dir", remote, "cat-file", "blob", "pr-shots:pr-shots/t/x/new.png"]);
    expect(Buffer.compare(stored, readFileSync(png))).toBe(0);
    expect(git(["rev-parse", "HEAD"])).toBe(head);
    expect(() => git(["cat-file", "-e", git(["--git-dir", remote, "rev-parse", "pr-shots"])])).toThrow();
  });
});
