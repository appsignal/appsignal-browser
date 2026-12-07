---
bump: patch
type: fix
---

Scrub the script URL of a long task breadcrumb with `privacy.queryParamsAllowlist` and `privacy.redactPaths`, as the SDK does with each other captured URL. The SDK sent the query string of that URL unchanged before.
