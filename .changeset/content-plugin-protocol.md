---
'@obelism/content-plugin': minor
---

`@obelism/content-plugin/protocol` exports the plugin protocol's message types (`HostMessage`, `PluginMessage`, `ContextMessage`, `OpenEntryRequest`, `NewEntryRequest`) and `PROTOCOL`, so a host or a test speaks it without writing them twice. `PluginContext` gains `can`: `create` is whether the person's role may create entries, and `publish` whether they may publish in this environment (in a reviewed one, admins only), so a page hides New from a reader.
