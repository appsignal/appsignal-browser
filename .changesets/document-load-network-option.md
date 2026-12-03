---
bump: patch
type: fix
---

Do not record the network breadcrumb for the initial document load when `breadcrumbs.network` is `false`. The option stopped all other network breadcrumbs, but this one was still recorded.
