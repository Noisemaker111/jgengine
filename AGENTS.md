# JGengine

Every agent reads this whole file before every reply, so each line costs every task and outlives the change that added it. It was 31.7 KB until 2026-11-10 and has stayed under 3 KB since; keep it that way for these reasons, not a limit:
- A line belongs here only if an agent would get most tasks wrong without it and can't learn it from the code, `bun run find`, a skill or the doc a line points to.
- How a feature works goes in its package's README, a skill or a test; what a change did goes in its PR. Game-specific rules go in that game's `PLAN.md`.
- When agents keep making the same mistake, fix the tool or generator that lets them make it. Add a line only when that isn't possible, and rewrite or delete the line it replaces in the same PR.

TypeScript game framework: reusable systems in `packages/`, ten playable adopters in `games/`.
Games run package source from the same commit, not npm releases.

## The stack

- UI is JSX on the engine's own runtime (`@jgengine/core/ui/jsx`), not React: no `react` import, no
  React hooks. Every game draws through Rune (Rust in `native/`, wasm).
  UI and the game player are `@jgengine/core/ui.view` and `@jgengine/core/shell/*` (one package since 0.60).
- 3D is plain three.js on the engine's frame loop (`packages/core/src/frame/`). WebGL is the default;
  WebGPU is a preview (`?renderer=webgpu`).

## Commands (repo root)

- Setup `bun run agent:bootstrap` (docs-only edits need none). Tests `bun run test [path]`.
- Iterate `bun run verify:fast` (checks what your branch changed, stops at first failure).
  Gate `bun run verify:fast --landing`.
- After public API or file changes: `bun run gen` (checks fail on drifted generated files).
- `bun run find <words>` finds a feature's owner. Site: `bun run dev:site`.
- Cloudflare (jgengine.com, llmville, previews) is one stack, `alchemy.run.ts`: `bun run cloudflare plan|deploy [stage]`;
  production site deploys go through `bun run deploy:site`.
- Package scripts: `bun --cwd=packages/<pkg> run <script>`; other cwd forms can run the wrong script.
- Tests, types and generators use source; build only for packing or the Node CLI.

## Landing

`main` is the only long-lived branch. Branch from `origin/main`. `bun run lane:close -m "<what changed>"` (harness background) is not a dry run: it runs
setup, generation and the gate, then commits, pushes, opens the PR, merges into main and deletes the
branch. It reuses a passing gate of the same tree; one run per worktree.

A release is a `v<version>` tag on main (tags can't be moved or deleted) and happens only on Jon's
own words for that one release: `bun run release --go "<when>: <his words>"` commits the cut to main,
waits for CI and pushes the tag, which publishes.

## Where to start

- `README.md` for the parts and layering. New game or large feature: `create-game-jg` skill.
- Existing game: its `PLAN.md` if it has one, else its `README.md`.
- Other work: `.claude/skills/jgengine/SKILL.md` routes to the right skill.

## Where code lives

- World content lives in `editor.scene.json`; if the editor cannot express a change, file a feature
  issue before a code fallback.
- A mechanic starts in the game that needs it. The second game that needs it moves it into
  `packages/core` and both games use that copy. Check `bun run find` first so you don't write a
  second copy of something core already has. Keep game numbers in the game, fix every adopter
  together, no compatibility shims.
- `docs/architecture.md` says where each kind of thing lives and which way imports point;
  `bun run check` holds it.
