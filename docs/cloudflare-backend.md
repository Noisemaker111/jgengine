# Cloudflare backend

JGengine games that need a server run it on Cloudflare: a Worker in front of Durable Objects. The game
author writes tables, queries, mutations, scheduled work and HTTP routes against `@jgengine/cloudflare/server`;
the engine generates the Worker, its Durable Object classes and its Wrangler config. Nobody writes
Cloudflare code, and nothing is billed outside the Cloudflare account the game deploys to.

`@jgengine/cloudflare` is private until it is published with a release; games in this repository run its
source like every other package. This replaces Convex as the engine's managed backend. `@jgengine/convex` is deprecated: it keeps working
for existing deployments, receives no new features, and has no in-repo game consumer once LLMville moves.

## What a game writes

```text
games/<id>/backend/
  schema.ts      defineSchema({ tables... }) with typed fields and indexes
  functions.ts   export const functions = { bills, world, ... } (the modules the client can call)
  *.ts           query / mutation / internalQuery / internalMutation / action / httpAction
  crons.ts       cronJobs().interval(...)
  http.ts        httpRouter().route(...)
```

and declares it in `jgengine.json`:

```json
{ "backend": { "entry": "backend/index.ts" } }
```

`backend/index.ts` is one call: `export default defineBackend({ schema, functions, crons, http, auth })`.

The server API keeps the shape Convex users know: `v` validators, `defineTable(...).index(name, fields)`,
`ctx.db.query(table).withIndex(name, q => q.eq(...).gt(...)).order("desc").take(n)`, `paginate`,
`ctx.db.get/insert/patch/delete/normalizeId`, `ctx.scheduler.runAfter/runAt/cancel`, `ctx.auth.getUserIdentity()`,
`ctx.runQuery/runMutation` in actions and HTTP actions. That choice is deliberate: it is a good model for
an authoritative game backend, and it let LLMville's 9,000 lines of server code move with import changes
rather than a rewrite. It is a subset, documented below, not an emulation of every Convex feature.

## Runtime shape

```mermaid
flowchart LR
  Browser -- "WSS /_jg/sync" --> Worker
  Browser -- "HTTPS /_jg/auth, /api/*, game routes" --> Worker
  Worker -- "stub.fetch" --> World["World Durable Object (one per backend)"]
  Worker -- "stub.fetch" --> Room["Room Durable Object (one per room id)"]
  World --- SQL[("DO SQLite: documents, index entries, scheduled jobs, accounts")]
  Room --- RSQL[("DO SQLite: hosted world snapshot")]
```

- **World Durable Object.** One instance per deployment (`idFromName("world")`) owns every table. Each
  function call runs serially inside it, so a mutation is atomic and serializable without optimistic
  retries. Writes go straight to SQLite with an undo log; a mutation that throws is rolled back before the
  next call runs. Storage is the Durable Object's own SQLite (point-in-time recovery for 30 days, 10 GB per
  object), not D1, so a deployment needs only a Workers token and each Worker name gets its own data.
- **Realtime.** The client opens one WebSocket to `/_jg/sync`. It subscribes to queries by name and
  arguments; after every committed mutation, scheduled job or cron run, the object re-runs the
  subscriptions whose read set (the tables they read) was written, and pushes a result only when it changed.
  Mutations, actions and one-shot queries travel the same socket with request ids. A dropped socket
  reconnects with backoff and resubscribes; the client keeps the last result until the new one arrives.
- **Scheduling.** `runAfter`, `runAt` and `cancel` store jobs in a `_scheduled_functions` table; crons are
  interval jobs kept in the same table. One Durable Object alarm is always set to the earliest due job. A
  job runs as an internal mutation, and its id is a normal document id, so games can store and cancel it.
- **Idle.** When no socket or request has touched the object for `idleAfterMs` (default 10 minutes) crons
  stop re-arming; one-shot jobs still fire at their time. The next request restarts the crons, and game
  ticks catch up from their stored anchors as they already must after any outage. This keeps an idle
  preview from billing a Durable Object every second.
- **Room Durable Objects.** Games with live, high-rate simulation (Harbor Heat co-op) keep using the
  engine's WebSocket protocol (`@jgengine/ws`): `createHostRouter` and `createWorldGameHost` run unchanged
  inside a Room object addressed by room id, with a `HostedWorldStore` over its SQLite and an alarm-driven
  tick while seats are held. `cloudflare({ rooms: true })` resolves to the existing `createWsBackend`
  against `wss://<worker>/_jg/rooms/<roomId>`. Rooms ship after the world object; Harbor Heat's adoption
  is coordinated with its owner.

### Indexes

