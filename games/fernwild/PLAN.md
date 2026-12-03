# fernwild plan (Wildwire)

Brief: Wildwire, a machine-taming survival game: a salvaged android technician on a feral machine island drains, uploads, rigs and forges wild robots, and everything that grows there is grown circuitry.

<!-- suite-score: written by `bun run gen` from proofs/suite-report.json -->
## Suite score

What players must be able to do, proven by headless simulation in `bun test` (`jgengine suite fernwild`). This is the headline; the engine coverage table below only hints where the engine has a part.

| Area | Proven | Failing | Not simulatable | Missing | Cut |
| --- | --- | --- | --- | --- | --- |
| onboarding | 2/2 | 0 | 0 | 0 | 0 |
| failure | 1/1 | 0 | 0 | 0 | 0 |
| save | 1/1 | 0 | 0 | 0 | 0 |
| settings | 1/1 | 0 | 0 | 0 | 0 |
| menu | 1/1 | 0 | 0 | 0 | 0 |
| progression | 1/1 | 0 | 0 | 0 | 0 |
| content | 5/5 | 0 | 0 | 0 | 0 |
| survival | 9/9 | 0 | 0 | 0 | 0 |
| building | 3/3 | 0 | 0 | 0 | 0 |
| harvest | 3/3 | 0 | 0 | 0 | 0 |
| crafting | 6/6 | 0 | 0 | 0 | 0 |
| taming | 9/9 | 0 | 0 | 0 | 0 |
| creatures | 13/13 | 0 | 0 | 0 | 0 |
| breeding | 4/4 | 0 | 0 | 0 | 0 |
| spawns | 3/3 | 0 | 0 | 0 | 0 |
| boss | 3/3 | 0 | 0 | 0 | 0 |
| cave | 2/2 | 0 | 0 | 0 | 0 |
| **total** | **67/67** | 0 | 0 | 0 | 0 |

<details><summary>Every required entry</summary>

Genres: creature-survival. 67/67 proven.

