# Harbor Heat — pizza delivery co-op

Run a pizzeria in Mainsail with up to three friends, or make every pie and run every delivery yourself. Start with one counter and a hot oven. End with a network of shops that you can still jump into when the dinner rush hits. The important decision at every scale is **what should I do myself, and what can I afford to hand off?**

## What stays and what changes

Keep Harbor Heat’s name, original Mainsail shoreline, street-level travel, palm-and-neon look, and the readable direction/distance/clock in the current courier HUD. The current game’s `from-zero` actually walks to dispatch and completes the parcel, including its runner complication. Its replacement must complete an entire pizza order through real inputs and demonstrate settlement. Keep the old save data intact in its own namespace; cash, guns and vehicles do not convert into pizza shop assets.

No crime, pursuit, weapons, taxi fares or races in the pizzeria campaign. Nothing imported wholesale from `backup/high-tide-pizza`. Its Vell’s counter, original scooter/beacon artwork, regulars, stacked-delivery problem, and rising-water route pressure are useful source material. The prototype’s single courier, debt timer and shifting water do not define the new game’s progression. Its 20/21 suite score used staged mechanics and cuts; it is not evidence of one complete pizza shift, four clients or a sustainable economy. Author positions and route landmarks in the editor document; retain license records for existing city and other third-party asset sources.

## The first ten minutes

- **0:00–0:30:** Arrive at Vell’s on the boardwalk with $30, four pie-equivalents of stock and access to a basic bicycle. Walk to the order counter, see destination, recipe, pay and deadline, then accept the safe order. Time starts at acceptance; the new player has no bills running before that.
- **0:30–1:30:** Stretch one dough puck, add sauce and its listed toppings, load the oven, pull it in the marked bake window and box it. The ticket stays visible at each station. An early pull tells you why it’s not ready; a burned pie wastes stock but you may remake it under the same clock.
- **1:30–2:45:** Follow the direction and street landmarks to the first customer. Hand over the actual boxed pie. See base pay, tip, time, bake and heat separately on the receipt; its highlighted reason tells you which action would improve it.
- **2:45–4:30:** Return and choose a short local order you can walk or a better-paying long one you can take by bike. The nearby scooter rental offers a faster trip at a clear cost. On foot you can cut across the promenade; the bike is cheaper over longer roads; the scooter saves time but needs parking and fuel.
- **4:30–7:00:** Take two eligible orders once the first is complete. Compare one carefully baked pie per trip against baking and batching a pair: two pies share travel but the second loses heat. Arrive late once without ending the shop. Use a low-risk walk-up or small supply pack to recover.
- **7:00–10:00:** Read the books at the counter and see which step kept orders waiting. In the mature campaign, buy the first improvement or hire a counter shift; neither is mandatory. Replay a familiar run after the change and compare elapsed time, waste or profit against the earlier receipts.

## Loops at each scale

| Scale | Loop and friction | Choice that stays relevant |
| --- | --- | --- |
| One order, 45–150 seconds | Accept → prep → bake → box → travel → hand off → receipt. | Stop at doneness or start another pie; remake a mistake or run the risk; walk the cut or take the faster road. |
| One shop, 6-minute shifts | Pick a menu and offers, decide how much work to accept, dispatch in singles or batches, then read the books and restock. Demand changes across opening, rush and close; orders already accepted finish through close. | A safe short queue earns ratings. A longer queue can earn more per trip, but bad arrivals reduce repeat orders. Shift boundaries settle books without resetting the shop. |
| Staffed shop | Schedule staff against the forecast; step into an overloaded station while workers cover other jobs. Compare good shifts against those with idle wages, spoilage or late trucks. | Staffing buys player time at recurring cost. Pay for a short cashier shift or direct your team’s spare hand there during the rush. |
| Automated shop | Chain station queues with small buffers and priority rules. Diagnose the wait chart, tune settings and keep the line running through cleaning, outages and unusual orders. | Automate the measured bottleneck first. A fast oven can merely make cold boxed inventory faster; keep custom pies and rush saves in human hands. |
| Multi-shop | Choose catchments, supplier terms, transfer runs and standing orders; assign shifts and route overflow. Compare contribution after fleet, inventory and rent. | Central prep saves unit cost but adds transfer risk; local shops keep stock fresh and serve routes faster. Specialize in volume, premium regulars or catering rather than buying every upgrade in order. |

The first repeatable evening should support 15–30 minutes. Aim for a staffed shop within an hour, the first meaningful automated line in hours 1–2 and a second shop in hours 2–3. Hours 3–5 should improve a business the player built: a district-specific menu, two-shop supply, rush management and event catering. These are tuning targets, not completion claims.

## Art and UI direction

