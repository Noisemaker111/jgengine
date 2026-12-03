# @jgengine/agents

Live coding agents as game entities for [JGengine](https://github.com/Noisemaker111/jgengine). Add the package to a game and it reads the agents on the same machine: Claude Code, Codex, OpenCode and T3 Code sessions, plus anything that posts to its webhook. Nothing extra to install or run. Apache-2.0.

## How it attaches

The adapters run inside the game's own dev server. `jgengine dev` adds the `agents()` Vite plugin on its own when the project depends on `@jgengine/agents`; in a hand-written `vite.config.ts`, add it yourself:

```ts
import { agents } from "@jgengine/agents/vite";
export default defineConfig({ plugins: [agents()] });
```

The game reads the feed from the same origin:

```ts
import { connectAgentFeed } from "@jgengine/agents";
const { client } = connectAgentFeed();
client.on((event, entity) => { /* spawn, move, animate */ });
```

A production web build has no dev server, so it reads nothing. The plugin only runs under `vite serve`, the browser entry (`@jgengine/agents`) imports no Node module, and it is off while `jgengine dev --share` exposes the dev server publicly.

## Adapters

| Source | Reads | Default |
| --- | --- | --- |
| `claudeCode()` | `~/.claude/projects/*/*.jsonl` and `<session>/subagents/*.jsonl` | on |
| `codex()` | `~/.codex/sessions/**/*.jsonl` | on |
| `openCode()` | `~/.local/share/opencode/opencode.db`, opened read-only | on |
| `t3Code()` | `~/.t3/userdata/statev2.sqlite`, opened read-only | off (T3 wraps the others, so enable it instead of them) |
| `webhook({ source, token })` | `POST /__jgengine/agents/ingest/<source>` with `Authorization: Bearer <token>` and one event or an array | off |

Pass your own list to replace the defaults: `agents({ adapters: [claudeCode({ text: true }), t3Code()] })`. An adapter is an object with a `source` name and a `start(context)` that calls `context.emit(event)`; see `src/adapters/webhook.ts` for the smallest one.

Sessions show up when they were active in the last six hours, turn idle after three quiet minutes, and leave after six quiet hours (`activeWithinMs`, `idleAfterMs`).

## Events

Every event carries `id`, `parentId`, `source`, `model` and `ts`. Ids are namespaced by source (`claude-code:<session>`, `codex:project:<dir>`), and the tree runs source → project → agent → subagent.

| `type` | Payload |
| --- | --- |
| `spawn` | `kind` (`source`, `project`, `captain`, `agent`, `subagent`, `tool_call`), `name`, optional `status` |
| `status` | `status` (`working`, `waiting`, `idle`, `failed`, `queued`, `done`), optional `needsYou` |
| `activity` | `turn_start`, `tool_call { callId, name, label }`, `reply_chunk { chars, text? }`, `turn_end { outcome }` |
| `link` | `pr_opened { url }` or `issue { key, url? }` |
| `quota` | `pool`, `usedPct` |
| `despawn` | none |

The feed sends `{ t: "hello", v: 1, entities }` on connect, then `{ t: "event", seq, event }` frames, and `{ t: "notice" }` when an adapter can't read its store.

## What it never sends

- Reply text, unless that adapter was created with `text: true`. Tool labels are built from structure (`git push`, `Edit lights.ts`) rather than the full command unless `text` is on.
- Anything key-like. Every frame passes one redaction point that removes API keys, tokens, JWTs, private keys and the values of secret-looking environment variables (`*_KEY`, `*_TOKEN`, `*_SECRET`, ...). `src/secrets.test.ts` plants secrets in every store and checks the feed, notices, error responses and a built client bundle with its own detector.