Each index entry is a row `(table, index, key BLOB, id)`. The key is an order-preserving byte encoding of
the indexed fields followed by `_creationTime` and `_id`, so SQLite's byte comparison gives Convex's
order: missing < `null` < numbers < booleans < strings < arrays < objects. `eq`, `gt`, `gte`, `lt`, `lte`
on a prefix of the fields become one key range. Dotted paths (`"highBid.owner"`) index nested fields.
`eq(field, undefined)` matches documents without the field and `gt(field, undefined)` those with it, as in
Convex. `by_creation_time` and `by_id` exist on every table.

### Accounts and identity

Accounts are engine-owned and live in the world object's `_accounts` and `_sessions` tables:

- **Guest**: `POST /_jg/auth/guest` creates an anonymous account and returns a session.
- **Email and password**: sign up, sign in, and upgrading a guest in place (the account id, and so every
  game row keyed by it, is kept). Passwords use PBKDF2-SHA256 from WebCrypto; imported better-auth scrypt
  hashes are verified with scrypt and rewritten to PBKDF2 at the next sign-in.
- **Sessions** are HMAC-SHA256 JWTs signed with the deployment secret `JG_AUTH_SECRET`, sent on the
  socket's `auth` frame and as a bearer token over HTTP. `ctx.auth.getUserIdentity()` returns
  `{ subject, tokenIdentifier, isAnonymous, email?, name? }`.
- **Extra issuers**: a backend can register RS256 JWT verifiers (LLMville's bot tokens). Their claims
  appear on the identity unchanged.
- Google sign-in is not built yet; LLMville had it only behind unset env vars.

### HTTP surface

| Path | What |
| --- | --- |
| `/_jg/sync` | Realtime WebSocket |
| `/_jg/auth/*` | Guest, sign-up, sign-in, sign-out, session refresh |
| `/_jg/deployment` | `{ backend: "cloudflare", version }`, for tools and smoke tests |
| `/api/query`, `/api/mutation`, `/api/action` | `{ path, args }` with a bearer token: scripts and bots |
| anything else | The game's `httpRouter` routes, then 404 |

## Tooling

- `jgengine dev` sees `backend` in `jgengine.json`, generates `.jgengine/backend/` (Worker entry,
  `wrangler.json` and a `tsconfig.json` mapping engine packages to source), starts `wrangler dev` on a free loopback port with a local secret, and passes the
  URL to Vite as `VITE_JG_BACKEND_URL`. Local data persists in `.jgengine/backend/state/`.
- Tests use `createTestBackend(definition)` from `@jgengine/cloudflare/test`: the same store, scheduler
  and auth on `bun:sqlite`, in memory, with `withIdentity`, `run(ctx => ...)`, `finishInProgressScheduledFunctions()`
  and the system clock.
- `jgengine deploy --preview` uploads the static client to Pages, as before, and, when the game declares a
  backend, a Worker named `jgengine-preview-<game>-<branch>` with its own Durable Objects. The client is
  built against that Worker's URL. Script names outside the `jgengine-preview-` prefix are refused.

## Previews

The repository preview workflow (`docs/previews.md`) publishes one backend Worker per game with a backend,
per branch: `jgengine-preview-llmville-main` and `jgengine-preview-llmville-pr-<N>`. Each has its own
Durable Objects, so its data starts empty and never touches another branch or production. The build job
bundles each backend without credentials (`scripts/preview-backends.ts bundle`); the publish job deploys
that bundle from main's code, writes the Worker URLs into `__preview.json` as `backends`, and opens the
preview's CSP to exactly those origins. Fork PRs get no Worker. A closed PR's Workers are deleted
(`preview-cleanup.yml`). The workflows need secret `JGENGINE_PREVIEW_CF_WORKERS_TOKEN` (Account: Workers
Scripts Edit) and variable `JGENGINE_PREVIEW_CF_WORKERS_SUBDOMAIN` (the account's workers.dev subdomain) in
the `jgengine-preview` environment; without them, previews stay static and games show their no-backend
message.

## Limits

- One world object serializes every call. That is what makes mutations simple, and it caps a deployment at
  roughly one object's throughput (on the order of a thousand small calls per second). Shard by world when a
  game outgrows it.
- Realtime invalidation is by table. A busy table re-runs every subscription that reads it; queries should
  stay index-bounded.
- `ctx.db.system` reads `_scheduled_functions` (crons excluded), in Convex's shape.
- Not supported: search and vector indexes, file storage, schema validation on write,
  Node-only APIs in functions.

## Moving a Convex game

1. Replace `convex/server`, `convex/values` and `./_generated/*` imports with `@jgengine/cloudflare/server`
   and the backend's own `schema.ts` types (`Doc<"games">`, `Id<"games">`).
2. Replace `convex/react` with `@jgengine/cloudflare/react` (same hook names) and better-auth with
   `@jgengine/cloudflare/auth`.
3. Replace `convex-test` with `@jgengine/cloudflare/test`.
4. Import production data with `jgengine backend import <convex-export.zip>`: it keeps document ids,
   `_creationTime`, accounts and password hashes, so every saved lab loads unchanged.
