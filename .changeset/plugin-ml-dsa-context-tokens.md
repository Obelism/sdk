---
'@obelism/content-plugin': minor
---

`verifyContextToken` now verifies plugin context tokens signed ML-DSA-65 (post-quantum) in addition to ES256, on any runtime: the JWKS fetch and the ML-DSA signature check run on every backend, including Workers, which lack WebCrypto ML-DSA.
