Main CI green again: the dev report plugin type-checks, a click's late Rune press no longer steals a tree's keyboard focus, and CreatorApp allows software-WebGL warmup after reload

Root cause: Rune hands a drag gesture's press back to the page on its next frame, behind whatever keys the page has handled since. On a node the page activates on click (a hierarchy row), the click had already focused it and its handler had moved focus on; the late press focused the row again and made it the tree's active item, so End selected the last row while the tree still pointed at the clicked one (`HierarchyPanel.view.test.ts` failed 7 of 12 runs on a 4-core Linux box, 2 of 3 CI runs). Separately, `dev/devReportPlugin.ts` accessed `process.env.FLEET_TELEMETRY_STORE` under `noPropertyAccessFromIndexSignature` (TS4111), and `CreatorApp.test.ts` waited only 30 s for `window.__jg.loading` to clear after reload while SwiftShader compiles ~16 editor shaders from scratch (~15.4 s locally, >30 s on 4-core CI, hitting line 69 on all 3 recent CI runs).

### Fixed

- `apps/dev/devReportPlugin.ts`: read `process.env["FLEET_TELEMETRY_STORE"]` so `types` passes.
- A drag's press moves focus only to a Rune node without `onPointerActivate`; a node the page activates on click takes focus from that click, in order with the keys after it.
- `packages/editor/src/CreatorApp.test.ts`: wait up to 90 s (within a 300 s test timeout) for `window.__jg.loading` to clear under software WebGL shader warmup instead of Playwright's 30 s default.
