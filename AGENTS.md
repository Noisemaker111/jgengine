# JGengine

TypeScript game framework (`packages/`, `games/`) drawing through Rune (Rust/wasm in `native/`). Games run package source from the same commit.

- UI is `@jgengine/core/ui/jsx` (no React). 3D is three.js in `packages/core/src/frame/` (WebGL default).
- Commands: `bun run find <words>`, `bun run test [path]`, `bun run verify:fast`, `bun run gen` after public API/file edits. Package scripts: `bun --cwd=packages/<pkg> run <script>`.
- Land with `door` on `main`. Releases (`bun run release --go`) only on Jon's explicit words for that version.
