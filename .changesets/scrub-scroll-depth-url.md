---
bump: patch
type: fix
---

Apply `privacy.queryParamsAllowlist` to the URL in the scroll depth breadcrumb. This breadcrumb kept all query params of the page URL. The SDK sends it only when `session.enabled` is `true`.
