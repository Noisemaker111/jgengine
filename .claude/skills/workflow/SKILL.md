---
name: workflow
description: Carry repository changes from issue through verified ready pull request.
---

# Repository change workflow

Bootstrap, branch, merge and release policy live in [AGENTS.md](../../../AGENTS.md); the cloud session-start hook repeats the parts a session needs. This skill is the delivery order.

## Session handoffs

When this session's context must survive a model/harness switch or a tear-down, use the `ce-handoff` skill (`/ce-handoff` or `/ce-handoff create <focus>`). Resume in the next session with `/ce-handoff resume <path-or-URL>` (or keywords). Orientation stops before action — the user chooses how to continue. Do not dump a full transcript into a plan or issue just to preserve temporary continuity.

## Scope and issue

Search open issues before creating one. An issue the user or a parent session handed you is already yours; for one you picked yourself, post `Working on this in <branch>` on its thread once before implementing so parallel sessions do not collide. Put `Closes #N` for each fixed issue directly in the PR body.

One idea is one branch and one PR (the global rules). The idea is what the session was asked for in one go: every milestone, issue, engine seam, game adoption and cleanup it implies goes on the same branch as commits, and lands once at the end.

- a PR closes every issue the idea covers, one `Closes #N` line each
- issue, milestone and package count never determine PR count
- only an unrelated finding leaves the branch: file it as an issue rather than opening a second PR
- a session given several unrelated asks ships one PR per ask, each branched fresh from `origin/main`

## Change

Follow [the repository’s ownership rule](../../../AGENTS.md#where-code-lives): reuse an existing capability when one fits. Otherwise, start a mechanic in its first game and move it to core when a second game needs it; migrate both together. Update the owning skill/reference plus generated artifacts. Preserve unrelated work. Public API changes require JSDoc and regenerated artifacts (`bun run gen`). Reusable behavior lives in `packages/*`; recipes demonstrate composition, not another implementation. Games keep their unique rules and presentation.

For a shared capability, the engine change and every in-repo consumer's adoption land in one PR: games run the engine source from the same commit, so no version gates them. Coordinate other consumer owners rather than patching their files independently.

A change to published-SDK source (`packages/<pkg>/src`) lands with a [change fragment](../../../changes/README.md). Write it for the PR; the automated landing command can write it from its `-m` lines and diff. Never edit `CHANGELOG.md` directly.

## Verify

For a suspected intermittent test failure, use `bun run test:repeat --runs 20 --workers 4 -- path/to/test.ts` to repeat the targeted test under concurrent load. Use `--json` to retain each run's output, duration, command and exit status; any failure or timeout fails the command. Choose the run and worker counts for the investigation instead of treating a clean sample as proof a flake is gone.

While iterating, `bun run verify:fast` runs what the change reaches; use a focused test while diagnosing a failure rather than rerunning the whole landing gate ([root commands](../../../AGENTS.md#commands-repo-root)). Use `jgengine-verify` for scene, UI, or gameplay evidence.

Each `verify:fast` run names its receipt under `.scratch/verify-fast/runs/`. It keeps the revision, dirty identity, selected work, cache hits, step intervals, blocked steps and original failure output; a running step without an end remains visible after interruption. Intervals can overlap, and time outside measured intervals is unknown. `--plan` writes no receipt.

Commit as you go: after each step that works, inspect `git status` and its diff, stage only that step's files (`git add <paths>`, never a lockfile you did not mean to change or anything under `.scratch/`) and `git commit -m "<one plain line of what changed>"`. Each message is a line of the PR body and the changelog, so write it for a reader, with `Fixed:`, `Added:` or `Removed:` where it fits. Nothing is pushed or opened until the landing.

A bugfix ships a regression test when one is cheap; `verify:fast --plan` lists a changed runtime file that reaches no test. A test fixture that imports `@jgengine/*` lives inside the checkout (`.scratch/<name>`): a `tmpdir()` fixture has no package resolution, so it passes in CI and fails in every worktree. `check path-portability` rejects an assertion that bakes in one platform's separator (`toContain("proofs\\flows")`, `toBe("../../../core")`, `join("/repo", ...)`): build the expected value with `join(...)`/`sep`, or name a genuinely single-platform test in `scripts/path-portability-allow.json` with a reason, which is printed every run.

## Ship

Open the reviewable PR against current `main`, using the PR workflow required for your session. If your team requires green CI, review, or an independent critique, complete those checks before an authorized merge. Do not use `lane:close` in place of that process.

`bun run lane:close` is automated landing, not a dry run. Use it only when expressly authorized for this change. It reuses a passing receipt for the same tree or runs `bun run preflight --no-verify` and `bun run verify:fast --landing`, which check the affected code and run reached boots and site builds. It commits, pushes, opens or reuses a PR, and asks GitHub to merge the verified head; it may rebase and verify again when the base conflicts. On success it attempts remote branch cleanup. Confirm the branch is not another PR’s base before permitting cleanup. See the [root landing rules](../../../AGENTS.md#landing).

Releases need the user's authorization to publish and deploy under the global rules. Publishing is a milestone, not a step after each change: at most about one a day, or when a game ships to someone outside this machine. Games in `games/` run engine source from the same commit, so no games change waits on a publish. A release is one command, run as a harness background command only after Jon said to release this one: `bun run release --go "<when>: <his words>"` (`--patch` for a fixes-only release; `--dry-run` to preview without a go). It checks the site builds, cuts on origin/main's tip (bumps every package, folds `changes/*.md` into the new version section with the lockstep Migrate bullet, mirrors the notes into the typed `CHANGELOG` export, regenerates `api.md`), pushes that one `Release <version>` commit straight to main, waits for main's CI on it, then pushes the `v<version>` tag. The tag is the release: `publish.yml` runs on it, publishes npm and writes the GitHub release; the command waits until npm serves it and deploys jgengine.com from the same commit. A release point is its tag, which a ruleset keeps from being moved or deleted. There is no release branch or release PR. If it stops part-way, `bun run release --wait <version> --go "..."` finishes it; if the release commit's CI is red, land the fix and run `bun run release --wait <version> --sha <the fixed main commit> --go "..."`. A hotfix is a normal lane, then `bun run release --patch --go "..."`.

The `publish.yml` workflow publishes through npm trusted publishing, without an npm token. Each package must trust GitHub owner `Noisemaker111`, repository `jgengine`, workflow `publish.yml`, with no environment name and direct publishing allowed. A failed OIDC exchange requires checking those package settings; do not restore a token fallback. The workflow's verbose npm output reports the exchange failure.

Restarting a branch whose PR already merged: run `git fetch --prune` first, then start the follow-up from a fresh branch off current `origin/main`.
