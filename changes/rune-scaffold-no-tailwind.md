### Changed

- New game scaffolds no longer install Tailwind or emit game stylesheets. The embedded editor loads its own compiled styles, and syncing an existing scaffold preserves its stylesheet imports and Tailwind Vite config.

### Fixed

- The dev runner can open a game from another checkout when it has no optional `src/style.css`.
