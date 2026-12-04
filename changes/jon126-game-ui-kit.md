### Migrate

- The font library no longer ships `inter` or `roboto`; `libraryFontPairing("inter" | "roboto", ...)` now throws. Pick a game face instead (see `docs/game-ui.md`). No game in this repository used them.

### Added

- The Rune game UI kit (`@jgengine/core/ui/game/parts.view`): `GameSkinRoot`, `Plate`, `Tab`, `KeyCap`, `GameButton`, `FramedMeter`, `Dial`, `Pips`, `Ticket`, `Stamp`, `Readout`, `Banner`, `WorldTag` and `popScale`, themed by one `GameSkin` (`@jgengine/core/ui/game/skin`). `docs/game-ui.md` is the direction every game UI follows.
- Font library: Bungee, Baloo 2, Saira Condensed and Chakra Petch (OFL-1.1).