The shop is a place, not a dashboard. Follow the cream-and-coral Vell’s sign to a worn teal counter; the peg rail holds cream order slips with red ink, grease pencil circles and stamped times. Prep belongs to the bench, with each ingredient added visibly in the order; the oven mouth and a hardware-like dial/needle teach doneness in the world. Boxing flips up the lid and moves a labeled pie to the pass. In the street, the small delivery cue is a courier’s handlebar strip and a direction pip. The folded delivery chart draws blocks, coastline, bridges, shop and customer pins, not a list disguised as a minimap. A completed order prints an itemized thermal receipt that can be dismissed without leaving the street.

Use the shipped Bangers display face for hand-lettered shop/sign titles, Barlow for condensed ticket lettering, and tabular mono only for the oven readout and receipt figures. Palette: warm newsprint, oxblood ink, sea-glass enamel, sodium gold; louder coral and a distinct icon or word for warning. Avoid uniform rounded rectangles, card grids, dashboard charts on the HUD and generic web controls. Management reads as an annotated clipboard, rota board and counter books; reveal it at the place where the player uses it. Express “hot,” “burnt,” “nearly out” and “late” in silhouette, text and sound as well as color.

Rune only, including menus, touch and management. Compact hands-free HUD while moving; controls sit clear of the map/receipt and the touch thumb cluster. At 377px give the current ticket priority, keep the station action in reach, and make extra tickets an explicit rail flip rather than shrinking type. Deliveries should leave most of the world clear. Judge every capture: can a player name the next station from the world plus one hint, spot the bake window without a paragraph, read the clock without covering the road, and tell the shop’s fiction from the lettering and materials alone? An unidentifiable gray proxy or a panel that reads as a web app fails that review.

## Orders, travel and feedback

Start with three recipes: Margherita ($12), Dock Mushroom ($15) and Pepper Wake ($17). Dough, sauce and the recipe’s toppings are separate actions and consume stock at the point of use; hands-on work is order-dependent, not a “make pizza” button. Start on two reachable boardwalk customers and one further customer; each has an authored landmark and accepts a specific ticket. Basic oven target: 7–11 seconds, burn at 15 seconds. A deliberate quality choice is oven attention versus prepping somebody else's pie. No failing a phone player on split-second taps.

Orders list time and settlement before acceptance. Initial deadline ranges: 95 s for close routes, 140 s for longer routes, widened for the tutorial if measured walking and accessibility need it. Each box cools on the same authoritative clock; wind and wet weather affect exposed rides only when route alternatives are taught. Foot carries one pizza, bicycle two, scooter three; vans handle road batches and drones handle a single light order along allowed routes. A mounted courier has to stop and make the handoff; changing vehicle or player never clones a box. Heat, bake and correctness are data, not only visuals. Wrong stock, busy stations, full bags and expired tickets explain what to do next.

Initial scoring: bake 0–45, recipe match 0–30, arrival heat 0–25, rounded to whole quality points. Quality 70 and up pays full advertised price; 45–69 pays 75%; below 45 or after deadline pays nothing (the receipt records the loss and reason). Tip up to $4, split between heat/quality (60%) and the last 30 seconds of slack (40%); clamp all terms. Use a bounded recent-deliveries rating with at least four observations before affecting demand; an overdue order or reject is a visible low review. At least one safe local offer remains available at any rating. No instant reputation death spiral. Later, repeat customers request preferred pies; rush events announce demand in advance so staffing and stock choices matter.

## Crew roles and handoff

Roles aren’t classes. Any player can use any free station; only the owner can change major financial commitments unless they delegate that permission. Solo can play the same orders and progression with fewer simultaneous offers, longer queue windows, and no forced split. NPCs and machines use the same station and fulfillment transitions as people.

| Seats | A useful split | What prevents idle seats |
| --- | --- | --- |
| 1 | Counter and kitchen, then run deliveries. | Start with one ticket; buffer two only after the first sale. |
| 2 | One player cooks, the other works counter and runs boxes. | Courier sees upcoming oven finish and pre-plans paths; cook can queue the next ticket. |
| 3 | One expedites and boxes, one preps and bakes, one delivers. | Counter handles supply, handoffs, batching and substitutions without locking either specialist out. |
| 4 | Counter, kitchen, dispatch/second cook and courier; split into two runs in a rush. | Adjust offers up to roughly 2.5× solo at four, never difficulty for existing accepted orders. Two stations may work on different orders, never the same stage of the same pie. |

The shared board shows who has claimed work, which order is nearly ready and what each delivery needs. Claiming limits the action, not access to the board. A hot oven keeps running on disconnect; short player claims expire, unboxed prep stays at the station and unclaimed delivery boxes return to pickup or wait at an authored recovery point. Pause freezes solo; co-op pause/settings affect local UI, not authoritative time. A late joiner gets a snapshot and the same visible orders and joins at the shop; new joins are rejected at capacity, while an authenticated reconnect reuses its seat/grace rather than creating a fifth.