| Entry | Status | What the player does | Detail |
| --- | --- | --- | --- |
| `onboarding.first-goal` | proven | A new game shows a first goal, and the first player action toward it advances it. | proofs/sim/first-goal.proof.ts |
| `onboarding.find-features` | proven | A player following the game's own guidance reaches the first use of every core feature. | proofs/sim/find-features.proof.ts |
| `failure.lose-and-recover` | proven | The player can fail (die, lose the run, go broke) and the game puts them back into play at a stated cost. | proofs/sim/body-recover.proof.ts |
| `save.continue` | proven | Progress made by playing survives saving and continuing. | proofs/sim/save-continue.proof.ts |
| `settings.controls` | proven | The player opens settings and a change (a binding, volume, sensitivity) takes effect. | proofs/sim/rebind-inventory.proof.ts |
| `menu.start-and-credits` | proven | The main menu starts a game and shows the credits. | proofs/sim/menu-credits.proof.ts |
| `progression.runway` | proven | Something new unlocks steadily across the first five hours, up to the progression cap. | content check |
| `content.item-source` | proven | Every item can be obtained by playing. | content check |
| `content.item-use` | proven | Every item does something: crafts, equips, eats, places, feeds, sells or summons. | content check |
| `content.recipes-reachable` | proven | Every recipe and source can actually be used: its inputs, station and unlock are all obtainable. | content check |
| `content.placeables-place` | proven | Every item that says it can be placed can be placed. | content check |
| `content.weapons-have-ammo` | proven | Every weapon that fires has obtainable ammo, or needs none. | content check |
| `survival.vitals-drain` | proven | Hunger and thirst fall over time and hurt the player at zero. | proofs/sim/vitals-drain.proof.ts |
| `survival.eat-drink` | proven | Eating and drinking restore the meters. | proofs/sim/eat-drink.proof.ts |
| `survival.temperature` | proven | Climate pushes body temperature; clothing, fire or shelter counter it. | proofs/sim/temperature.proof.ts |
| `survival.oxygen-swim` | proven | Swimming under water drains breath; surfacing refills it. | proofs/sim/dive-breath.proof.ts |
| `survival.food-spoils` | proven | Carried food spoils over time into something else. | proofs/sim/food-spoils.proof.ts |
| `survival.respawn-point` | proven | A placed bed or bag becomes where the player wakes after death. | proofs/sim/respawn-point.proof.ts |
| `survival.storage-place` | proven | A storage container can be placed and holds items. | proofs/sim/storage-place.proof.ts |
| `survival.encumbrance` | proven | Carrying more slows the player, and past the limit they cannot move. | proofs/sim/encumbrance.proof.ts |
| `survival.farm` | proven | Plant a seed in a plot; with water and fertilizer it grows a harvest. | proofs/sim/farm.proof.ts |
| `building.place-snap` | proven | Building pieces place, snap to each other and stand. | proofs/sim/build-snap.proof.ts |
| `building.shelter` | proven | A built enclosure shelters the player from weather and cold. | proofs/sim/shelter.proof.ts |
| `building.tiers-durability` | proven | Stronger building tiers resist attacks a weaker tier does not. | proofs/sim/build-tiers.proof.ts |
| `harvest.tool-bias` | proven | The tool used changes what a tree, rock or body yields, and how much. | proofs/sim/tool-bias.proof.ts |
| `harvest.node-respawn` | proven | Depleted trees, rocks and bushes come back after a while. | proofs/sim/node-respawn.proof.ts |
| `harvest.carcass` | proven | A killed creature's body yields meat and hide by tool. | proofs/sim/carcass-harvest.proof.ts |
| `crafting.station-tiers` | proven | Placed stations craft recipes the bare inventory cannot. | proofs/sim/station-tiers.proof.ts |
| `crafting.unlock-spend` | proven | Level-ups give points the player spends to learn recipes. | proofs/sim/craft-learn.proof.ts |
| `crafting.refine-tier` | proven | Raw ore smelts at a fuelled station into a material that opens a stronger tier of tools and building. | proofs/sim/refine-tier.proof.ts |
| `crafting.fuel` | proven | A station that burns consumes fuel and stops when it runs out. | proofs/sim/station-fuel.proof.ts |
| `crafting.preserve` | proven | A preserving container slows spoilage. | proofs/sim/preserve.proof.ts |
| `crafting.tool-wear` | proven | Tools and weapons wear with use, break, and can be repaired with materials. | proofs/sim/tool-wear.proof.ts |
| `taming.knockout-melee` | proven | Knock a creature out by hitting it, feed it, and it becomes yours. | proofs/sim/tame-knockout.proof.ts |
| `taming.ranged-knockout` | proven | Knock a creature out from range with sedative ammo, without standing in its reach. | proofs/sim/tame-ranged.proof.ts |
| `taming.keep-under` | proven | Keep an unconscious creature under with a sedative while it eats. | proofs/sim/tame-keep-under.proof.ts |
| `taming.wake-loses` | proven | An unconscious creature stays out until its torpor, and any sedative still taking effect, wears off; then it wakes up wild and the taming progress is lost. | proofs/sim/tame-wake.proof.ts |
| `taming.preferred-food` | proven | Each species ranks its foods; its favourite tames it several times faster and cleaner than ordinary food. | proofs/sim/tame-favourite.proof.ts |
| `taming.crafted-bait` | proven | A cooked taming food, made from eggs and crops at a station, is the best food for creatures of its tier. | proofs/sim/tame-firmware.proof.ts |
| `taming.passive-feed` | proven | Some creatures tame awake, by offering food without being hit. | proofs/sim/tame-passive.proof.ts |
| `taming.trap` | proven | A trap or snare holds a creature still for taming. | proofs/sim/bola.proof.ts |
| `taming.effectiveness` | proven | A cleaner tame gives a better creature. | proofs/sim/tame-clean.proof.ts |
| `creatures.follow-stay` | proven | Order a tame to follow, stay or guard. | proofs/sim/follow-stay.proof.ts |
| `creatures.fight-alongside` | proven | Tames attack what threatens the player. | proofs/sim/fight-alongside.proof.ts |
| `creatures.work.gather` | proven | Species have gather roles: a tame gathers its specialty resource far faster than the player's best tool. | proofs/sim/tame-gather.proof.ts |
| `creatures.work.haul` | proven | A tame carries weight so the player can haul more. | proofs/sim/tame-haul.proof.ts |
| `creatures.work.lighter-loads` | proven | A specialist tame carries its specialty resource at reduced weight. | proofs/sim/tame-lighter-loads.proof.ts |
| `creatures.work.airlift` | proven | A flying tame picks up a smaller creature or survivor and carries it. | proofs/sim/airlift.proof.ts |
| `creatures.feed-starve` | proven | Tames eat from their own inventory or a shared trough; an unfed tame starves and dies. | proofs/sim/tame-hunger.proof.ts |
| `creatures.guard-base` | proven | Tames left at the base defend it. | proofs/sim/guard-base.proof.ts |
| `creatures.behavior-modes` | proven | Set a tame passive, neutral or aggressive, and it fights accordingly. | proofs/sim/behavior-modes.proof.ts |
| `creatures.level-up` | proven | Tames gain experience and the player spends their levels on stats. | proofs/sim/tame-level-up.proof.ts |
| `creatures.ride.ground` | proven | Saddle a tame and ride it, steering and attacking from its back. | proofs/sim/ride-ground.proof.ts |
| `creatures.ride.fly` | proven | Ride a flying tame: take off, climb, cross terrain that blocks walking, and land. | proofs/sim/ride-fly.proof.ts |
| `creatures.ride.swim` | proven | Ride a swimming tame through water. | proofs/sim/ride-swim.proof.ts |
| `breeding.pair-mate` | proven | Put a male and a female tame together and they produce an egg or a baby. | proofs/sim/breed-mate.proof.ts |
| `breeding.incubate` | proven | An egg hatches only kept at the right temperature. | proofs/sim/breed-incubate.proof.ts |
| `breeding.raise-imprint` | proven | Feed and care for a baby; care raises its quality as it grows. | proofs/sim/breed-imprint.proof.ts |
| `breeding.inherit-mutate` | proven | Offspring inherit their parents' stats, with a chance of mutation. | proofs/sim/breed-inherit.proof.ts |
| `spawns.biome-weighted` | proven | Each region spawns its own creatures in its own mix. | proofs/sim/biome-spawns.proof.ts |
| `spawns.danger-by-distance` | proven | Danger rises the further the player travels from the start. | proofs/sim/danger-distance.proof.ts |
| `spawns.respawn-population` | proven | Killed or tamed creatures are replaced over time. | proofs/sim/respawn-population.proof.ts |
| `boss.summon-arena-reward` | proven | Gather the offering, summon the boss at its altar, win the fight, take the reward. | proofs/sim/boss-reward.proof.ts |
| `boss.phases` | proven | A boss changes how it fights as it is hurt. | proofs/sim/boss-phases.proof.ts |
| `boss.unlocks-progression` | proven | Beating a boss unlocks something no other source gives. | proofs/sim/boss-reward.proof.ts |
| `cave.artifact-run` | proven | Enter a cave, survive it, and take the artifact from its end. | proofs/sim/cave-artifact.proof.ts |
| `cave.hazards` | proven | Caves hold their own dangers: stronger creatures, cold, poison or dark. | proofs/sim/cave-hazards.proof.ts |

