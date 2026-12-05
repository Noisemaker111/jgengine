---
name: workflow
description: Carry repository changes from issue through verified ready pull request.
---

# Repository change workflow

## Scope and issue

Search for an existing issue before creating one. Claim self-selected work once on the issue. Keep one coherent request on one branch and one PR; file unrelated findings separately. Include each applicable `Closes #N` in the PR body. Use `ce-handoff` when a session needs to resume elsewhere.

## Change

Follow [the ownership rule](../../../AGENTS.md#where-code-lives). Coordinate with consumer owners before migrating shared behavior. Use a [change fragment](../../../changes/README.md) for published SDK source changes.

## Verify

Run focused checks while diagnosing a failure. Use `jgengine-verify` for scene, UI or gameplay evidence. Add a regression test that would have caught the bug. For a flake, choose repetition and concurrency based on how it fails, then use `bun run test:repeat --help`.

## Ship

Follow [the landing rules](../../../AGENTS.md#landing). Stage only this request's files, and wait for the required CI and review before an authorized merge. Never clean up a branch that another open PR uses as its base. Follow `bun run release --help` for an authorized release or recovery; don't replace trusted publishing with an npm credential.
