import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkReleaseAncestor, goRefusal, cutChangelog, lockstepBullet, mirrorEntry, nextReleaseVersion, parseSections, sectionLines, splitComment, startReleaseCut, unknownFlag, waitRequest } from "./release";

describe("--go", () => {
  test("a release needs Jon's words saying to release", () => {
    expect(goRefusal(undefined)).toContain("needs Jon's go");
    expect(goRefusal("--patch")).toContain("needs Jon's go");
    expect(goRefusal("2026-12-02: looks good")).toContain("does not say to release");
    expect(goRefusal("2026-12-02 21:18 UTC: release 0.61")).toBeNull();
    expect(goRefusal("2026-12-02: cut a release from main")).toBeNull();
    expect(goRefusal("2026-12-02: shipwreck level looks good")).toContain("does not say to release");
  });
});

describe("--wait", () => {
  test("names the version to finish, and a later main commit to tag with --sha", () => {
    expect(waitRequest(["--dry-run"])).toBeNull();
    expect(waitRequest(["--wait"])).toMatchObject({ version: undefined });
    expect(waitRequest(["--wait", "0.45.0"])).toMatchObject({ version: "0.45.0", sha: undefined });
    expect(waitRequest(["--wait", "0.45.0-next.2"])).toMatchObject({ version: "0.45.0-next.2" });
    expect(waitRequest(["--wait", "0.45.0", "--sha", "abc"])).toMatchObject({ version: "0.45.0", sha: "abc" });
  });

  test("a retired flag is an unknown argument, never a cut", () => {
    for (const flag of ["--await", "--run", "--commit"]) expect(unknownFlag([flag, "0.45.0"])).toBe(flag);
    expect(unknownFlag(["--wait", "0.45.0", "--dry-run", "--sha", "abc"])).toBeUndefined();
  });
});

const MARKDOWN = `# Changelog

## [Unreleased]

<!--
guidance
-->

### Migrate

- **A thing moved.** Do the step,
  which wraps across lines.

### Added

- **New export.** It exists.

### Fixed

- **A bug.** It is gone.

## 0.17.0

### Migrate

- Older note.
`;

describe("release cut", () => {
  test("parses authored bullets and folds Fixed into changed", () => {
    const { body } = splitComment(sectionLines(MARKDOWN, "## [Unreleased]"));
    const sections = parseSections(body);
    expect(sections.migrate).toEqual(["A thing moved. Do the step, which wraps across lines."]);
    expect(sections.added).toEqual(["New export. It exists."]);
    expect(sections.changed).toEqual(["A bug. It is gone."]);
    expect(sections.removed).toEqual([]);
  });

  test("renames the block, prepends the lockstep bullet, keeps a fresh Unreleased", () => {
    const next = cutChangelog(MARKDOWN, "0.18.0", lockstepBullet("0.18.0", "0.15.0"));
    expect(next).toContain("## [Unreleased]");
    expect(next).toContain("## 0.18.0");
    expect(next).toContain("guidance");
    expect(next.indexOf("## 0.18.0")).toBeLessThan(next.indexOf("## 0.17.0"));
    expect(next.indexOf("^0.18.0")).toBeLessThan(next.indexOf("A thing moved"));
    expect(sectionLines(next, "## [Unreleased]").join("\n")).not.toContain("A thing moved");
    expect(sectionLines(next, "## 0.18.0").join("\n")).toContain("New export");
  });

  test("mirrors a typed entry at the top of the record", () => {
    const source = `export const CHANGELOG: Record<string, ChangelogEntry> = {\n  "0.17.0": {\n  },\n};\n`;
    const next = mirrorEntry(source, "0.18.0", { migrate: ["a"], added: [], changed: ["b"], removed: [] });
    expect(next.indexOf(`"0.18.0"`)).toBeLessThan(next.indexOf(`"0.17.0"`));
    expect(next).toContain(`    migrate: [\n      "a",\n    ],`);
    expect(next).toContain("    added: [],");
    expect(() => mirrorEntry(next, "0.18.0", { migrate: [], added: [], changed: [], removed: [] })).toThrow();
  });
});