## Progression and automation

Unlocks come from shipped orders, service milestones and cash; no XP action treadmill. Prices are the first playtest hypotheses. Each investment addresses one bottleneck, introduces a cost or constraint, and leaves a manual method for recovery.

| Process | Manual → assisted → automated | Improvement and trade-off |
| --- | --- | --- |
| Orders | Counter → ticket rail ($45) → order screen ($140) | See prep order and overload; auto-accept by target margin/queue guard, not every offer. Cashier handles custom and rejected orders. |
| Dough | Stretch → portion guide ($35) → mixer/portioner ($220) | Standard portions cut waste; batch mixer needs stock, cleaning and lead time. Hand stretch can earn a craft bonus. |
| Sauce and toppings | Hand measure → recipe bins ($55) → depositor ($280) | Faster and more consistent standard pies; a specialty topping still costs human time. Full bins hold working capital and can spoil. |
| Bake | Deck → insulated rack/oven timer ($65) → conveyor ($420) | Better bake window and more pies/hour; conveyor draws upkeep and needs scheduled cleaning. Manual oven handles bespoke pies and breakdowns. |
| Boxing | Fold → better insulation ($55) → boxer ($210) | Slower cooling plus less handling; consumable box stock; staging rack cap prevents hiding surplus. |
| Dispatch | Pin → route board ($110) → priority router ($320) | Plan batches using the oldest box first, balance heat and deadlines, allow human override before lock. Bad routing is shown as an explainable queue. |
| Last mile | Foot/bike → scooter ($95 to buy, or $2/trip rental) → van ($740)/drone ($1,150) | Van batches 5–6 on roads but needs a driver and parking; drone runs one point-to-point order, needs charging and disables in high winds. Keep low-cost close routes for people. |
| Supply | Small vendor packs → standing orders ($160 storage improvement) → centralized prep and timed transfer | Cheaper bulk per pie but minimums, lead times, fridge power, limited capacity and shelf life; keep an emergency expensive supplier. |

Suggested unlocks: first successful order opens comparison books; three sales open starter equipment; five unlock hiring; 12 and 3.5★ unlock automation contracts; 30 and 4★ unlock a district lease. A second shop costs $1,200 with a suggested $200 reserve, not a forced purchase. Expansion pairs the Boardwalk (warm walk-ups and short deadlines), Canal Row (bridges and batching) and Lantern Market (concentrated rushes and catering). Route closures should change the prudent routing at least once in an evening without making the only offered route impossible.

Staff are candidates, not a single purchase bar. Cooks, cashiers and drivers have tiered speed, accuracy and reliability and gain skill from completed work, not idle time. At hire, choose a wage and one or more opening/rush/close blocks. Starting blocks are two minutes; rates per minute: cashier $1.20, cook $1.80, driver $2.00. Skilled staff are 15–30% faster or safer and cost roughly 30% more. Preflight the cost, bill scheduled time even when idle, stop assigning new work when wages can’t be covered, and leave active orders in a recoverable state. Cross-training means a cashier can cover boxing at reduced speed. A station view shows the reason for idle, blocked or late work.

Supply choices: Breakwater Mill flour, Lantern Dairy cheese, and Dockside Produce for sauce and toppings. A starter walk-up vendor offers two-pie packs for $7–$9 immediately. Bulk contracts target $2.50–$3.40 per pie before spoilage, with 2–6 minute lead times, a minimum order and visible capacity. Track ingredient lots and first-expiring-first-out use; $2 of cheap cheese isn’t cheap if half of it expires. Inter-shop transfers reserve inventory at departure and add it at actual arrival, with no instant double use. A shop with an idle oven and a backed-up neighbor should be able to help, but only inside feasible drive time.

## First-hour balance

Amounts below are targets to validate with real play and deterministic simulations; a minute means one unpaused real-time minute. The starter four pies are prepaid stock, not four dollars of invisible income.

| Operating profile | Volume/hour | Receipts | Ingredients/boxes incl. waste | Labor | Rent, power, fuel | Cash contribution/hour |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hands-on baseline (6 orders per 15 min) | 24 | 24 × $15 = $360 | $96 | $0 | $24 | $240 |
| Busy shop (8 orders per 6 min) | 80 | 80 × $15.50 = $1,240 | $288 | $240 | $104 | $608 |
| 10× starter throughput across the network | 240 | 240 × $16 = $3,840 | $792 | $650 | $610 | $1,788 |

