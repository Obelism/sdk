---
'@obelism/content': minor
---

Manual entry order. `getEntries` and `getAllEntries` document `order: 'position'` (and `-position`): an entry's manual order within its folder, for a query limited to one folder with `parentPath`, e.g. `getEntries({ parentPath: 'docs', order: 'position' })`. Without `order`, entries come by `position`, then `name`. The `entry.moved` webhook's `data.entry` carries `position`, its place in its folder after the move.