test("patch release preserves the minor line and finalizes prereleases", () => {
  expect(nextReleaseVersion("0.18.0", true)).toBe("0.18.1");
  expect(nextReleaseVersion("0.18.9", true)).toBe("0.18.10");
  expect(nextReleaseVersion("0.18.1-rc.2", true)).toBe("0.18.1");
  expect(nextReleaseVersion("0.18.0")).toBe("0.19.0");
});

const ROOT = fileURLToPath(new URL("..", import.meta.url));

interface Fixture {
  dir: string;
  git: (...args: string[]) => string;
  commit: (file: string, body: string, message: string) => void;
  done: () => void;
}

const CHILD_DEADLINE_MS = 120_000;

/** Sync spawn with a deadline: a child that stops answering fails the test naming it, instead of hanging CI. */
function spawnWithin(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  const out = spawnSync(command, args, { cwd, encoding: "utf8", env, timeout: CHILD_DEADLINE_MS });
  if (out.error) {
    throw new Error(`${command} ${args.join(" ")} in ${cwd} did not finish within ${CHILD_DEADLINE_MS}ms: ${out.error.message}`);
  }
  return out;
}

/** A throwaway repository whose `main` branch is the branch everything lands on. */
function makeRepo(name: string): Fixture {
  const dir = join(ROOT, ".scratch", `release-ancestor-${name}-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const identity = {
    ...process.env,
    GIT_AUTHOR_NAME: "release-fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "release-fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.test",
  };
  const git = (...args: string[]): string => {
    const out = spawnWithin("git", args, dir, identity);
    if (out.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${out.stderr}`);
    return out.stdout.trim();
  };
  const commit = (file: string, body: string, message: string): void => {
    writeFileSync(join(dir, file), body);
    git("add", ".");
    git("commit", "-q", "-m", message);
  };
  git("init", "-q", "-b", "main");
  commit("base.txt", "base\n", "base");
  return { dir, git, commit, done: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("release ancestor guard", () => {
  test("refuses a release commit behind main and names the missing commit", () => {
    const repo = makeRepo("behind");
    try {
      repo.git("checkout", "-q", "-b", "stale");
      repo.commit("version.txt", "0.36.0\n", "chore(release): 0.36.0");
      repo.git("checkout", "-q", "main");
      repo.commit("system.txt", "export {};\n", "core: add agents/system");
      repo.git("checkout", "-q", "stale");

      const report = checkReleaseAncestor({ cwd: repo.dir, ref: "main" });
      expect(report.ok).toBe(false);
      expect(report.missing.join("\n")).toContain("core: add agents/system");
      expect(report.reason).toContain("does not contain");
    } finally {
      repo.done();
    }
  });

  test("passes once the release commit contains main", () => {
    const repo = makeRepo("contains");
    try {
      repo.git("checkout", "-q", "-b", "stale");
      repo.commit("version.txt", "0.36.0\n", "chore(release): 0.36.0");
      repo.git("checkout", "-q", "main");
      repo.commit("system.txt", "export {};\n", "core: add agents/system");
      repo.git("checkout", "-q", "stale");
      repo.git("merge", "-q", "--no-ff", "main", "-m", "Merge main");

      const report = checkReleaseAncestor({ cwd: repo.dir, ref: "main" });
      expect(report.ok).toBe(true);
      expect(report.missing).toEqual([]);
      expect(report.refSha).toBe(repo.git("rev-parse", "main"));
    } finally {
      repo.done();
    }
  });

  test("publishing passes a release commit already on main after main moved on; cutting from it still fails", () => {
    const repo = makeRepo("landed");
    try {
      repo.commit("version.txt", "0.54.0\n", "Release 0.54.0");
      const release = repo.git("rev-parse", "HEAD");
      repo.commit("daemon.txt", "export {};\n", "Merge pull request #3056");
      repo.git("checkout", "-q", "-b", "landed", release);

      expect(checkReleaseAncestor({ cwd: repo.dir, ref: "main", landed: true }).ok).toBe(true);
      expect(checkReleaseAncestor({ cwd: repo.dir, ref: "main" }).ok).toBe(false);
      repo.git("checkout", "-q", "main");
      repo.git("checkout", "-q", "-b", "stale", `${release}~1`);
      repo.commit("version.txt", "0.54.0\n", "Release 0.54.0 off a stale branch");
      expect(checkReleaseAncestor({ cwd: repo.dir, ref: "main", landed: true }).ok).toBe(false);
    } finally {
      repo.done();
    }
  });

  test("fails closed when the branch everything lands on is missing", () => {
    const repo = makeRepo("noref");
    try {
      const report = checkReleaseAncestor({ cwd: repo.dir, ref: "origin/main" });
      expect(report.ok).toBe(false);
      expect(report.reason).toContain("cannot resolve origin/main");
    } finally {
      repo.done();
    }
  });

  test("the publish gate exits non-zero and prints the missing commit", () => {
    const repo = makeRepo("cli");
    try {
      repo.git("checkout", "-q", "-b", "stale");
      repo.commit("version.txt", "0.36.0\n", "chore(release): 0.36.0");
      repo.git("checkout", "-q", "main");
      repo.commit("system.txt", "export {};\n", "core: add agents/system");
      repo.git("checkout", "-q", "stale");

      const script = join(ROOT, "scripts", "check-release-ancestor.ts");
      const refused = spawnWithin("bun", [script, "--cwd", repo.dir, "--ref", "main"], ROOT);
      expect(refused.status).toBe(1);
      expect(`${refused.stdout}${refused.stderr}`).toContain("core: add agents/system");

      repo.git("merge", "-q", "--no-ff", "main", "-m", "Merge main");
      const accepted = spawnWithin("bun", [script, "--cwd", repo.dir, "--ref", "main"], ROOT);
      expect(accepted.status).toBe(0);
      expect(accepted.stdout).toContain("check-release-ancestor ok");
    } finally {
      repo.done();
    }
  });
});

/** A repository whose origin/main holds packages/core at `version`, with the checkout on main. */
function releaseRepo(name: string, version: string): Fixture {
  const repo = makeRepo(name);
  mkdirSync(join(repo.dir, "packages", "core"), { recursive: true });
  repo.commit("packages/core/package.json", `${JSON.stringify({ version })}\n`, `core ${version}`);
  repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
  return repo;
}

describe("startReleaseCut", () => {
  test("the cut starts detached at origin/main, and the branch the checkout was on is untouched", () => {
    const repo = releaseRepo("start-main", "0.46.0");
    try {
      const betaBefore = repo.git("rev-parse", "main");
      expect(startReleaseCut({ cwd: repo.dir })).toEqual({ ok: true, from: "main" });
      expect(repo.git("rev-parse", "--abbrev-ref", "HEAD")).toBe("HEAD");
      repo.commit("CHANGELOG.md", "## 0.47.0\n", "Release 0.47.0");
      expect(repo.git("rev-parse", "main")).toBe(betaBefore);
      expect(repo.git("rev-list", "--count", "origin/main..HEAD")).toBe("1");
    } finally {
      repo.done();
    }
  });

  test("a checkout behind origin/main cuts from origin/main", () => {
    const repo = releaseRepo("start-behind", "0.46.0");
    try {
      repo.git("checkout", "-q", "-b", "merged");
      repo.commit("merged.txt", "merged\n", "core: merged since the checkout");
      const tip = repo.git("rev-parse", "HEAD");
      repo.git("update-ref", "refs/remotes/origin/main", tip);
      repo.git("checkout", "-q", "main");
      expect(startReleaseCut({ cwd: repo.dir }).ok).toBe(true);
      expect(repo.git("rev-parse", "HEAD")).toBe(tip);
    } finally {
      repo.done();
    }
  });

  test("a detached checkout records its commit as where it came from", () => {
    const repo = releaseRepo("start-detached", "0.46.0");
    try {
      const sha = repo.git("rev-parse", "HEAD");
      repo.git("checkout", "-q", "--detach");
      expect(startReleaseCut({ cwd: repo.dir })).toEqual({ ok: true, from: sha });
    } finally {
      repo.done();
    }
  });

  test("refuses uncommitted changes before switching anything", () => {
    const repo = releaseRepo("start-dirty", "0.46.0");
    try {
      writeFileSync(join(repo.dir, "base.txt"), "edited\n");
      const start = startReleaseCut({ cwd: repo.dir });
      expect(start.ok).toBe(false);
      if (!start.ok) expect(start.reason).toContain("uncommitted changes");
      expect(repo.git("rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    } finally {
      repo.done();
    }
  });
});
