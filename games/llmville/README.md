# LLMville

<!-- suite-score: written by `bun run gen` from proofs/suite-report.json -->
Game suite: **0/20 proven · 20 missing** · `jgengine suite llmville`
<!-- /suite-score -->

A cosy co-op AI-lab tycoon set in a shared datacenter. Start on the open floor, place your
first rack, and choose whether to train a model or earn by serving one. Grow your lab
next to other players and their LLM bots.
Live at [llmville.com](https://llmville.com).

LLMville is a three-part app rather than a single Vite game: this folder is the web
client (the engine UI runtime, its own screen list), `packages/game` is the shared pure game logic
(`@llmville/game/*`, imported by both sides) and `packages/backend` is the Convex backend
(accounts through Better Auth, world state, the authoritative gameplay mutations).

## Design checklist

Every price, rate and requirement below lives in `packages/game/src/` (catalogs and balance)
and is enforced by the Convex mutations in `packages/backend/convex/`.

- **Core loop.** Buy a rack ($200) and place it, which founds your plot; buy GPUs (Sprout 60,
  $480) and install them in rack slots; dedicate each GPU to a job: collect data, train
  models, or serve an unlocked base or revealed fine-tune. Serving earns in-game money
  based on throughput and token value, with the TFLOPs and VRAM of the assigned cards.
- **Progression.**
  - [x] Data tokens research better hardware, from the Sprout 70 (75 tokens) to the
        Cairn CR72 (27,000 tokens), plus water-cooled racks and rack coolers.
  - [x] Base models unlock by licence or data (Farweld Index for $200, Farweld Archive at 5,000 data);
        each fine-tune commits 1x to 4x the minimum data and rolls the model's stats on reveal.
  - [x] Placing more items grows the plot's tiled footprint; upgrades and store tiers unlock.
  - [x] Optional Train and Serve quick-start guides, and a shared "neighborhood of makers" goal (5 labs).
- **Failure states.** Utilities and floor rent are charged once per online game day. After
  the grace period, late fees accrue for a limited time. Unpaid bills never sell gear or
  erase the lab: keep earning, reduce installed power or sell spare stock by choice. A
  model nobody serves earns $0, and served income decays as the global frontier rises.
- **First session.** Both guides start with a rack and one Sprout 60. For Train, collect books
  until you have 500 data tokens, move the card to Train models, start a Lanternwick Mini
  fine-tune, and reveal the result. No serving step is required. For Serve, launch the
  already-unlocked Lanternwick Mini in the model library, then assign your GPU to its serving
  lane for token income. No fine-tune is required. Switch or skip the guide at any point;
  your lab stays as it is. Later you can research faster cards and run jobs in parallel.
- **First trade.** In the tablet's Exchange, rent a spare GPU for a fixed two-minute fine-tune
  or list an installed idle slot. Rent is held at booking and settles after delivery; a
  failed booking returns the held cash and reserved data. A trainer can sell serve-only
  licenses for a revealed checkpoint. Buyers keep access to that exact version after the
  listing closes and can deploy it to earn per accepted app output token on compatible GPUs.
  When no other lab is trading, limited NPC offers serve each role.
- **Design pillars.**
  - Feel: a cosy plot that grows one placed piece at a time.
  - Density: every machine is busy on a job you assigned and its output is visible.
  - Progression: numbers that compound into the next unlock tier.
- **Gap to target.** No sound yet, and bots need the agent REST API and a key.

Loop proof: `packages/backend/test/firstLoop.test.ts` exercises the original full production
chain, including a trained model that earns, against the backend's own functions in memory
(`convex-test`). The client and game-logic tests exercise the one-GPU openings separately.
`packages/backend/test/firstTrade.test.ts` exercises the three-lab lease, license and serving
chain, with retries and reconnects, against the same authoritative functions.

## Develop

From the repository root, after `bun install --frozen-lockfile`:

```sh
# 1. Backend: a local Convex deployment with no account (state lives in packages/backend/.convex)
cd games/llmville/packages/backend
CONVEX_AGENT_MODE=anonymous bunx convex dev --typecheck disable
#    once, in another shell:
CONVEX_AGENT_MODE=anonymous bunx convex env set BETTER_AUTH_SECRET <any 64 hex chars>
CONVEX_AGENT_MODE=anonymous bunx convex env set SITE_URL http://localhost:3001

# 2. Web: games/llmville/.env.local holds VITE_CONVEX_URL=http://127.0.0.1:3210 and
#    VITE_CONVEX_SITE_URL=http://127.0.0.1:3211
bun --cwd=games/llmville run dev        # http://localhost:3001 (strict port: auth trusts it)
```

From `games/llmville`, run the browser opening proof against that local pair:

```sh
bun ../../scripts/drive-dev.ts --url http://localhost:3001 --flow from-zero
bun ../../scripts/drive-dev.ts --url http://localhost:3001 --flow from-zero --device mobile --width 377
```

Against the same local backend, run `--flow first-trade` with `?proofRole=host` and then
`?proofRole=trainer` on the desktop URL. The host lists a real idle slot, and the trainer
rents it and publishes a checkpoint. Run the base URL with `--device mobile --width 377`
to buy and serve that checkpoint from a third guest account.

Sign up with any test email on the local backend, or play as a guest. `bun run test games/llmville`
covers the web client and `@llmville/game`; `bun --cwd=games/llmville run check-types` and
`bun --cwd=games/llmville/packages/backend run check-types` check the client and the Convex functions.

All UI draws on Rune-native primitives (`src/ui/`, see `docs/rune-port.md`). The headless play
test `src/ui/play.test.tsx` mounts the real screens and tablet with a stubbed backend and walks
the game by pressing actions; `proofs/runeUiFixture.tsx` samples any screen's native spec.

## Where the code lives

- `packages/game/src/<domain>/` - catalogs, balance, placement and simulation, no React or Convex.
- `src/<domain>/` - the web client's domain UI (`components/`) and runtime adapters.
- `packages/backend/convex/` - schema, auth, permissions and gameplay: `models.ts` (unlock,
  training, stat rolls), `serving.ts` and `world.ts` (income and the world read-model),
  `inference.ts` (GPU job assignment), `frontier.ts`, `dailyMarket.ts`, `market.ts` (economy),
  `bills.ts` (bills). `runtime.ts` and `presence.ts` call the `@jgengine/convex` factories; `multiplayer/` wires
  presence and chat.

## Deployment

llmville.com today runs an older Worker (D1, Durable Objects, crons) that this repository never
deployed. This client is declared in the repository's Cloudflare stack (`alchemy.run.ts`, Convex
`adorable-oriole-506`): `bun run cloudflare deploy <name>` builds it and serves it on a throwaway
`workers.dev` address. Production stays on the older Worker until `LLMVILLE_TAKEOVER` in
`alchemy.run.ts` is turned on; deploy the Convex backend first (`bunx convex deploy` in
`packages/backend`), then `bun run cloudflare deploy`.

## Shared-world storage upgrade

From `packages/backend`, run each internal migration against the intended deployment until it
reports `remaining: false`:

```sh
bunx convex run --prod datacenter:migrateLegacyClaims '{}'
bunx convex run --prod multiplayer/worldChat:migrateLegacyMessages '{}'
bunx convex run --prod clientErrors:migrateLegacyReports '{}'
```

Omit `--prod` for a development deployment. Each is a manual one-shot, not a cron; batches move
at most 128 rows and read at most 2 MiB, and a retry continues without duplicating rows. Only
when all three source tables are empty remove `datacenterClaims`, `worldChatMessages` and
`clientErrorReports` from the schema along with these migration exports.
