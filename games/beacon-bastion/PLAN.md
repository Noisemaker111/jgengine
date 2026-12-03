# Do Not Disturb plan

Brief: "Ordinary working humans defend the last analog town against marching technology." Rebuild the
`beacon-bastion` tower defense (folder and package id unchanged) into Do Not Disturb: workers in work
outfits with voice lines are the towers, technology is the enemy, and technology fights back without
shooting — it distracts workers with notifications.

<!-- suite-score: written by `bun run gen` from proofs/suite-report.json -->
## Suite score

What players must be able to do, proven by headless simulation in `bun test` (`jgengine suite beacon-bastion`). This is the headline; the engine coverage table below only hints where the engine has a part.

| Area | Proven | Failing | Not simulatable | Missing | Cut |
| --- | --- | --- | --- | --- | --- |
| onboarding | 2/2 | 0 | 0 | 0 | 0 |
| failure | 1/1 | 0 | 0 | 0 | 0 |
| save | 1/1 | 0 | 0 | 0 | 0 |
| settings | 1/1 | 0 | 0 | 0 | 0 |
| menu | 1/1 | 0 | 0 | 0 | 0 |
| progression | 1/1 | 0 | 0 | 0 | 0 |
| content | 4/4 | 0 | 0 | 0 | 1 |
| td | 5/5 | 0 | 0 | 0 | 0 |
| **total** | **16/16** | 0 | 0 | 0 | 1 |

<details><summary>Every required entry</summary>

Genres: tower-defense. 16/16 proven · 1 cut.

| Entry | Status | What the player does | Detail |
| --- | --- | --- | --- |
| `onboarding.first-goal` | proven | A new game shows a first goal, and the first player action toward it advances it. | proofs/sim/first-goal.proof.ts |
| `onboarding.find-features` | proven | A player following the game's own guidance reaches the first use of every core feature. | proofs/sim/find-features.proof.ts |
| `failure.lose-and-recover` | proven | The player can fail (die, lose the run, go broke) and the game puts them back into play at a stated cost. | proofs/sim/lose-and-recover.proof.ts |
| `save.continue` | proven | Progress made by playing survives saving and continuing. | proofs/sim/save-continue.proof.ts |
| `settings.controls` | proven | The player opens settings and a change (a binding, volume, sensitivity) takes effect. | proofs/sim/rebind-promote.proof.ts |
| `menu.start-and-credits` | proven | The main menu starts a game and shows the credits. | proofs/sim/menu-credits.proof.ts |
| `progression.runway` | proven | Something new unlocks steadily across the first five hours, up to the progression cap. | content check |
| `content.item-source` | proven | Every item can be obtained by playing. | content check |
| `content.item-use` | proven | Every item does something: crafts, equips, eats, places, feeds, sells or summons. | content check |
| `content.recipes-reachable` | proven | Every recipe and source can actually be used: its inputs, station and unlock are all obtainable. | content check |
| `content.placeables-place` | proven | Every item that says it can be placed can be placed. | content check |
| `content.weapons-have-ammo` | cut | Every weapon that fires has obtainable ammo, or needs none. | Worker attacks do not consume ammunition. The attack itself is exercised by td.place-tower. |
| `td.place-tower` | proven | Place a defense and it attacks enemies in range. | proofs/sim/place-tower.proof.ts |
| `td.waves-escalate` | proven | Waves grow harder as the game goes on. | proofs/sim/waves-escalate.proof.ts |
| `td.upgrade-tower` | proven | Upgrade a placed defense. | proofs/sim/upgrade-tower.proof.ts |
| `td.leak-lose` | proven | Enemies that get through cost lives, and running out loses. | proofs/sim/leak-lose.proof.ts |
| `td.economy` | proven | Defeating enemies earns currency to build more. | proofs/sim/economy.proof.ts |

</details>
<!-- /suite-score -->

## Direction
- Reuse the TD machinery: plots, two roads, waves, purse (cash), held-wave pay, mending (coffee break),
  difficulties (Part-Time / Full-Time / Overtime), save slots (Maple / Elm / Oak Street), co-op world.
- Lives are the town's Attention Span.
- Core twist: Distraction. Phones, watches, speakers and chatbots ping workers; a hit worker looks at their
  phone and stops working unless a Teacher snaps them out, a Librarian hushes the ping, or a Monk keeps
  them present.
- Out: renaming the folder or package id.
- Done scenario: a player hires a mixed crew, learns to answer notifications (Teacher/Librarian/Monk),
  cameras (kill them first), heat (Firefighter) and power (Electrician), and beats the Data Center and
  The Cloud on Full-Time.
- Pillars: readable comedy; every enemy asks for a different answer; distraction is pressure, not a stun-lock.
- Anti-pillars: grim tone; shooting enemies; hidden numbers.
- Falsifier: if a crew with no distraction answer does as well as one with Teachers/Librarians/Monks,
  distraction is not doing its job.

## Design brief
- Core loop (30 s): hire on a plot, watch who gets distracted, answer the tech on the street.
- Session loop: twelve waves, the server rack at 6, the Data Center at 12; the end-of-day card banks cash
  and offers a perk.
- Long loop: a season of districts (each held one opens the next), the union hall's hires, training and
  town upgrades bought with dues, stars per shift seating the Town Council; Overtime (endless) is the replay target.
- Second 0: $150 and four trades in the union; the first wave is earbuds and phones.
- Onboarding: the wave preview names traits (notifications, flyers, armor, cameras, heat, power) with glyphs.
- Pace: a new tech kind every wave through wave 6, then composed mixes of the late roster.

