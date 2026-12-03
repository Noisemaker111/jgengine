# LLMville plan

Brief: LLMville is a shared-datacenter economy. Train and evaluate models, serve them, rent compute, or supply other players. Every profession should have something worth selling that another lab would rather buy than make itself. Track the economy work in JON-116.

<!-- suite-score: written by `bun run gen` from proofs/suite-report.json -->
## Suite score

What players must be able to do, proven by headless simulation in `bun test` (`jgengine suite llmville`). This is the headline; the engine coverage table below only hints where the engine has a part.

| Area | Proven | Failing | Not simulatable | Missing | Cut |
| --- | --- | --- | --- | --- | --- |
| onboarding | 0/2 | 0 | 0 | 2 | 0 |
| failure | 0/1 | 0 | 0 | 1 | 0 |
| save | 0/1 | 0 | 0 | 1 | 0 |
| settings | 0/1 | 0 | 0 | 1 | 0 |
| menu | 0/1 | 0 | 0 | 1 | 0 |
| progression | 0/1 | 0 | 0 | 1 | 0 |
| content | 0/5 | 0 | 0 | 5 | 0 |
| tycoon | 0/6 | 0 | 0 | 6 | 0 |
| online | 0/2 | 0 | 0 | 2 | 0 |
| **total** | **0/20** | 0 | 0 | 20 | 0 |

<details><summary>Every required entry</summary>

Genres: tycoon, online. 0/20 proven · 20 missing.

| Entry | Status | What the player does | Detail |
| --- | --- | --- | --- |
| `onboarding.first-goal` | missing | A new game shows a first goal, and the first player action toward it advances it. |  |
| `onboarding.find-features` | missing | A player following the game's own guidance reaches the first use of every core feature. |  |
| `failure.lose-and-recover` | missing | The player can fail (die, lose the run, go broke) and the game puts them back into play at a stated cost. |  |
| `save.continue` | missing | Progress made by playing survives saving and continuing. |  |
| `settings.controls` | missing | The player opens settings and a change (a binding, volume, sensitivity) takes effect. |  |
| `menu.start-and-credits` | missing | The main menu starts a game and shows the credits. |  |
| `progression.runway` | missing | Something new unlocks steadily across the first five hours, up to the progression cap. | no content sheet (proofs/content.ts) |
| `content.item-source` | missing | Every item can be obtained by playing. | no content sheet (proofs/content.ts) |
| `content.item-use` | missing | Every item does something: crafts, equips, eats, places, feeds, sells or summons. | no content sheet (proofs/content.ts) |
| `content.recipes-reachable` | missing | Every recipe and source can actually be used: its inputs, station and unlock are all obtainable. | no content sheet (proofs/content.ts) |
| `content.placeables-place` | missing | Every item that says it can be placed can be placed. | no content sheet (proofs/content.ts) |
| `content.weapons-have-ammo` | missing | Every weapon that fires has obtainable ammo, or needs none. | no content sheet (proofs/content.ts) |
| `tycoon.build-attraction` | missing | Build something customers pay for. |  |
| `tycoon.customers-pay` | missing | Customers arrive, use attractions and pay. |  |
| `tycoon.staff-upkeep` | missing | Staff and upkeep cost money over time. |  |
| `tycoon.breakdowns` | missing | Things break down and need fixing. |  |
| `tycoon.unlock-research` | missing | Research or milestones unlock new things to build. |  |
| `tycoon.bankrupt` | missing | Running out of money has consequences. |  |
| `online.join-shared-world` | missing | A second player joins the same world and each sees the other act. |  |
| `online.persist-account` | missing | A player's progress follows their account across sessions. |  |

</details>
<!-- /suite-score -->

## Direction

