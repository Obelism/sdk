---
'@obelism/content-plugin': minor
---

`verifyContextToken` verifies plugin context tokens signed ML-DSA-65 (post-quantum) as well as ES256, on any runtime: the JWKS fetch and the ML-DSA signature check run on every backend, including Workers, which lack WebCrypto ML-DSA. Every failure now throws a `ContextTokenError` (jose's ES256 errors are wrapped as its `cause`). `ContextTokenClaims` gains an optional `secondFactor` (`'totp' | 'recovery_code' | 'passkey' | 'delegated'`), and tokens without an `exp` or with missing required claims are refused.