### First 10 minutes
- 0:00 Hire a Barista and a Farmer; "Open for business".
- 1:00 Wave 1: earbuds swarm, phones ping — the first distracted worker with a phone over their head.
- 2:00 Wave 2: drones fly; baristas can't reach them, farmers can.
- 4:00 Wave 3: smart speakers distract everyone around them; first "Installing Update…".
- 6:00 Wave 4: a Lookout cam spots a worker; kill it first.
- 8:30 Wave 5–6: fridges, routers, and the server rack restoring backups until an Electrician stands near.

### Content budget
- 14 workers × (2 promotions + 2 careers × 2 steps), each with place/fire/distracted/promote lines.
- 18 tech kinds including the server rack miniboss, the Data Center and The Cloud.
- 6 authored waves, 5 composed from 5 squad patterns, 1 authored finale.

### Systems
- Distraction: worker status runtime (`session.workers`): distracted, spotted, overheated.
- Wet + shock, armor crush, freezes, scalds: tech status runtime.
- Data Center power: drained by nearby Electricians; then it takes full damage; on death it becomes The Cloud.

## Features
- Plots, workers, promotions, sale — `@jgengine/core/worldModel` (`defineGameSpec`, `upgradePaths`)
- Waves and pressure — `@jgengine/core/waves/encounter`, `pressure`, `waveCountdown`
- Damage chart — `@jgengine/core/combat/damage/damageTable`
- Statuses on tech and on workers — `@jgengine/core/combat/statusRuntime`
- Boss phases — `@jgengine/core/ai/phaseLadder`
- Voice lines — `ctx.scene.entity.floatText`
- Procedural tech bodies — `scene.renderEntity` + `EngineDrawMount`
- HUD — Rune JSX (`@jgengine/core/ui/rune`)

## Gaps
- Statuses on placed structures (worker Distraction) is a one-adopter mechanism kept local in
  `session.ts` (`WORKER_STATUSES`) on the engine status runtime; a second adopter should move it upstream.
- Speech bubbles: the engine has no world-anchored speech-bubble primitive (`jgengine has "speech bubble"`
  is a gap); voice lines use floating text.

## Milestones
- [x] 1. Reskin and rebuild: damage chart, 14 workers, 18 tech kinds, distraction, waves, scene, HUD.
- [x] 2. Balance pass (headless `balance.test.ts`) and tests for the new mechanics.
- [x] 3. Depth: a season of three districts, the union hall, Overtime through the eras, campaign-curve balance.
- [ ] 4. Playtest pass: voice-line frequency, distraction feel, Data Center readability, the season's length.
- [ ] 5. A worker animation for "looking at the phone" instead of the floating phone alone.
- [ ] 6. A fourth district: the Mall, with an escalator that splits the road.

## Handoff
- Done: the README checklist, the review rounds (skin tones, Rune speech bubbles, RTS camera, denser
  signed town, lanes, the Data Center tower), and the depth rounds:
  - Season (`season.ts`, `travel.ts`): Main Street, Downtown Grid, School Campus in order, each held
    district opens the next; best stars per district on the career; the end-of-day board's season map
    picks the next day's district and travelling hands the career across the scene-set rebuild.
  - School Campus (`school.scene.json`): schoolyard loop, bus lane, recess bell (slow near the yard,
    a chalk ring and a crowd of kids while it rings), 1.3x tech.
  - Downtown: a north-road surge from wave 6 and thirteen plots instead of a toughness bump.
  - Union hall (`union.ts`): four starter trades, dues from every day, hires, training, town upgrades.
  - Overtime (`waves/endless.ts`, `waves/mode.ts`): endless through dial-up, smartphones and AI; the
    career's board and the title's Overtime Board. The old Overtime difficulty is Double Shift.
  - Balance: `balance.test.ts` plays a whole career from zero (season kept in about five days) and an
    Overtime night (falls around wave 20); `proofs/flows/from-zero.flow.ts` passes headless.
- Maps are an engine scene set (`createSceneSet`/`withSceneSet`, `@jgengine/core/editor/sceneSet`); the
  JSX host discards nested Rune surfaces on a keyed remount (`Host.discard`). Edit a map with the editor
  CLI's `--scene <file> --save`; the towers table lives in `editor.scene.json`. `bindScene` also binds the
  map identity (`activeMap()`), so a headless `game.scenes.build(id)` runs that district's rules.
- Lawn Order (ember-command) can adopt the same scene set for its maps: declare the set, wrap
  `defineGame` in `withSceneSet`, author each map with `--scene`.
- Sinks (`sinks.ts`): gear, Power Outage, Free Wi-Fi Off, spare lots; Overtime ends with its lots
  staffed and cash under 1500. Balance tests assert ranges, not exact values.
- Browser flows (`ui-menus`, `ui-play`, `to-first-defense`, `reload-mid-run`, `district-trip`) pass with
  a warm daemon and `--timeout 440`. Software Rune draws about a frame a second here, so the street's
  clock crawls: flows roll it on with the dev-only `dev.advance` command, and press keys or run the
  button's command where a HUD control never settles while tech is moving.
- Fixed by the flows: the title's Streets and Overtime Board buttons refreshed the save index before
  opening their screen, and the refresh's re-render swallowed the push; they now open first.
- Shots: see the latest round's report.
- Suite (ported onto beta 2026-12-02): every tower-defense entry is proven headless by `proofs/sim/*.proof.ts`
  and the content sheet `proofs/content.ts` (trades, their gear, the union hall's ledger as the runway). The
  menus' Settings/Credits, Continue and Back to work run `menu.pane`, `menu.continue` and `run.resume`, and
  Controls rebinds through `settings.rebind`, so a proof plays the same path a click does. A headless save
  skips the scene thumbnail (no page to photograph); the save proof gives the run a page storage in setup.
- Originality pass: the camera tech is the Lookout Cam (`tech_lookout`), not a real camera brand, and no voice
  line names a real app.
