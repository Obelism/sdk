# @obelism/content-plugin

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
