### Added

- `@jgengine/agents`: live coding agents as game entities. One versioned event schema (`spawn`, `status`, `activity`, `link`, `quota`, `despawn` over `source`, `project`, `captain`, `agent`, `subagent` and `tool_call` entities), with `parseAgentEvent` and `applyEvent` shared by the feed and the game.
- In-process adapters for Claude Code (`~/.claude/projects`), Codex (`~/.codex/sessions`), OpenCode (`opencode.db`, read-only) and T3 Code (`~/.t3/userdata/statev2.sqlite`, read-only), plus `webhook()` so any other harness can post events.
- `agents()` (`@jgengine/agents/vite`) serves the feed from the game's own dev server at `/__jgengine/agents/feed`; `jgengine dev` adds it on its own when the project depends on `@jgengine/agents`, and it is off under `--share`. `connectAgentFeed()` reads it in the game.
- Reply text is off by default per source; every string leaves through one redaction point that also scrubs secret-looking environment values.