- **World.** Start on the open floor of the shared datacenter. The Commons is a shared lounge. Players grow their lab in place, rack by rack; there is no garage tier. Keep first-person movement, the Rune tablet, fictional hardware and the warm miniature-lab art direction.
- **Role choice.** A trainer earns on accepted model work without serving; an operator serves compatible models without training them; a host leases useful GPU time without doing either. These are choices, not classes. Add professions when another player needs to buy their work.
- **Simulation.** Model lineage, evaluation, training work, hardware fit, accepted requests and operating costs explain decisions. Accelerate time and use simulated workloads and money; no real GPUs, model calls, customer data or payment.
- **Continuity.** Keep owned labs, balances, model IDs and world hashes valid. Retain a modest solo path. Losing an auction, missing an eval or pausing operations should leave a recoverable lab.
- **Delivery.** Each phase leaves a playable game. Verify at desktop and 377 CSS px in local Chromium, backed by server tests. Production deployment is separate and requires Jon's explicit go.

## Design brief

**Core decision:** What should I make, operate or supply next, and is it worth the compute, time and cash? A trainer chooses a recipe and shows what improved; an operator chooses a model and price that fit demand; a host chooses which parts of the rig to lease, sell or keep for a future job.

**First session:** Choose Train or Serve, with guidance that can be skipped. Teach one hardware or model decision, show why it worked, and suggest a useful next move. First earnings through either route and shared market handoffs are the first trade phase's acceptance targets, not promises about the existing opening.

**Repeat play:** Review the last receipt, choose the next model run or offer, and queue work without a missed-login penalty. Progress unlocks different options instead of just raising every price. A small specialist can stay small.

## Economy milestones

