---
'@obelism/content-plugin': minor
---

`PluginContext` gains `permissions`: what the Organization granted (the installed manifest's, which lags the one a plugin serves until an admin accepts its update in Content), as `PluginPermission`s, exported from `.` and `./protocol`. Older Content doesn't send it. `openEntry` now returns a promise: it resolves once Content opens the entry (`entryOpened`) and rejects when Content doesn't, where it used to be dropped silently; a caller that ignores the promise sees an unhandled rejection when it is refused. `openEntry`, `newEntry` and `token()` reject with the new `PluginError`, whose message is Content's (so `Refused` checks keep working) and whose `code` is `not_granted`, `not_available`, `refused` or `invalid` when Content sends one. When `context.permissions` lacks `navigate`, `openEntry` and `newEntry` reject with `not_granted` without asking Content, and so does `token()` without `token`.
