# Harbor Heat

<!-- suite-score: written by `bun run gen` from proofs/suite-report.json -->
Game suite: **5/21 proven · 16 missing** · `jgengine suite harbor-heat`
<!-- /suite-score -->

Make and deliver pizza at Vell’s, a boardwalk shop on the Mainsail coast. Build a Margherita, Dock Mushroom or Pepper Wake in order, watch the oven, then run the box to its customer before it goes cold. The receipt shows what the customer paid, the tip and why the rating moved.

## Play a shift

- Walk with **WASD** or the touch stick. Turn the view with the **left/right arrow keys** or drag on the street on touch. At the station highlighted by your ticket, press **E** or tap the marked action. **Shift** sprints on foot. You can stop an offline shift with **P** or Pause; Continue restores your active orders, courier position and fleet.
- Go to the rail, prep bench, deck oven, boxing pass and delivery rack in that order. Pull when the needle goes green. If you burn a pie, remake it or let the ticket expire, then check the receipt and take another.
- Walk, take the shop bicycle for free, or rent the scooter for $2 beside the pass. Park with **F** or Park. A bike or scooter can carry more pies, but stop before handing one over. Check the paper route chart once you have a box.

[DESIGN.md](DESIGN.md) sets out the phased co-op and shop-growth design. This build is the offline, hands-on phase; hiring, automated fulfillment and additional shops are not active yet. Street-era saves use a separate storage key and are not erased or imported. [Art provenance](src/art/pizza-provenance.md) names the original art and its sources.

## Verify

From the repo root, `bun run drive harbor-heat --flow from-zero` plays the complete first order with real inputs. Add `--browser` for Chromium. The suite’s `first-pizza` proof reloads a saved, still-unpaid delivery and then completes it. The archived parcel and street-era flows under `proofs/legacy` are not evidence for this game; the archived courier's full save-and-delivery regression still runs as a test.