- [x] **1. Foundations.** Make training authoritative, record actual job inputs, clarify bills and preserve labs through insolvency. Remove old garage copy and replace the forced two-card tutorial with a choice of Train or Serve. Shipped in [#3298](https://github.com/noisemaker111/jgengine/pull/3298).
- [x] **2. The first trade.** One trainer sells a pinned checkpoint license, one server buys it and earns from inference, and one host rents out compute. Bounded simulated counterparties sustain a quiet world. Rights, cash and reservations settle once across reconnects. Shipped in [#3317](https://github.com/noisemaker111/jgengine/pull/3317).
- [x] **3. Scarce equipment and capacity.** Bid on used GPUs, racks and rigs with stated fit and power constraints. Choose interruptible GPU time with portable checkpoints or a firm reservation. Prevent double-booking, duplicate ownership and starter-grant transfers. Shipped in [#3318](https://github.com/noisemaker111/jgengine/pull/3318).
- [x] **4. Verified work and dataset supply.** Train with inspectable verifiers, sell independent evals, and supply data that another lab can train on. Revisit facilities work once a larger market shows demand.

### Phase 3: buying equipment and choosing compute risk

- Bid for a used GPU, rack or assembled rig from another lab. The seller stakes the actual equipment in the listing. An outbid player gets their hold back, and the winner can collect the equipment into Storage after settlement. A rig preview shows what fits, the GPU mix and its power draw before the buyer commits.
- Spend starter cash at the store and on NPC supply. Earn cash for player trades by serving accepted inference work, delivering NPC GPU work, filling an NPC model order with a fine-tune trained on the lab's own data, or selling to players. Starter grants and prepaid starter-data runs can't fund pass-through transfers.
- A firm booking holds the price for a dated window and reserves a real host slot for the quoted fine-tune. An interruptible bid pays only for slices it wins; a higher bid or a firm window may stop the next slice. If the listing closes, the trainer can move the saved job to an equivalent slot without reserving data again. No finish time is promised for spot work.
- Prove a contested auction with offline settlement, then use the won equipment to host a spot run. Record an outbid checkpoint, a firm delivery on the same slot, and the resumed job producing one model. Check the live Exchange on desktop and touch, with exact wallet and inventory deltas against the backend.

### Phase 4: verified model work

Verified training and independent evals shipped in [#3319](https://github.com/noisemaker111/jgengine/pull/3319).

- Keep a trained model as the parent. Choose between a format-only verifier and one that checks the actual answer, then spend lab data and booked local training time on rollouts. Both can improve their training reward; only a separate, paired holdout can tell the trainer whether the child got better. Show the answers that earned a reward despite being wrong. Keep the parent available to serve and license, even when the child regresses.
- Buy a report on a pinned model version. A different lab can deliver the fixed, blind test suite and earn without training or serving a model. Pay once for the work, even if the model fails; a bounded NPC evaluation order keeps the profession playable in a quiet world.
- Prove the same trained parent can produce a higher-reward shortcut that loses the holdout, and that the better verifier produces a useful child. Walk a desktop trainer and a 377 CSS px evaluator through their respective lab and Exchange controls; verify the report and the exact buyer/evaluator wallet deltas on the server.
- Add data supply first if these jobs put a real price on usable data; extend refurbishment, cooling, or rack space only when there is a use and a buyer, rather than adding storefronts with no demand.

### Phase 4: dataset supply

- A desktop trainer collected 900 tokens for a 500-token starter fine-tune and two 200-token verifier runs. Let a supplier collect those inputs on a GPU while the trainer keeps its card on training. Exchange orders are for 200 or 500 usable tokens, never real files.
- The buyer sets a price and holds earned cash. A different lab delivers the exact tokens from its balance and gets paid in the same transaction. Open requests refund on expiry or lab closure. A small NPC order lets a data-only lab earn in a quiet world; rental-included practice data never enters this market.
- A 377 px touch lab with no models earned $16 from an NPC and $8 from the desktop buyer without leaving data supply. The buyer went from 0 to 200 tokens at delivery with no second cash debit. A local server run then consumed all 200 on the buyer's existing parent and produced a child.
- Keep refurbishment, standalone cooling sales and colocation out of this phase. Used-rig auctions already support cooling, and compute bookings sell real GPU-slot time. The small-lab playtest did not establish demand for repair services, a separate cooling market or room rental; look for persistent wear, cooling limits or space pressure in a larger world before adding those jobs.

## Historical engine port: features

`bun run jgengine has` was run for all 44 features in one call, and every partial was read. "Game" means LLMville's own rules, content or presentation; it stays in the game. Line counts are from today's tree.

| Module (lines) | What it is | Engine owner | Verdict |
| --- | --- | --- | --- |
| `src/settings` (1,060) | Settings modal, graphics preset, reduced motion, keybinds | `core/settings/settingsModel` `createSettingsStore`, `core/settings/accessibilitySettings`, `core/input/bindingOverrides`; modal onto `SettingsSection` / `KeybindingMenu` | covered (M1 store, M3 UI) |
| `src/storage/storage.ts` (192) | Raw localStorage camera look, menu session, stale account keys | `core/game/keyValueStore` `createKeyValueStore` with injected `KeyValueStorage` | covered (M1) |
| World save (Convex tables) | The authoritative shared world | `core/save/hostedWorldStore`, `convex` `createConvexSaveBackend`, `persistServerSnapshot` | partial (M5) |
| `src/movement` (1,301) | First-person controller, touch look, presence sync | `core/movement/movementModel`, `cameraRig`, `solidObstacles` (already imported), shell player movement | covered (M2) |
| `src/runtime` (5,403) | Session shell, engine glue, clock, timers, profiler, HUD bar | `shell` `GamePlayerShell`, `core/time/calendarClock`, `core/time/timerSet`, `core/devtools` `PerfPanel` / `FrameTelemetry` | partial (M2; profiler is a gap) |
| `src/runtime/clock.ts` (72) | Server-offset calendar clock | `core/time/calendarClock`, `core/time/serverTick` | covered (M2) |
| `src/runtime/engineEphemeralTimers.ts` (54) | One-shot UI cue timeouts | `core/time/timerSet` | covered (M2) |
| `src/runtime/runtimePerformance*.ts` (807) + overlay (463) | Per-section frame profiler and jank report | `core/devtools` `PerfPanel`, `perfDiagnose` | gap: per-section timing |
| `src/components/ui` (597) | shadcn-style button, card, panel, progress, toast | `core/ui/kit` tokens, `HudSlots`, `@jgengine/core/hud/kitHud.view` | covered (M3) |
| `src/index.css` (2,353) | Tailwind and the token palette, plus every component style | `core/ui/kit` `customizeKit` tokens; game keeps only its skin | covered (M3) |
| `src/tablet` (1,964) | In-game tablet OS that holds the menus | Windows and app frames from the HUD kit; app content is the game | partial (M3) |
| `src/economy/components` (703) | Bill cards and news tweets | `core/notifications` `createNotificationCenter`, `ToastStack`; injected rng | covered (M3) |
| `src/tutorial` (771) + `packages/game/src/tutorial` (484) | 9-step first-model tutorial | `core/onboarding/onboardingSystem`, `OnboardingCallout`; steps are game content | covered (M6) |
| `src/branding`, `src/seo`, `src/pwa` (512) | Landing page, logo, mascot, meta tags | game | game |
| `src/auth`, `src/user` (2,613) | Better Auth session, character and world creation | Accounts stay on Better Auth. `NewCharacterPane` for character creation (M3). | partial |
| `src/dev` (7,442) | Private level builder and asset workbench; the runtime reads nothing it writes | `@jgengine/editor`, `editor.scene.json`, `core/editor` | covered (M4: delete) |
| `packages/game/src/builder` (1,515) | Pure builder document core used only by `src/dev` | `core/editor` document ops | covered (M4: delete) |
| `packages/game/src/world` (1,601) | City grid, map decor, world model catalog, `cityHash` | Editor scene for placed decor; `cityHash` seeds stay game data | partial (M4) |
| `src/world`, `src/scene` (3,190) | Map app, endless datacenter, diorama props, scene composition | `core/scene/AuthoredScene.draw`, `Minimap`; prop models are game content | partial (M4) |
| `src/build`, `packages/game/src/build` (1,643) | Build mode and placement preview | `core/worldModel/buildTool`, `core/world` `validatePlacement`, `src/runtime/components/PlacementController.tsx` | covered (M4) |
| `packages/game/src/datacenter` (1,622) | Plot claims, placed objects, cell rent | `core/world/territory`, `createPlotPermissions`, `convex/territory` | partial (M5) |
| `src/multiplayer`, `packages/backend/convex/multiplayer` (703) | Presence and world chat | `core/multiplayer/presenceContract`, `convex` `createConvexPresenceSync`, `createConvexGameChatSync` | covered (M5) |
| `packages/backend/convex/jgengine` (266) | Wrappers over the `@jgengine/convex` factories | `convex` `createConvexBackend`, `hostedServer` | covered (M5) |
| `packages/game/src/simulation` (1,169) | Client engine store and reducer | `core/runtime/gameRuntime`, `core/commands/commandRunner`, `core/scene/objectStore` | partial (M2/M5) |
| `packages/game/src/infrastructure` (1,707) | Rack slots, thermal curve, grid hookup tiers, power throttle | Meter `stats/statPool` (heat), Ladder `threshold/thresholds` (hookup tiers), `core/inventory` slots; catalogs are game | partial (M6) |
| `packages/game/src/economy/servingTick.ts`, `servingAdapter.ts`, `servingEconomy.ts` (631) | Serving income per tick, scraping | `core/time/accrueSince`, `core/time/serverTick`, `core/economy` wallet; income formula is game | partial (M6) |
| `packages/game/src/economy/billing.ts`, `billingRates.ts` (214) | Daily and monthly bills, grace period, late fee, APR | Schedule `time/pacedSchedule`, `createResourceLedger`, `createLoanBook` / `buildLoanSchedule` | partial (M6) |
| `packages/game/src/economy/dailyMarket.ts` (103) | One of 5 daily market modifiers, picked by hash | Table `random/pick`, Modifiers `progression/statGraph` | covered (M6) |
| `packages/game/src/economy/frontier.ts` (79) | Frontier benchmark decay | Phases/Schedule `time/`, Modifiers; the curve is game | partial (M6) |
| `packages/game/src/research/researchUnlocks.ts` (137) | Research tiers priced in data tokens | Ladder `threshold/thresholds`, Requirement `rules/predicate`, `core/game/unlocks` | covered (M6) |
| `packages/game/src/models` (2,211) | Training work, stat rolls on reveal, base models | `core/work/jobQueue` (already used), `core/random/rng`; the stats are game | partial (M6) |
| `packages/game/src/store`, `src/store` (637) | Shop catalogs and screen | `core/economy` `createMarket`; catalogs are game | partial (M6) |
| `packages/game/src/user` (315) | Personal upgrades | Modifiers `core/stats/statModifiers` (already used) | covered |
| `src/models`, `src/inference`, `src/infrastructure` UI (5,349) | Model cards, compute assignment app, 3D racks, rack menu | HUD kit windows (M3); 3D rack models and copy are game | game, chrome M3 |
| Shared neighbourhood goal | Five labs build together | `core/world` `createContributionPool` | covered (M6) |
| Sound | None today | `useUiCue`, `createGameMenuSound` | out of this idea |

## Historical engine port: gaps

- **Per-section frame profiler.** `src/runtime/runtimePerformanceProfiler.ts` times named sections: movement, rack animation and webgl. The engine's `core/devtools` has `PerfPanel` and `FrameTelemetry` but no named sections. Build `recordProfileSection(name, ms)` and a ring buffer per section in `packages/core/src/devtools/frameSections.ts`, and give `PerfPanel` a sections tab. LLMville is the first adopter in M2; the game keeps it until then.
- **Recurring bills with grace, late fee and APR.** `createResourceLedger` schedules recurring transactions and `createLoanBook` accrues interest. Nothing yet says that a charge left unpaid past a grace period starts accruing. Add a `dueAfter`/grace policy to `packages/core/src/economy/` beside the ledger and loan book. Do it only when a second game wants bills (Brightway Park's upkeep is the likely one); until then `billing.ts` stays in the game.
- **Convex shared-world save.** `createConvexSaveBackend` writes one save document. LLMville's world is many Convex tables written by authoritative mutations. M5 decides per domain: a domain whose state fits a hosted-world snapshot moves onto `core/save/hostedWorldStore` and `convex/hostedServer`; a domain that must stay a table (claims, chat) keeps its table behind `@jgengine/convex` factories. No engine change until a domain needs one.
- **Schedule part.** `README.md#the-parts` lists Schedule as planned in `time/`. Bills (daily and monthly) and the frontier (per real day) are its adopters. M6 uses `time/pacedSchedule.ts` when the part lands there.
- **Design brief.** The first loop (rack, GPUs, scraping, a fine-tuned model, serving) is proven headless by `packages/backend/test/firstLoop.test.ts` on the backend's own functions. The shell's headless runner still cannot boot the client, whose rules all run in Convex; the brief is written from the backend loop and the browser flow.

## Historical engine port: milestones

Each milestone keeps the game playing, deletes the private code it replaces in the same commit, and ticks itself here. They are ordered by risk, lowest first.

- [x] 1. **Settings and local state on engine parts.**
  - Settings now use the engine settings store: `graphics.quality` and `accessibility.reducedMotion`. Keybinds use engine binding overrides keyed `llmville`. Local camera look and tablet menu state live in one engine key-value store document, with storage injected.
  - A legacy `llmville:app-settings` blob and the per-key `ai-game:*` layout each move over once on first boot. Regression tests cover both.
  - Deleted: `src/storage/storage.ts` (192) and the localStorage code in `src/settings/settings.ts` (446 → 161, with keybind content split into `keybinds.ts`).
  - Accounts and the Convex world are unchanged.
- [x] 2. **Movement and the shell game player.**
  - `/game/$gameId` mounts `GameHost` with `defineGame` in `src/game.config.ts`. The HUD is the shell's `GameUI`, the racks and avatars its `WorldOverlay`, and the endless datacenter its world `environment`; a small session store shares the world view model between the two trees. The shell joins the world server through `createConvexGameTransport`, which replaced `worldServerSession.tsx` and its join gate.
  - Shell first-person camera and walk controller move the player entity; LLMville's standing rule (columns and other players block a step) is a `beforeCommit` hook (`standingStep`). Lighting, fog, tone mapping and FOV are `rendering`/`camera` config. Touch uses the shell's joystick, look pad and tap-to-interact on `controls.prompts`.
  - Keybind overrides moved from `llmville` to the shell's `LLMville` key and `moveBackward` became `moveBack`, once on first boot, with tests.
  - The frame-sections gap was already closed upstream: the engine frame breakdown times every frame callback by its function name, so LLMville's callbacks are named and its F3 overlay is the shell's. The ticking calendar became core `useCalendarClock` (`time/calendarClock.view.ts`), and cue timers run on `createTimerSet`.
  - Deleted the movement controller, input, stepping and touch controls, the profiler, diagnostics overlay and sampler, `clock.ts`, `gameContext.tsx`, `worldServerSession.tsx`, `DatacenterLighting.tsx` and the store's movement-key state (about 3,200 lines deleted, 770 added).
  - Left for later: the offline transport for headless boots and with it the design brief and from-zero flow (play still needs a Convex deployment); the store glue (`gameEngine.ts`, `gameEngineSession.ts`, `engineAccess.ts`, `engineWorldContext.ts`), which goes when LLMville's simulation store moves onto `GameContext`; build mode on `worldModel/buildTool`.
- [x] 3. **HUD on the kit, with tokens.**
  - The palette, fonts and role radii are UI-kit tokens in `src/kit/llmvilleKit.tsx` (`customizeKit` over the paper kit, set as `uiKit`, plus a matching `hudTheme`), put on `:root` at boot so menus and auth read them too. LLMville's own panel, card, button, meter and toast parts draw the glass surfaces and themed card shells (`KitPanel` `data-shell`), with no backdrop blur over the 3D scene.
  - The play HUD is `HudSlots`: cash and tokens are `KitCount` with a rolling `TweenNumber`, model warnings and news tweets are `KitToast`s. The tablet frame is a kit panel shell. Tweets log into the engine notification center and draw their counts from an injected seeded rng; `Math.random` and `setInterval` are gone.
  - Settings turn the shell's settings back on with no gear: the tablet's Settings app and the main menu draw the shell's sound, graphics, field of view and accessibility rows with `SettingsTabs`/`SettingsSection`, then LLMville's keybinds on `KeybindingMenu` and its credits.
  - Engine: `KitCount` takes a node value; rebind actions take a `context`, so keys shared across contexts (arrows walk and page storage) are not conflicts.
  - Deleted `src/components/ui/*` (597), `src/settings/components/*` (614, replaced by 191 lines on engine blocks), `GameHudBar.tsx` (19), `GameResourcePanel.tsx` (153) and `UiHitTestOverlay.tsx` (206). `src/index.css` went from 2,353 to 939 lines of game skin (menus, auth, store cards); the part styles moved into the kit's stylesheet (913).
  - Left for later: one illustrated header per tablet app, and the tutorial guide card still sits outside `HudSlots`.
  - Lands with before/after screenshots in direction A, the miniature lab diorama.
- [x] 4. **World authored in the editor.**
  - `src/editor.scene.json` is the world's authored home. It holds the Commons: a shared lounge around the column at (32, 32) (`COMMONS_CELLS` in `datacenter/layout.ts`), furnished with 30 decor markers (`llmville-decor`, `meta.itemId` and `meta.direction`) that `scene/components/Commons.tsx` draws through `BuildProp`. No lab claims, spawns or starts in it, and a piece on a cell a lab held before it existed gives way. The endless datacenter around it stays runtime-owned (`src/scene-ownership.json`): it is re-tiled around the player and its column lattice is a movement, placement and spawn rule; claims, racks and build items are player data in Convex.
  - Build mode checks placement with core `validatePlacementBounds` (new, beside `validatePlacement`); a test pins the old verdicts. `worldModel/buildTool` also needs `GameContext`, so it waits for M2 too.
  - Deleted `src/dev` (7,457), `packages/game/src/builder` (1,516), `vite.devPlugins.ts`, `vite.config.dev.ts`, `builder*.server.ts`, `builderAgent*.ts` and `builderScreenshotApi.ts` (2,515 together), the `/dev/build` and `/dev/assets` routes, the dev-only map decor pipeline (`MapDecor`, diorama props, `mapDecor`, `mapTypes`, `worldBuilder`; 1,703), `public/dev-assets`, the builder icons and `docs/scene-chat.md`.
  - `cityHash` seeds keep their values.
- [x] 5. **Rules on the parts.**
  - Moved: grid hookup is a Ladder; rack heat is a Meter with Ladder badge bands (the duplicate heat curve is gone); the daily bill cadence is the Schedule; research tiers are a Ladder plus a data-token Requirement, and grants use `core/game/unlocks`; the daily market is a Table (new `pickKeyed`) with its numbers as Modifiers; the frontier clamp and decay floor fold as Modifiers; the tutorial step chain runs on `core/onboarding` `createOnboarding`; the neighbourhood goal is a `createContributionPool`. Training stays on `jobQueue`.
  - Prices, rates, saves and the Convex schema are unchanged; new tests pin every value against today's outputs.
  - Rule files lost 131 lines and gained 212 (plus 13 in core `random/pick.ts` and 247 lines of pinning tests). The files stay because they hold LLMville's catalogs and rules.
  - Kept game-side: grace period, late fee and auto-pay in `billing.ts` (until a second game wants bills; the loan book works in integer minor units and amortizes, so it cannot reproduce them). Phases do not fit the frontier: it is a linear rise with no named states. `tutorialMachine.ts` keeps its reducer shell because `simulation/gameEngine.ts` imports it.
- [x] 6. **Shared world on the engine's multiplayer contracts and the Convex adapter.**
  - Poses ride the shell's presence lane: `createConvexBackend` with `createConvexPresenceSync` over `presence:list/sync/leave` (engine `createPresenceFunctions` on `jgPoses`). LLMville draws the rows through the new `scene.RemotePlayers` seam (`agent/components/RemoteAgents.tsx`), adding offline residents and feeding the walk rule. `ensureHumanPresence` stamps lab, name and spawn once on entry; the player entity spawns only after, so no pose is sent from the origin.
  - Chat runs on the engine chat contract (now `createConvexGameChatSync`, a `ChatSync`, over `worldChat:messages/sendMessage`, engine `sendChatMessage`/`recentChatMessages`), with author names on `ChatMessage.fromLabel`. The bot API (`ensureHumanPresence`, `syncPlayerPosition`, `listOnlinePresences`, `worldChat:send/recent`) keeps its shape; rows now store body yaw and the bot API converts camera yaw in and out.
  - Claims were already on `convex/territory`, and placed objects on the engine's `jgWorldChunks`. No other domain fits a hosted-world snapshot: each is a table written by authoritative mutations, so none moved to `hostedWorldStore`.
  - Engine: presence `checkpoint` (lab's last position on sync and leave), presence leave on last unsubscribe and unload, `scene.RemotePlayers`, `helpers.findServer`, `ChatMessage.fromLabel`, each with a test.
  - Deleted `src/multiplayer/*` (76 deleted; the chat UI and neighbourhood card moved to `src/chat` and `src/community`), `movementPresence.ts` and `PresenceSyncController.tsx` (250), `jgengine/world.ts` (31), the inert `presenceSync` glue and `PresenceTransportProvider`; `worldPresence.ts` 398 → 218. `jgengine/runtime.ts` and `worldObjects.ts` moved to `convex/` root so the engine's default `runtime:*` paths apply. About 880 lines deleted, 520 added. The "another session" banner went with the old presence feed.
  - Production switch (M7): no new env vars, no schema or index change, no new migration. Function paths changed: `jgengine/runtime:*` → `runtime:*` (crons follow), new `presence:list/sync/leave` and internal `presence:saveLastWorldPosition`, new `multiplayer/worldChat:messages/sendMessage`; removed `multiplayer/worldPresence:snapshot/tick/leaveHumanPresence`. Deploy Convex, then the Worker right after; open tabs on the old build need a reload. Existing pose rows hold camera yaw for at most the 4-minute reap window. Run `multiplayer/worldChat:migrateLegacyMessages` until `remaining` is false if prod still has `worldChatMessages` rows.
- [ ] 7. **Production deployment remains separate.** The manual workflow is described in the README. These repository milestones do not authorize deployment.
