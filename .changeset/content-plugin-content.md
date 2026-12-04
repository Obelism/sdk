---
'@obelism/content-plugin': minor
---

`@obelism/content-plugin/content` exports `createContentClient`: a `ContentClient` for a page plugin's own Space environment, drafts included, reading as the person while they may read there. It needs the `token` permission and asks Content for a fresh context token shortly before the five-minute one expires, one request shared between concurrent reads; a 401 (a token that expired on the way) drops the cache and retries once. Its source is anything with the plugin's `token()`, so a connected frame passes the plugin and a backend passes the token the frame sent it. It is a subpath, so a plugin that only edits a field doesn't load `@obelism/content`.