</details>
<!-- /suite-score -->

## Design brief

Premise: a century ago an automated colony was abandoned with its fabricators running. They kept
printing, repairing and rewriting machines, and the island grew a wild machine ecosystem: cable trees,
coil shrubs and wire grass, and robots with evolved instincts. You boot on the beach as a salvaged
maintenance android, a lone technician with a multitool and a pocket of fuses.

- Core loop: hit a cable tree, a rock or a coil shrub, see "+3 Foil", fill the bag, craft the next tool that gathers faster.
- Session loop: reach the next upload or build: a Mowbot by minute 5, a campfire and a gel ration by 10, a foil shack by 15, a rigged Craneback by 20.
- Long loop: levels and schematic points open the recipes; uploaded bots level 88 times; forging stacks stats and rolls glitches over generations; caves give the data shards; the Hivemind at the Green Spire is the gate; Signal Storms (from night 6) push you to roof your base.
- Second 0: you boot on Driftwire Beach, the south-west coast, with nothing but the Stone Pick and Torch schematics loaded.
- Onboarding: the Technician's path, top left, one step at a time with a star on the map at its target.
- Pace: something new every 5 minutes.
- Longest cycle: 60 minutes, a day and night; a storm night every few nights.
- Minutes to see everything: 1500

### The technician

