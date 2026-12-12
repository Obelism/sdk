---
'@obelism/content': patch
---

`SAFE_HREF` refuses an address that starts with `/` followed by `\`, or by a tab or newline before a `/` or `\`: browsers read those as `//`, so as another site. Rich text links starting that way render as plain text in `richTextToHtml`, `@obelism/content-react` and `@obelism/content-vue`.