First sale target under 3 minutes; first receipt +$12–$16 and straight replacement stock ~$3.50. Wages settle per completed payroll minute in integer cents; leases and equipment upkeep settle at six-minute shift close; supplier invoices and upgrades take money at confirmation. Aggregate the same marginal units used in the receipts so a fast tick or reconnect does not charge twice. Keep rolling books per station/shop: tickets served, queue wait, late deliveries, spoiled/burned ingredients, cost per pie, cash contribution. At zero cash, shut off unneeded wages and equipment, keep the base shop and bikes, and offer a capped consignment order with ingredients advanced and deducted from the sale. The recovery pays less and cannot be sold for cash on its own. Never wipe a save or force passive waiting out of insolvency.

## Multiplayer and save architecture

Ship solo offline; no identity or server requirement for one player. Both modes use the same deterministic, serializable rules and typed intents under a host clock. Keep order queues, stage deadlines, shop cash, receipts, inventory, employees and route ownership in game code. Reuse engine movement, action dispatch, state/command replication and the existing transport; do not network the old crime simulation or create a second game rules path for guests.

Use `HostedWorldSession` / `createWorldGameHost` for authoritative runtime and take transport separately. The browser peer shell with `p2p({ authority: "server" })` and `slotsPerServer: 4` can prove same-origin tabs out of the box, but its built-in BroadcastChannel signaling does not connect devices. For LAN/internet support prefer the WebSocket world transport with an explicit endpoint and a durable room store; the repo’s Express reducer example is not already a Harbor Heat world server. The host owns actor identity and pose checks at stations and delivery, validates permissions and every transition, and is the only writer of the ledger and named save. Network clients send intentions such as accept, prep, load, pull, box, claim and deliver; they never send authoritative time, money, stock or a settlement. Commands are sequenced and idempotent at settlement; one winner for simultaneous station or box claims. Replicate actionable state and avatars, interpolate view movement and countdowns but reconcile to host facts. Use capped queues, actor-to-seat lifecycle, and coherent snapshots on join/reconnect. Bound untrusted payloads and authority backlog.

Do not reuse Harbor’s current single-local-player authoritative despawn streaming for shared scenery (#3168). Keep static routes and shops client-rendered from the same editor document, distinct from shared actors; validate separate players at opposite ends of a route. Spawn at the actual joining seat, not `ctx.player.userId` on the host. The world-host loopback tests don’t prove browser connections or mobile; the 64-client benchmark (#3173/#3167) is not a 4-client acceptance result. Test both with real clients.

Persist under a new versioned shop save. Solo uses browser-local persistence; co-op uses the room host’s durable store. Save completed transactions and in-flight orders with their remaining time; host restart with no players should resume the saved tick, not cook pies while nobody is connected. Keep reconnect identity private and show an explicit retry/rejoin path. No peer host migration or public matchmaking in the first pass. Prove via local/LAN clients against a real host; friends on different networks require a reachable WebSocket endpoint (TLS for secure browser origins). Merging code does not provision or deploy one.

## Phased landing and evidence

Each phase is one reviewable PR based on current main. It must leave a new player with a complete loop. Run focused rules checks, the landing gate, the shipped flow and real Chromium captures at desktop and a touch-enabled 377px-wide viewport. The technician’s probe may observe facts, never teleport a courier, inject a cooked box, scale timers or mint cash for a flow. Use focused seeded tests for rare failure and concurrency without counting them as playthrough. From B onward do the single-client path plus a real multi-client run; include the head, command, actual outcome and known limits.

| Phase | Playable cut and honest acceptance |
| --- | --- |
| A. Solo delivery | New shop: pick a ticket, build the pizza, time the oven, box, travel and hand off. Different recipes and foot/bike/scooter choices. Show real receipt, tip and rating; prove a burn/late recovery and Continue without staging the active pie. |
| B. Co-op | Host and join, alternate between roles without restarting. Two clients finish a single order by handoff; show four distinct seats, fifth rejected, and a dropped/rejoining courier with one box and one payout. Single-player remains offline. |
| C. Staff | Earn and hire from the real opening, choose a schedule, see a cashier/cook/driver take tasks and see wage deductions. One worker is enough to cover a useful gap; anyone can take over. Prove a missed schedule or wage squeeze does not deadlock. |
| D. Automation | Earn and install at least one actual station upgrade and use production/routing equipment; use measured before/after bottlenecks and a failure resolved by manual work. Test the rest of the process tree with focused gameplay checks and keep every improvement tied to a time, quality, waste or cost effect. |
| E. Shops and supply | Grow via shift proceeds to a second shop, place a vendor order, receive and transfer stock, route a sale from each shop. Compare both stores after payroll, spoilage and rent; demonstrate an economic recovery route. Retune the pacing and prove at least one solo and one co-op strategy works. |

Declare only suites the active game actually serves. Keep the courier/travel proof honest, use Tycoon for staff/expansion/upkeep and Online from B, and do not pass a pursuit/racing or generic weapons entry on a staged relic. Count missing and inapplicable entries separately. Do not call the hour-five targets proven until someone has played them.
