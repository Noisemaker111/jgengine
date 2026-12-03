# JGengine

Use Bun from the repository root. Use `bun run find <words>` before writing a new capability, then run the focused tests or `bun run verify:fast`.

## Landing

Open reviewed pull requests against `main`. `bun run lane:close` merges; it is not a verification command. Merge, release or deploy only when Jon explicitly authorizes that action for this change.

## Where code lives

Author world content in the editor scene. If the editor cannot express a change, file the missing capability before falling back to code.

Keep a mechanic in its first game. When a second game needs it, move the shared behavior into core and migrate both adopters together. Keep game-specific rules and tuning in the game; don't retain a compatibility shim.
