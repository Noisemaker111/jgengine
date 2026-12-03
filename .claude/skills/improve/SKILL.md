---
name: improve
description: Work the issue backlog and cut framework friction after every shipped fix.
---

# Improve the framework

Group issues by root cause. Fix shared blockers before consumers, and parallelize only groups with independent ownership. Follow [the repository's ownership rule](../../../AGENTS.md#where-code-lives) and [the PR workflow](../workflow/SKILL.md).

After each fix, name the workaround removed, its real adopter, and the upstream change that would make the next fix smaller. If the same friction recurs, fix its cause or file the missing capability instead of adding another local workaround. Check reuse with a differently composed adopter when relevant; keep game-specific art, rules and tuning configurable.
