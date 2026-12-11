# @obelism/content-plugin

## 0.6.2

### Patch Changes

- Updated dependencies [8a10b6f]
  - @obelism/content@0.35.0

## 0.6.1

### Patch Changes

- Updated dependencies [fbd0118]
- Updated dependencies [e33a58f]
- Updated dependencies [c8f9277]
  - @obelism/content@0.34.0

## 0.6.0

### Minor Changes

- efd5700: A field plugin can take more room, if its manifest says so. `plugin.expand()` and `plugin.collapse()` ask Content to give the field the entry page (or hand it back), resolving once Content has applied it. Expanding needs the manifest's `expandable: true` — that consent is also what gets the frame fullscreen, and it is Content's own Expand button — and only works on the entry page: `context.expandable` is true there and false everywhere else. Without it `expand()` rejects with a `PluginError`, code `not_available`, without asking (the canvas panel, the site form, and Content from before this); Content declines within three seconds of the person collapsing it with code `refused`. A field location in the manifest takes `expandable` and `width: 'full'` (the whole content area, the entry page's aside moving below the form), both in `MANIFEST_SCHEMA`. `PluginContext` gains `display` (`'inline' | 'expanded'`), `expandable` and `viewportHeight`, and is re-sent when any of them changes. While expanded, the SDK collapses on Escape in the frame; Content's Back button always works. `autoHeight` now measures the page's content rather than the document, so the frame grows with content that overflows the body and shrinks again, pauses while expanded and reports again on collapsing; a frame's height maxes at 20000 px.
- 6c70246: `PluginContext` gains an optional `permissions`: what the Organization granted (the installed manifest's, which lags the one a plugin serves until an admin accepts its update in Content), as `PluginPermission`s, exported from `.` and `./protocol`. Older Content doesn't send it. `openEntry` now returns a promise: it resolves once Content opens the entry (`entryOpened`) and rejects when Content doesn't, where it used to be dropped silently; a caller that ignores the promise sees an unhandled rejection when it is refused. Older Content, which sends no `permissions`, doesn't answer `openEntry`: there it resolves as soon as it has asked. `openEntry`, `newEntry` and `token()` reject with the new `PluginError`, whose message is Content's (so `Refused` checks keep working) and whose `code` is `not_granted`, `not_available`, `refused` or `invalid` when Content sends one. When `context.permissions` lacks `navigate`, `openEntry` and `newEntry` reject with `not_granted` (`navigate isn't granted to this plugin`, Content's own wording) without asking Content, and so does `token()` without `token`.

## 0.5.0

### Minor Changes

- de43644: `@obelism/content-plugin/content` exports `createContentClient`: a `ContentClient` for a page plugin's own Space environment, drafts included, reading as the person while they may read there. It needs the `token` permission and asks Content for a fresh context token shortly before the five-minute one expires, one request shared between concurrent reads; a 401 (a token that expired on the way) drops the cache and retries once. Its source is anything with the plugin's `token()`, so a connected frame passes the plugin and a backend passes the token the frame sent it. It is a subpath, so a plugin that only edits a field doesn't load `@obelism/content`.
- 2f81642: Plugins on a page can open an entry and Content's New entry dialog (`openEntry`, `newEntry`, the `navigate` permission).
- e01f306: `@obelism/content-plugin/protocol` exports the plugin protocol's message types (`HostMessage`, `PluginMessage`, `ContextMessage`, `OpenEntryRequest`, `NewEntryRequest`) and `PROTOCOL`, so a host or a test speaks it without writing them twice. `PluginContext` gains `can`: `create` is whether the person's role may create entries, and `publish` whether they may publish in this environment (in a reviewed one, admins only), so a page hides New from a reader.

## 0.4.0

### Minor Changes

- 02091bd: `verifyContextToken` no longer accepts ES256 tokens. Content signs plugin context tokens ML-DSA-65 only since its 2026-12-03 rotation: a plugin on 0.3 or later verifies those, and 0.2 or earlier must upgrade. `jose` is no longer a runtime dependency: the base64url and header decoding are local, and only the ML-DSA-65 verifier (`@noble/post-quantum`) remains.

## 0.3.0

### Minor Changes

- 3621d49: `verifyContextToken` verifies plugin context tokens signed ML-DSA-65 (post-quantum) as well as ES256, on any runtime: the JWKS fetch and the ML-DSA signature check run on every backend, including Workers, which lack WebCrypto ML-DSA. Every failure now throws a `ContextTokenError` (jose's ES256 errors are wrapped as its `cause`). `ContextTokenClaims` gains an optional `secondFactor` (`'totp' | 'recovery_code' | 'passkey' | 'delegated'`), and tokens without an `exp` or with missing required claims are refused.

## 0.2.0

### Minor Changes

- 2a00f8e: `MANIFEST_SCHEMA` takes `contentTypes`: up to five content types a plugin brings into a Space environment's model when it is turned on there.

## 0.1.0

### Minor Changes

- d18f2a8: New package: build Obelism Content plugins. `connect()` speaks Content's plugin protocol from the plugin's frame (context, `setValue`, height, links, toasts, context tokens), `usePlugin()` from `/react` keeps it in React state, and `verifyContextToken()` from `/server` checks a context token against Content's JWKS. `MANIFEST_SCHEMA` is the manifest's JSON Schema.
