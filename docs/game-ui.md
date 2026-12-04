# Game UI direction

Game screens must look like a game. Players should never feel they are using a web dashboard.
Every HUD, menu and panel in `games/` is drawn with the Rune game UI kit
(`@jgengine/core/ui/game/parts.view`) and dressed by one `GameSkin` per game. This page sets the
rules that kit follows and the rules each game's composition has to follow too.

## The rules

1. **Type has a voice.** Each game picks a display face and a body face from the OFL font library
   (`libraryFontPairing` in `@jgengine/assets/catalogs/fontLibrary`). Titles, numbers, button
   labels and tab labels use the display face. Use the body face only for sentences. Never use a
   system font, Inter, Roboto, or the browser default. A number the player watches (cash, wave,
   ammo, a timer) is drawn big in the display face and never inline in a sentence.
2. **No cards.** Use a `Plate` for anything that holds content. A plate has cut corners, a
   coloured edge and a solid lip under it. Never draw a rounded rectangle with a 1px border and a
   translucent fill. Put lists of choices on `Ticket`s (hire slips, orders, wave tickets), not in
   stacks of identical boxes.
3. **Buttons have weight.** Use a `GameButton`. It has a shaped face on a lip, lifts when hovered,
   thunks when pressed, makes a sound for both and shows a `KeyCap` for the key the game binds to it. A locked button
   stays visible, says why it's locked in its `detail` line, and plays `deny` when pressed.
4. **Readouts before sentences.** Show a state as a `FramedMeter`, a `Dial`, `Pips` or a `Readout`
   with an icon. Explain it in words only if the shape can't. A HUD line is three to six words.
   Tutorials say one verb per step ("Hire a barista"). They're never a paragraph.
5. **Put it in the world.** Attach a label about a thing in the world to that thing with
   `WorldTag` (building names, a worker's level, a creature's state, a plot's price). The corner
   HUD is only for what belongs to the player.
6. **Moments get a banner.** Show a wave starting, night falling or a district cleared with a
   `Banner` from a transient record that leaves on its own. Don't use a toast in a corner.
7. **Motion and sound mean something.** Numbers count to their new value and pop when they change
   (`Readout`, `popScale`). A meter's lag fill drains behind the live fill so damage reads.
   Every press plays a UI cue (`click`, `confirm`, `deny`, `hover`) on the `ui` bus, and a game
   can replace each cue with its own sound (`audio.sounds["ui.confirm"]`).
8. **The phone is a first-class screen.** At 377 px wide, the HUD fits the corners and the
   bottom edge without overlapping. Menus become one column. No part sits under another.
   Check both sizes in every PR that touches a screen.

## Per-game theming

A `GameSkin` is the whole look: fonts, the colour roles (`ink`, `face`, `edge`, `lip`, `accent`,
`button`, `paper`, `track`, `good`, `warn`, `bad`), the corner cut (`chamfer`, `notch`,
`square`) and its size, edge width, lip depth, how strips end (`slant`, `arrow`, `swallow`,
`flat`), label tracking and motion. Mount the UI under `GameSkinRoot` with the skin. Every
part reads it, so you change the look in one place. `skinTheme(skin)` is also the `RuneTheme`,
so a game's own `RuneView`s use the same `heading`, `label`, `number`, `body` and `small` text
styles.

Pick the material from the game's fiction:

- A cozy, small-town game uses enamel signs, cream ink, paper slips and slanted ends.
- A machine or salvage game uses gunmetal plates, hazard amber, chamfers and arrow ends.

Two games shouldn't share a skin.

```tsx
/** @jsxImportSource @jgengine/core/ui/jsx */
import { GameSkinRoot, Plate, FramedMeter, GameButton } from "@jgengine/core/ui/game/parts.view";
import type { GameSkin } from "@jgengine/core/ui/game/skin";

export function Hud({ skin, ctx, health }: { skin: GameSkin; ctx: GameContext; health: () => number }) {
  return <GameSkinRoot skin={skin} context={ctx}>
    <RuneView anchor="bottom-left" safe inset={16}>
      <Plate title="Technician">
        <FramedMeter label="Hull" icon={HULL} value={health} max={() => 100} color={f => f < .3 ? skin.colors.bad : skin.colors.good} numbers />
      </Plate>
    </RuneView>
    <RuneView anchor="bottom-right" safe inset={16}>
      <GameButton label="Craft" keyName="C" tone="primary" command={{ name: "craft.open" }} />
    </RuneView>
  </GameSkinRoot>;
}
```

## The parts

| Part | Use it for |
| --- | --- |
| `Plate` | Any panel: a HUD block, a menu column, a dialog. `title` opens it with a `Tab`, and `tone` picks `face`, `accent`, `paper` or `dark`. |
| `Tab` | A section name or a short tag on an accent strip. |
| `GameButton` | Every press: `primary` (the one verb), `secondary`, `danger`, `quiet` (back, close). Sizes are `sm`, `md` and `lg`. |
| `KeyCap` | The key or pad button for an action. |
| `FramedMeter` | Health, charge, oxygen, progress, with an icon cap, a lag fill, cells and the number set on the bar. |
| `Dial` | A gauge (0.75 sweep) or a ring timer (`sweep={1}`), with the number in its hub. |
| `Pips` | Lives, stars, the steps of a short objective. |
| `Readout` | An icon and a big counting number: cash, score, ammo. |
| `Ticket` | A choice the player buys or takes, with a torn-off `stub` for the price and a `Stamp` for its state. |
| `Stamp` | A one-word state ink-stamped on a slip or plate (`Sold`, `Union`, `Cleared`). |
| `Banner` | A moment: a wave, night, a cleared district. |
| `WorldTag` | A label pinned to an entity or a world point through the root's `project`. |

Each part binds to the game's getters at its leaves, so a value change never re-renders a
component (hover and press are the button's own state). Bind a part to an existing getter or subscribed slice. Don't copy state into it.

## Do and don't

The contact sheets come from `bun run shoot --fixture GameUiKit` and
`--fixture GameUiKitSalvage`. Fonts come from the library, so when a fixture runs outside a game,
first put them in `apps/dev/public/fonts/<id>/<id>.woff2`.

| Do | Don't |
| --- | --- |
| ![Kit contact sheet in a diner skin](game-ui/do-kit-diner.jpg) | ![Do Not Disturb before the pass: stacked cards and a sticky-note text wall](game-ui/dont-dnd-hud.jpg) |
| Cut plates, slanted buttons on lips, a hire slip with a stamp, the wave in a dial, cash as a counting readout. | A sticky note of instructions, a grid of identical red cards, and a list of plain buttons in a teal box. |
| ![Kit at 377 px in a salvage skin](game-ui/do-kit-salvage-phone.jpg) | ![Do Not Disturb at 377 px before the pass: panels overlap the worker grid](game-ui/dont-dnd-phone.jpg) |
| At phone width there's one column, nothing overlaps, and the main verb is a big button. | At phone width the town hall covers the worker grid and the abilities cover both. |
| | ![Wildwire's title before the pass: a web page of text](game-ui/dont-wildwire-menu.jpg) |
| | The title screen is a five-step paragraph in a translucent box, with toasts overlapping it. |
