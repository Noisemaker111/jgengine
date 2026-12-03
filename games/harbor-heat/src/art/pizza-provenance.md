# Vell’s Boardwalk Pizzeria

`scripts/author-pizza.mjs` is the original geometry source for the canopy, order counter, prep bench, deck oven, boxing pass, warming rack, three customer signs, and delivery bicycle. Run `bun install --frozen-lockfile` and `node games/harbor-heat/scripts/author-pizza.mjs` from the repository root to regenerate them. The station lettering is original vector geometry. No textures, font files, or third-party meshes are embedded. The repository license applies, and GLB metadata records the original Harbor Heat art attribution.

`pizza-scooter.glb` is the unmodified original Vespetta scooter from commit `e2b1a9cbd80fe24564de9c64fa173fd75965c8c2` on `backup/high-tide-pizza`, originally at `games/harbor-heat/src/art/vespetta-scooter.glb`. Its source is `buildScooter` in `games/harbor-heat/scripts/author-tide.mjs` at that commit. That script builds the whole historical set and overwrites some current game filenames, so recover this asset using `git show` instead of running the old script here. SHA-256: `3dc23396b675e9d45cc0ec328707baa26c58b1ca8984682496fc1bb18ca7fab9`. The same repository license applies.

All props use meters, a base pivot at ground level, and a +Z front. The stove coals, dial, ingredient containers, and open carton are fixed set dressing. The rack is empty in the model; no stock or completed order is implied by the art.

The existing Mainsail art and its KayKit, Quaternius, ambientCG, and model library credits are unchanged.
