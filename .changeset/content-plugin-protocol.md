---
'@obelism/content-plugin': minor
---

`@obelism/content-plugin/protocol` exports the plugin protocol's message types (`HostMessage`, `PluginMessage`, `ContextMessage`, `OpenEntryRequest`, `NewEntryRequest`) and `PROTOCOL`, so a host or a test speaks it without writing them twice. `PluginContext` gains `can`: `create` mirrors `!readOnly`, and `publish` says whether this environment's review settings let the person publish, so a page hides New from a reader.