The player is a machine too, so the survival meters are a maintenance unit's:

| Meter | Wildwire | Refilled by |
| --- | --- | --- |
| Hunger | Charge: the battery runs down; at zero the unit takes damage | slotting charge pods, biogel, gel rations and firmware |
| Thirst | Coolant: boils off faster in heat; dry, the unit stops repairing and takes damage | topping up at any water, or a Coolant Flask |
| Oxygen | Seal: the hull seal drains under water; empty, the unit shorts out | surfacing |
| Temperature | Overheat and freeze: climate, storms and caves push the core temperature | thermal gear, a campfire, a roof |
| Stamina, weight | Same names, same rules | |
| Death | The unit is wrecked and leaves its frame with the bag | rebuilt at a placed Recharge Cradle, else at the chosen landing |

### Machine systems

| Genre beat | Wildwire | Where |
| --- | --- | --- |
| Knock-out meter | Discharge: club hits, slingshot stones, EMP arrows drain a bot's battery; drain spikes keep it flat | `data/taming.ts`, `knockoutTaming.ts` |
| Taming food | Firmware (5 tiers), biogel and charge pods; a sloppy upload leaves a quirk | `data/firmware.ts`, `data/bots.ts` `rollQuirk` |
| Breeding | Forging: an anode and a cathode bot forge a core, the core cures at temperature and boots a newbuild that mixes its parents' stats; calibration raises its quality; a fresh mutation rolls a glitch | `breeding.ts`, `data/bots.ts` `GLITCHES` |
| Creature food | Charge: drains faster in rain (rust) and hard sun (heat), refuels from inventory | `tameHunger.ts`, `data/bots.ts` `chargeDrain` |
| Night | Signal Storms: wild bots Overclocked, exposed bots may revert | `creatures.ts` `tickStorm`, `data/bots.ts` |
| Stances | Behaviour chips: Follow, Guard Zone, Passive, Escort, Aggressive | `data/bots.ts` `CHIPS` |
| Temperaments | Passive, Skittish, Territorial, Aggressive, Pack, Ambush, Retaliator; eye glow shows which | `data/bots.ts` |
| Targeting | loudest, brightest, richest, weakest, machines, attacker, biggest, scored into the core creature driver's `focus` | `creatures.ts` `wildMind` |
| Saddles | Rigs | `data/species.ts` |
| Carcass yield | Biogel and salvage | `data/items.ts` |
| Flora | Cable trees give foil and scrap timber, coil shrubs give filament and charge pods, circuit beds grow glowpods from seed chips | `data/harvestables.ts`, `data/farm.ts` |

### Roster status

Proven in play by `src/game/machines.test.ts`, `rootServer.test.ts`, `creatures.test.ts` and `base.test.ts` unless noted.

| Bot | Built | Not yet |
| --- | --- | --- |
| Mowbot | passive first upload; Harvest chip trims coil shrubs into filament around its post | |
| Ticklet | pack, stamina-drain bite; uploaded and following, rides your shoulder and patches you up | |
| Craneback | skittish forklift mount with forks, heavy carry; uploaded and near you, its crane lifts the build ghost higher and further | |
| Bulldozaur | tracked dozer with canopy and hazard bumper; ridden, its blade bulk-harvests timber and stone | |
| Lodestone | pack buff, magnetic disarm into its own inventory | |
| Mirrorcat | ambush, targets the weakest; ridden, hunters cannot see you | |
| Watchwing | skittish flyer mount; perches still by day; Guard Zone sentry pings hostiles | |
| Arcwire | amphibious: spawns in the rivers and swims them; chain lightning, doubled in water; swimmer mount; on Guard Zone powers stations | |
| Klepto | steals a stack, blinks 30 m and makes that spot its nest, drawn as a growing heap of loot; down it to get it back | |
| Rootkit | trunk-and-canopy body on root legs; dormant until chopping nearby, then the cable forest stands up | |
| Thermite Beetle | metal-ore gatherer mount with a drill that smelts ore into ingots as it cuts; wild, lies burrowed until you cross its ground | |
| Homer | flyer mount, airlift; flies its cargo to the nearest storage box | |
| Echo Mimic | copies the last trick used near it and turns it on you | |
| Choir Drone | aura: other wild bots near hit harder; the highest-level singer conducts and shields the ring (hits on the others land at a quarter); the Root Server's firewall | |
| Lampjaw | water-only: spawns and stays in deep water off the beaches; ambush, drawn to light, glowing lure antenna | |
| Hoover Leviathan | vacuum whale: panelled tank hull on tracks, ribbed hose, slatted nozzle head, tail fluke; uploaded, a walking base you climb aboard and ride | building on its back |
| Scrapper Tyrant | hunts other machines first, grows on every wreck | |
| The Hivemind | boss at the Green Spire; later phases puppet (freeze) your bots in her lair | turning puppets hostile |
| The Root Server | boots at the bottom of the Furnace Shaft, shock pulse, Choir firewall by phase; destroying it ends the storms | its own arena dressing |

