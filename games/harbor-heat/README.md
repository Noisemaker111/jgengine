# Harbor Heat

<!-- suite-score: written by `bun run gen` from proofs/suite-report.json -->
Game suite: **6/23 proven · 17 missing** · `jgengine suite harbor-heat`
<!-- /suite-score -->

Make and deliver pizza at Vell’s, a boardwalk shop on the Mainsail coast. Build a Margherita, Dock Mushroom or Pepper Wake in order, watch the oven, then run the box to its customer before it goes cold. The receipt shows what the customer paid, the tip and why the rating moved.

## Play a shift

- Walk with **WASD** or the touch stick. In solo play, turn the view with the **left/right arrow keys** or drag the street on touch. At the station highlighted by your ticket, press **E** or tap the marked action. **Shift** sprints on foot. You can stop an offline shift with **P** or Pause; Continue restores your active orders, courier position and fleet.
- Go to the rail, prep bench, deck oven, boxing pass and delivery rack in that order. Pull when the needle goes green. If you burn a pie, remake it or let the ticket expire, then check the receipt and take another.
- Walk, take the shop bicycle for free, or rent the scooter for $2 beside the pass. Park with **F** or Park. A bike or scooter can carry more pies, but stop before handing one over. Check the paper route chart once you have a box.

Street-era saves use a separate storage key and are not erased or imported. [Art provenance](src/art/pizza-provenance.md) names the original art and its sources. [DESIGN.md](DESIGN.md) sets out the automation and multi-shop phases.

## Hire for a busy shift

Open **Staff rota** by the ticket rail after your first paid delivery. After five sales, you can sign a cashier, a cook or a driver and punch in the opening, rush or closing blocks that need help. The card shows the hire fee, per-minute wage and why a worker is waiting. Staff use the real stock, stations and boxes, so you can still step in and work a ticket yourself. Keep enough cash for payroll or the crew will stop taking new work.

In a room, the crew can read the same cards while seat 1 manages hiring and schedules. Workers and their rota stay with the shop when you continue a solo shift or reopen a named room.

## Open a crew shift

Start the room from the repository root:

```sh
bun --cwd=games/harbor-heat run host:room --room vells --ip 127.0.0.1 --port 8080
```

The host prints the room address and the path to its private seat-pass file, never the passes themselves. On the title screen, choose **Join a crew**, enter the address and room name, and give each player a different pass from that file. Use the same pass after a disconnect to reclaim the seat. Keep the room files: the host saves the shop, and any box carried by a disconnected player returns to the rack.

Loopback is for one computer. To play across a local network, bind to the host’s LAN address and open the game on an HTTP development origin. An HTTPS game page needs a reachable `wss://` endpoint. The room server does not provision public hosting, TLS or matchmaking.

The shared camera keeps movement aligned with the host: WASD or the touch stick moves relative to that fixed view, and everyone can work every station. Pausing parks only your courier; the crew’s oven and deadlines keep running. Leave crew from Pause to return to your separate offline game.

## Verify

From the repo root, `bun run drive harbor-heat --flow from-zero` plays the complete first order with real inputs. Add `--browser` for Chromium. The suite’s `first-pizza` proof reloads a saved, still-unpaid delivery and then completes it. The archived parcel and street-era flows under `proofs/legacy` are not evidence for this game; the archived courier's full save-and-delivery regression still runs as a test.

For the co-op entrance smoke, run `bun --cwd=games/harbor-heat run proof:crew-room` and then `bun run drive harbor-heat --flow crew-entrance --cold`. The proof room binds only to loopback and uses disposable test seats. The real socket delivery test runs with `bun test games/harbor-heat/src/pizza/network`.
