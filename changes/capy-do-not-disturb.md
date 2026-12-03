Beacon Bastion becomes Do Not Disturb: hire an analog town’s workers to defend three districts against marching gadgets.

Engine seam: packages/core/src/editor/sceneSet.ts, packages/core/src/game/gameFlow.ts, packages/core/src/shell/GamePlayerShell.draw.tsx, packages/core/src/ui/runeUi.view.ts, packages/core/src/worldModel/worldModel.ts, packages/editor/src/mcp/cli.ts, packages/editor/src/mcp/loadGameLayers.ts, packages/jgengine/src/templates/harnessScripts.ts

### Migrate

- Do Not Disturb cannot continue old Beacon Bastion saves with the previous game’s towers and raiders; the stored bytes are preserved.

### Added

- `createSceneSet` (`@jgengine/core/editor/sceneSet`): ⚠ undocumented Also `PlayableSceneSwitch`, `SceneSet`, `SceneSetEntry`, `SceneSetOptions`, `SceneSetStorage`, `withSceneSet`.
- `defineRebindCommand` (`@jgengine/core/game/gameFlow`): `settings.rebind` binds an action to new keys (null restores the game's), as the Controls settings do.
- `DEFAULT_SCENE_FILE` (`@jgengine/editor/mcp/cli`): The scene document a game ships by default. Also `SceneCatalogsResult`.
- `loadGameSceneFile` (`@jgengine/editor/mcp/loadGameLayers`): One of a game's other scene documents (a second map), read straight from `games/<id>/src/<file>` rather than through its `editorLayers` module, which names only the live scene.

### Changed

- Beacon Bastion becomes Do Not Disturb: hire an analog town’s workers to defend three districts against marching gadgets.

### Fixed

- Switching an authored scene and returning to it rebuilds the original playable against its own scene document.
- Editor CLI map saves reject edits to catalogs inherited from the primary scene rather than discarding those edits.
- Rune sends the first move over an active control to the canvas without bubbling a duplicate to the page.
- Browser drive gives slow controls the full time limit to appear before counting their movement samples.
