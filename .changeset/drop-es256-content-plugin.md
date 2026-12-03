---
'@obelism/content-plugin': minor
---

`verifyContextToken` no longer accepts ES256 tokens. Content signs plugin context tokens ML-DSA-65 only since its 2026-12-03 rotation: a plugin on 0.3 or later verifies those, and 0.2 or earlier must upgrade. `jose` is no longer a runtime dependency: the base64url and header decoding are local, and only the ML-DSA-65 verifier (`@noble/post-quantum`) remains.
