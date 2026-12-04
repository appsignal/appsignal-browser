---
bump: patch
type: fix
---

Scrub the script URL of a long task breadcrumb through `privacy.queryParamsAllowlist`, as the SDK does with each other captured URL. The SDK sent the query string of that URL unchanged before.
