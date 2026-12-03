---
bump: patch
type: fix
---

Apply `privacy.queryParamsAllowlist` to more URL fragments. A fragment with a percent-encoded value, such as `#access_token=...&scope=email%20profile`, kept all its params. A route with a query, such as `#inbox?tab=a`, keeps the route, and the allowlist now applies to its query. A route that starts with `#/` or `#!/` still keeps its full query.