### First 10 minutes

- 0:00 boot on the beach with nothing; teaches moving, looking and punching a cable tree for foil and scrap timber
- 0:30 teaches E on the ground: stones, then filament and charge pods from coil shrubs
- 1:00 the first level from gathering; unlocks the Stone Pick craft and teaches I, schematics and crafting
- 2:00 unlocks the Stone Hatchet schematic; teaches spending schematic points and which tool takes what
- 3:00 charge and coolant fall; teaches topping up coolant at the shore and slotting charge pods
- 4:30 a mowbot on the beach; teaches the discharge upload: punch it flat, pods in its inventory, it is yours
- 5:30 level up; teaches spending a stat point and unlocks the campfire and spear schematics
- 7:00 teaches hunting a mowbot for biogel, stripping the wreck by tool and heating the gel on the campfire
- 8:30 unlocks foil building: a foundation, a doorframe, walls, a ceiling and a door, shelter from rain and cold
- 9:30 teaches the next goal: the Craneback Rig at level 5 and a craneback discharged with fists or a club

### Start state

| Probe | At most |
| --- | --- |
| itemsSeen | 0 |
| taught | 0 |
| tamesSeen | 0 |
| schematicsSeen | 2 |

### Content budget

| Kind | Count |
| --- | --- |
| items | 116 |
| species | 58 |
| schematics | 79 |
| notes | 21 |
| tames | 55 |

### Systems

| System | Probe |
| --- | --- |
| harvesting | gathered |
| crafting | crafted |
| progression | xp |
| survival | drinks |
| taming | tamed |

## Built from the parts

The root mechanism under most of the game: a body holds meters (vitals), sources give it doses
(now, or over seconds, up to a cap), a dose table says what each source gives each kind of receiver,
and a meter crossing a line raises a flag that a rule acts on. A discharge upload is exactly that: a
club, an EMP arrow or a drain spike doses the `torpor` vital (shown as discharge); full raises `unconscious`
(shut down); while down, each food from the species' dose table doses affinity, belly and
ineffectiveness; affinity full raises `tamed` (uploaded).

