# @obelism/content-plugin

## 0.3.0

### Minor Changes

- 3621d49: `verifyContextToken` verifies plugin context tokens signed ML-DSA-65 (post-quantum) as well as ES256, on any runtime: the JWKS fetch and the ML-DSA signature check run on every backend, including Workers, which lack WebCrypto ML-DSA. Every failure now throws a `ContextTokenError` (jose's ES256 errors are wrapped as its `cause`). `ContextTokenClaims` gains an optional `secondFactor` (`'totp' | 'recovery_code' | 'passkey' | 'delegated'`), and tokens without an `exp` or with missing required claims are refused.

## 0.2.0

### Minor Changes

- 2a00f8e: `MANIFEST_SCHEMA` takes `contentTypes`: up to five content types a plugin brings into a Space environment's model when it is turned on there.

## 0.1.0

### Minor Changes

- d18f2a8: New package: build Obelism Content plugins. `connect()` speaks Content's plugin protocol from the plugin's frame (context, `setValue`, height, links, toasts, context tokens), `usePlugin()` from `/react` keeps it in React state, and `verifyContextToken()` from `/server` checks a context token against Content's JWKS. `MANIFEST_SCHEMA` is the manifest's JSON Schema.
