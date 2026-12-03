# @jgengine/cloudflare

The backend for [JGengine](https://github.com/Noisemaker111/jgengine) games that need a server: tables,
queries, mutations, scheduled jobs, crons, HTTP routes, accounts and realtime subscriptions, on a Cloudflare
Worker and Durable Objects. The game writes functions; the engine generates the Worker. Design and limits:
[docs/cloudflare-backend.md](../../docs/cloudflare-backend.md).

```ts
// A whole backend in one file; a game splits it into schema.ts, one file per module, and index.ts.
import { BackendError, defineBackend, defineSchema, defineTable, serverKit, v, type DataModelFromSchema } from "@jgengine/cloudflare/server";

const schema = defineSchema({ notes: defineTable({ owner: v.string(), text: v.string() }).index("by_owner", ["owner"]) });
const { mutation } = serverKit<DataModelFromSchema<typeof schema>>();

const notes = {
  add: mutation({
    args: { text: v.string() },
    handler: async (ctx, args) => {
      const identity = await ctx.auth.getUserIdentity();
      if (!identity) throw new BackendError("Sign in first");
      await ctx.db.insert("notes", { owner: identity.subject, text: args.text });
    },
  }),
};

export default defineBackend({ schema, functions: { notes } });
```

| Entry | What |
| --- | --- |
| `@jgengine/cloudflare/server` | `v`, `defineSchema`, `defineTable`, `serverKit`, `cronJobs`, `httpRouter`, `httpAction`, `defineBackend`, `BackendError` |
| `@jgengine/cloudflare/client` | `BackendClient`: `watchQuery`, `query`, `mutation`, `action`, `setAuth` over one WebSocket |
| `@jgengine/cloudflare/react` | `BackendProvider`, `useQuery`, `usePaginatedQuery`, `useMutation`, `useAction`, `useBackendAuth` on the engine's JSX runtime |
| `@jgengine/cloudflare/accounts` | `createAccounts(url)`: guest, email and password, refresh, sign-out |
| `@jgengine/cloudflare/test` | `createTestBackend(definition)`: the whole backend in memory for `bun test` |
| `@jgengine/cloudflare/worker` | `createBackendWorker(definition)`: what the generated Worker entry calls |
| `@jgengine/cloudflare/engine/server` | The engine's multiplayer host: `jgengineTables()`, `createGameServerFunctions`, `createPresenceFunctions`, `createChatFunctions`, `createLeaderboardFunctions`, `createClientErrorFunctions`, `jgengineCronSpecs`, and the helpers they share |
| `@jgengine/cloudflare/engine/worldPresence`, `.../engine/territory` | Indexed world presence and territory hydration for hosts that own their own auth |
| `@jgengine/cloudflare/engine/createCloudflareGameBackend` | The client half: a `LiveGameBackend` (transport, feeds, presence, chat) over a `BackendClient`; `multiplayer: cloudflare()` resolves to it |

Part of [JGengine](https://github.com/Noisemaker111/jgengine). Apache-2.0.
