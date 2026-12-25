---
'@obelism/content': patch
---

`createSiteEditing` only returns to a path on the site after signing in or out: a `return_to` that resolves to another address, or that isn't a valid address, now goes to `/`.