| Entry | Built from |
| --- | --- |
| taming.wake-loses | discharge drains at its rate, drain-spike doses still landing keep it up; the flag clears only when all of it wears off, then affinity is zeroed |
| taming.effectiveness | ineffectiveness meter; hits and meals dose it; effectiveness 1/(1+x) |
| taming.passive-feed | `AWAKE_TAMES` in the same taming body: E hands it the first food it likes while its belly is empty, affinity builds awake, any hit scares it away (`knockoutTaming.offer`) |
| taming.trap | a `held` meter in the bot's body, dosed by a Mag Bola, draining a second a second; while it holds the bot stays still. Every weapon hit is a dose list (club and EMP discharge, bola hold) |
| creatures.feed-starve | an uploaded bot's charge drains; core `eatWhileRoom` refuels it from its inventory through the `TAME_DIET` dose table; empty, it runs flat and is wrecked; a newbuild is the same meter at a faster pace (`tameHunger.ts`) |
| survival.oxygen-swim | core swim `dive` (crouch down, jump up, telemetry `diveDepth`); the seal drains by an `extra` rate while the head is under, `whenEmpty` shorts the unit out |
| cave.hazards | core `areaEffectField`, one source per hostile cave carrying vital rates and a temperature shift (swamp gas, furnace heat, frost) |
| survival.temperature | `bodyTemperature` gives drain rates into the vitals tick |
| creatures.work.gather | a species' bite is a tool profile (`TAME_GATHER` in `data/tameWork.ts`); a ridden bite with nothing alive in front works the tree, rock or shrub there, into the mount's own inventory, and stops at its weight limit |
| creatures.work.lighter-loads | `LIGHTER_LOADS`, species x item weight share, read by the bot's `inventory/encumbrance` load |
| survival.encumbrance | `inventory/encumbrance` over carried weight into a speed modifier |
| crafting.fuel | a campfire or flash pot is a fuel vital in a `FUEL` dose table (timber 30 s, foil 7.5 s, spark grit 60 s); E puts one on; empty, the station cooks nothing and warms nobody, and queued work waits where it stopped (`base.ts`) |
| crafting.refine-tier | the same fuel meter on a smelter, ore in, metal out |
| crafting.preserve | spoilage rate x a container multiplier (Cold Locker) |
| crafting.tool-wear | `item/durability` |
| survival.farm | `crafting/crop` growth phases plus a water meter, in a Circuit Bed |
| spawns.* | `populationDirector`, Placement, Table per biome, a Ladder of level by distance |
| boss.phases | `thresholdTracker` over the boss's health |
| creatures.ride.fly | core hover flight gated by `canFly` (a ridden flyer with stamina); stamina drains while airborne and at zero it drops |
| creatures.work.airlift | riding's seat relation with a bot as the passenger |

## Features

<!-- Every feature the brief implies, one per line, a few words each (the words before ` — ` are looked up). Then check each with `jgengine has "<feature>"`. -->

- island terrain — coast, peaks, ridges, rivers, biomes, spires, caves
- creature spawns — spawn zones, species and weights per biome
- survival stats — charge, coolant, stamina, seal, temperature, weight
- harvesting — cable trees, coil shrubs, rocks by tool
- crafting — schematics, recipes, a crafting queue
- progression — XP table, stat points, schematic points
- taming — discharge uploads, drain spikes, upload effectiveness
- riding — rigs, mounted steering and attacks
- base building — foil, timber and stone tiers with snap sockets
- death — a wrecked frame and a beam to recover your items
- cave — data-shard caves with pedestals
- weather — biome climate, day and night, rain, snow, storms
- airdrop — supply drops: coloured crates by place and level
- breeding — forging, cores, curing, calibration, mutations
- boss fight — the Hivemind summoned at a spire with data shards, an arena, Hive Drone minions, rewards
- metal tier — metal tools and structures, smelter
- cooking — flash pot, firmware for uploads
- lost pages — pages across the island and the experience they give
- more bosses — the Root Server and later guardians on the boss arena feature

## Engine coverage

<!-- written from the Features list by hand; check each row with `jgengine has "<feature>"` -->

