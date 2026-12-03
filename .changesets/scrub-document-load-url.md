---
bump: patch
type: fix
---

Apply `privacy.queryParamsAllowlist` and `privacy.networkBlocklist` to the network breadcrumb for the initial document load. This breadcrumb kept all query params of the page URL, and the blocklist did not stop it.
