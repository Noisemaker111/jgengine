# Wildwire

<!-- suite-score: written by `bun run gen` from proofs/suite-report.json -->
Game suite: **67/67 proven** · `jgengine suite fernwild`
<!-- /suite-score -->

Machine-taming survival on a feral machine island, built on JGengine (folder and package id `fernwild`).
A century ago an automated colony was abandoned with its fabricators running. They kept printing,
repairing and rewriting machines until the island grew a wild machine ecosystem: cable trees, coil
shrubs, wire grass and robots with evolved instincts. You boot on the beach as a salvaged maintenance
android, a lone technician with a multitool and a pocket of fuses. Start it with
`bun --cwd=games/fernwild run dev` from the repository root.

Everything alive is a machine, you included. The technician runs on charge (slot charge pods, biogel
and gel rations), keeps its coolant topped up at any water, holds its hull seal under water, overheats
in hard sun and freezes in the snow, carries a weight limit and spends stamina. A wrecked unit is rebuilt
at its Recharge Cradle. Around that: gathering by tool, schematics and crafting stations, foil, timber
and stone building, circuit-bed farming, storage, spoilage, and 231 spawn zones of machines.

## Machines

- **Discharge, then upload.** A Grounding Club, slingshot stones, EMP arrows or a Mag Bola drain a
  bot's battery. Once it shuts down you jack in and hold the upload: feed it firmware, biogel or
  charge pods while its firewall resists, topping its discharge up with drain spikes. If it recharges
  it reboots wild and the upload is lost. Better feed is a faster, cleaner upload; a sloppy one
  (integrity under 80%) leaves a permanent **quirk** (Stutter Drive, Glass Jaw, Power Hog, Loose
  Wiring, Hoarder, Hothead, Devoted).
- **Seven temperaments**, readable from eye glow: Passive (green), Skittish (yellow), Territorial
  (orange), Aggressive (red), Pack (magenta, hits harder with packmates near), Ambush (violet,
  holds still until you are on top of it), Retaliator (blue, ignores you until hurt).
