### Migrate

- Custom `WorldModelStorage` and readers of `GameSpec.store` should use `WorldModelStoredState` for the stored slot. Read facts through `world.fact()` or use `readStoredWorldFact()` to bypass live facts and totals. Old flat slots load without rewriting the save, and `WorldModel.snapshot()` still returns the flat `WorldModelState`.
- Storage adapters must replace published values rather than editing them in place. Indexed context slots require the new engine on both peers and when reopening a context save; older engines only understand flat slots. Renaming facts in an indexed save requires flattening and reindexing them.

### Fixed

- World-model writes copy only the branches and fact buckets they touch instead of copying the entire fact table. Previously published store values and replication baselines remain unchanged.