| Feature | Engine | Engine hint |
| --- | --- | --- |
| island terrain — coast, peaks, ridges, rivers, biomes, spires, caves | `terrain-coast` · `import { withCoast } from "@jgengine/core/terrain/terrain"` | covered |
| creature spawns — spawn zones, species and weights per biome | `spawn-instance-restore` · `import { restoreSpawnInstance } from "@jgengine/core/stats/spawnLevelStats"`<br>`spawn-instance-snapshot` · `import { snapshotSpawnInstance } from "@jgengine/core/stats/spawnLevelStats"` | covered |
| survival stats — charge, coolant, stamina, seal, temperature, weight | `decay-meter` · `import { decayMeterMoodles } from "@jgengine/core/gameplay"` | covered |
| harvesting — cable trees, coil shrubs, rocks by tool | `scatter-harvest` · `import { createScatterHarvest } from "@jgengine/core/harvest/scatterHarvest"`<br>`resource-node` · `import { createResourceNodeField } from "@jgengine/core/world/resourceNode"` | covered |
| crafting — schematics, recipes, a crafting queue | `recipe-catalog-validation` · `import { validateRecipeCatalog } from "@jgengine/core/crafting/recipeCatalog"` | covered |
| progression — XP table, stat points, schematic points | `content-progression-validation` · `import { validateContentProgression } from "@jgengine/core/game/contentValidation"`<br>`progression-curve` · `import { evalCurve } from "@jgengine/core/gameplay"` | covered |
| taming — discharge uploads, drain spikes, upload effectiveness | `survival-vitals` · `import { createVitals } from "@jgengine/core/stats/vitals"`<br>`dose-table` · `import { createDoseTable } from "@jgengine/core/stats/doseTable"` | covered |
| riding — rigs, mounted steering and attacks | `riding` · `import { Riding } from "@jgengine/core/scene/riding"`<br>`ride-choice` · `import { createRideChooser } from "@jgengine/core/gameplay"` | covered |
| base building — foil, timber and stone tiers with snap sockets | `base-building` · `import { createBaseBuilding } from "./engine-local/basebuilding/baseBuilding"`<br>`base-structures-draw` · `import { BaseStructures } from "./engine-local/basebuilding/BaseStructures.draw"` | covered |
| death — a wrecked frame and a beam to recover your items | `death-system` · `import { createDeathSystem } from "@jgengine/core/combat"`<br>`on-death-drops` · `import { OnDeathSpec } from "@jgengine/core/combat"` | covered |
| cave — data-shard caves with pedestals | `cave-draw` · `import { Cave } from "./engine-local/cave/Cave.draw"`<br>`cave-layout` · `import { caveLayout } from "./engine-local/cave/caveLayout"` | covered |
| weather — biome climate, day and night, rain, snow, storms | `authored-weather` · `import { createAuthoredWeather } from "@jgengine/core/weather/authoredWeather"`<br>`authored-weather-rendering` · `import { AuthoredWeatherLayer } from "@jgengine/core/weather/AuthoredWeatherLayer.draw"` | covered |
| airdrop — supply drops: coloured crates by place and level | `paced-schedule` · `import { createPacedSchedule } from "@jgengine/core/time/pacedSchedule"`<br>`motion-track` · `import { createMotionTrack } from "@jgengine/core/movement/motionTrack"`<br>`weighted-pick` · `import { pickWeighted } from "@jgengine/core/random/pick"`<br>`remains-field` · `import { createRemainsField } from "./engine-local/remains/remains"` | covered |
| breeding — forging, cores, curing, calibration, mutations | `breeding` · `import { createBreedingField } from "@jgengine/core/breeding/breeding"`<br>`value-inheritance` · `import { inheritValues } from "@jgengine/core/inheritance/inheritance"`<br>`resolve` · `import { tierAt } from "@jgengine/core/threshold/thresholds"` | covered |
| boss fight — the Hivemind summoned at a spire with data shards, an arena, Hive Drone minions, rewards | `summoned-encounter` · `import { createSummonedEncounter } from "./engine-local/summonedEncounter/summonedEncounter"`<br>`phase-ladder` · `import { advancePhase } from "@jgengine/core/ai/phaseLadder"` | covered |
| metal tier — metal tools and structures, smelter | `mood` · `import { createMoodReader } from "@jgengine/core/agents/mood"`<br>`resolve` · `import { tierAt } from "@jgengine/core/gameplay"` | partial |
| cooking — flash pot, firmware for uploads | `dose-table` · `import { createDoseTable } from "@jgengine/core/stats/doseTable"`<br>`remains-field` · `import { createRemainsField } from "./engine-local/remains/remains"` | covered |
| lost pages — pages across the island and the experience they give | `editor-material-controls` · `import { materialAuthoringNotes } from "@jgengine/editor/materialControls"`<br>`damage-type-unknown` · `import { UnknownDamageTypeError } from "@jgengine/core/combat"` | partial |
| more bosses — the Root Server and later guardians on the boss arena feature | `summoned-encounter` · `import { createSummonedEncounter } from "./engine-local/summonedEncounter/summonedEncounter"`<br>`phase-ladder` · `import { createPhaseClock } from "@jgengine/core/ai/phaseLadder"` | partial |

## Gaps

<!-- written from the Features list by hand; check each row with `jgengine has "<feature>"` -->

- metal tier — metal tools and structures, smelter: only part ships (mood); extend that owner or confirm it covers the feature.
- lost pages — pages across the island and the experience they give: only part ships (editor-material-controls); extend that owner or confirm it covers the feature.
- more bosses — the Root Server and later guardians: only part ships (summoned-encounter); extend that owner or confirm it covers the feature.