- **Targeting rules** per species pick who a bot goes for: the loudest, the brightest (a torch at
  night), the richest cargo, the most damaged, other machines, the last attacker, the biggest machine
  (`src/game/data/bots.ts`, scored into the engine creature driver's `focus`).
- **Tricks**: Ticklet swarms drain stamina, Lodestone bites can yank a metal tool from your hand,
  a Klepto steals a stack and blinks away, Arcwire lightning jumps to everything near and doubles
  through water, an Echo Mimic copies the last trick used near it, Choir Drones make every other wild
  bot near them hit harder, Rootkits stand dormant as cable trees until someone chops near them, and the
  Scrapper Tyrant hunts other machines and grows on their parts.
- **Charge and rust.** A bot's charge runs down; it refuels from biogel or pods in its inventory.
  Rain and open water rust it, hard sun overheats it, a roof spares it.
- **Signal Storms.** From the sixth night on, some nights the Root Server broadcasts: every wild bot
  goes Overclocked and a bot left out under the open sky may revert to wild. Park them under a roof.
- **Forging.** Every bot is an anode or a cathode. Set a pair to forge and they print a core; the core
  cures only inside its kind's temperature band and boots a newbuild that takes each stat from one
  parent, with a chance of a mutation that rolls a **glitch**. A newbuild refuels from its own inventory,
  grows to full size, and asks for care now and then; each answered request adds calibration, which
  raises its stats.
- **Behaviour chips**: Follow, Guard Zone, Passive, Escort and Aggressive.
- **Bodies.** Every machine is built in code from the body-plan builder in
  `src/engine-local/creatureBody/bodyPlan.ts` with its machine style (`src/game/data/robotBodies.ts`).

The roster: Mowbot, Ticklet, Craneback, Bulldozaur, Lodestone, Mirrorcat, Watchwing, Arcwire,
Klepto, Rootkit, Thermite Beetle, Homer, Echo Mimic, Choir Drone, Lampjaw, Hoover Leviathan and the
Scrapper Tyrant, plus forty more machines and two guardians: the Hivemind, summoned at the Green Spire,
and the Root Server at the bottom of the Furnace Shaft.

## Controls

WASD move, Shift sprint, Space jump, left click punch or swing what is in hand, E harvest a shrub or
stones (or top up coolant in water), I or Tab the inventory, 1-0 use or equip a hotbar slot, Esc pause.
At a bot: E opens a shut-down or uploaded bot's inventory, E rides a rigged bot and E again gets off.
T whistles your bots to follow, U to Guard Zone. Riding, WASD steers the mount and left click bites.

## Design

Numbers live in `src/game/data/` (items, schematics, technician, harvestables, species); places and
herds (`creature_spawn` markers) live in `src/editor.scene.json` with the coast outlines, `peak`
markers, `ridge` and `river` paths and `biome` outlines (engine `terrain/surveyTerrain`); `src/world.ts`
only says how the plains roll and the ground, sea and sky are drawn. `PLAN.md` has the design brief,
the suite score and the roadmap.

- **Core loop.** Boot on the south beach with nothing. Punch cable trees for foil and a little scrap
  timber, pick coil shrubs for filament and charge pods, pick up stones and flint. Craft a Stone Pick
  and a Stone Hatchet and gather faster, while charge and coolant run down.
- **The Technician's path.** Top left, one step at a time, with a star on the map at its target, from
  the first tree to the Hivemind. `Skip tutorial` hides it.
- **Progression.** Levels give stat points and schematic points; schematics open by level. Tools bias
  the yield: the pick takes foil and flint, the hatchet timber and stone. Danger rises with distance:
  zones near the south beach roll wild levels up to 5, a level more every 50 m out.
- **Farming.** Coil shrubs now and then give a Glowpod Seed Chip; planted in a Circuit Bed it grows only
  while the bed has water (rain, or a Coolant Flask poured in) and slag fertilizer.
- **Firmware.** Wild bots shed spare cores; a Flash Pot flashes five tiers of firmware from them. Each
  species prefers one tier and uploads about five times faster on it.
- **Lost pages and the Logbook.** 21 pages lie at cave mouths, spire feet and summits; E reads one
  for XP. The Logbook tab lists every species met and uploaded and the pages read; the map marks
  unread pages, spires, cave mouths and your bots.
- **Weather and climate.** Each biome has its own air; showers, storms, a heatwave and a cold snap come
  round on a schedule. Rain soaks and chills under open sky; a roof keeps it off; a campfire warms.
- **Supply drops.** Crates fall at 38 drop sites, coloured by place and level-gated, with a beam to
  find them by.
- **The Hivemind.** At the Green Spire's terminal, pay data shards (and, for the harder tiers, trophies
  from Homers, Arcwires, Hoovers, Pylon Walkers and Coilcobras) to be taken to her lair. She spits,
  calls Hive Drones at two thirds and one third, and puppets your bots; beat her for Hive Alloy, a Hive
  Banner and her trophy.
- **Failure.** Charge or coolant empty costs health; heat and cold hurt past the comfort band; at 0
  health the unit is wrecked and rebuilt at its cradle or chosen landing, its bag left at the wreck.
- **Gap to target.** Machines are procedural bodies; the flora still uses the Quaternius nature models
  under machine names; the island's coastline and landmark positions are due to be replaced with an
  original layout (PLAN.md, milestone 17).

Loop proofs: `fernwild-loop`, `fernwild-tame`, `fernwild-build`; `from-zero` plays a new game with keys
and mouse only, no cheats, from the first tree to a ridden craneback.

## Credits

Nature models: Quaternius Stylized Nature MegaKit, CC0 1.0. Machines: built in code from the
body-plan builder, no external models. Technician model: the engine's starter pack. See
[content provenance](../CONTENT-PROVENANCE.md).