## Milestones

One PR each, in order; the gaps go first that later milestones need. Tick a milestone in the PR that lands it.

- [x] 1. The island, spawns, survival, harvesting, crafting, progression
- [x] 2. Uploading, riding, building, death, caves
- [x] 3. A model for every species (#2597)
- [x] 4. Weather and climate (#2598)
- [x] 5. Supply drops (#2599)
- [x] 6. Forging (#2606)
- [x] 7. Boss arena engine feature and the Hivemind at the Green Spire
- [ ] 8. Metal tier: metal tools and structures, smelter
- [x] 9. Flash pot and firmware for uploads (#2972)
- [x] 10. Lost pages, the Logbook and the island map
- [ ] 11. More guardians on the boss arena feature
- [x] 12. The south beach: pale sand with pebbles and drift scrap, mast palms near the water, a wall of cable trees, foil ferns, coil shrubs and waist-high wire grass (#2687)
- [x] 13. The inland: rolling hills, cliffs and gullied mountains, wire grass through the jungle and plains (#2687)
- [x] 14. Rock: rounded boulders with cracks and stacked ledges instead of flat low-poly facets (#2687)
- [x] 15. Gear drawn on the technician's chassis (#2811)
- [x] 16. Technician creation and the landing screen: name, four chassis, height, and seven landings graded Easy to Hard on the island map; a wrecked unit is rebuilt at the landing you chose
- [x] 17. An original island layout: a new coastline and islets, peaks, ridges, rivers, hills, cliffs and biome outlines, with every landing, spawn zone, supply drop, cave, spire, fabricator and note re-placed on it
- [x] 18. Machine flora meshes and android chassis: cable trees, mast palms, canopy pylons, pylon pines, coil and pod shrubs, foil ferns, wire grass and circuit-bed crops now draw as machinery. Four plated technician looks keep the existing humanoid rig and gear.

## Handoff

Branch `wildwire-original-map` (on `fernwild-robot-world`). All game tests pass, including the 67/67 suite.

Done on this branch: everything alive is a machine. The technician is a salvaged android: charge, coolant
and seal replace food, water and breath; a wrecked unit is rebuilt at a Recharge Cradle. Flora and items
are machine (foil, scrap timber, filament, charge pods, seed chips, circuit beds, Hive Alloy, data shards),
forging uses cores, newbuilds, anode/cathode and calibration, and the game names no other game:
schematics, spires, the Logbook, the Technician's path, original cave, peak and landing names.

Ids kept on purpose: vital ids `food`, `water`, `oxygen` and `torpor` (engine meters, shown as charge,
coolant, seal and discharge), breeding internals named `egg`/`baby` where they ride core breeding APIs, the
scatter palette ids (`palm`, `pine`, `berrybush`...). Those palette ids now resolve
to seeded machine meshes with shared scatter variants and distant impostors; placements, harvesting and
colliders still use the existing ids. The existing `fernwild-jungle-views` and `fernwild-creator` drive
flows show the forest and chassis in play.

The map is original (milestone 17). `src/editor.scene.json` holds one main island and six islets in the
3300 m square: a broad body with a western hook, a southern bay holding Mower Key, a fjord cut into the
east coast and the Cinderforge volcano on the south-east peninsula, snow along the northern spine and
Hush Isle off the north-west. The Hivemind's arena sits off the west coast. Danger rises with
distance from Driftwire Beach on the south-west coast:
three Easy landings round it, Cinderside Strand and Marsh Mouth Medium, Fjord Head and Frostwater Landing
Hard. Its biome outlines are cells of one partition, each with its biome's scatter layers; the start
beach has a mast palm and loose stones at the landing, and low-level herds just inland. Nothing in it
comes from another game's map: the earlier layout (commit d6eeb90f0) and its `lat`/`lon` meta are
gone.

Engine parts and review flows from the Wildwire port are unchanged: `bun run drive fernwild --flow wildwire-machines`,
`wildwire-upload`, `wildwire-storm`, `wildwire-water`. Base building is still game-local
(`engine-local/basebuilding`, one adopter) with moving frames for building on carriers.
