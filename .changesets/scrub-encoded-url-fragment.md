---
bump: patch
type: fix
---

Apply `privacy.queryParamsAllowlist` to more URL fragments. The SDK kept a fragment whole when it could not read it back unchanged as a query string, so `#access_token=...&scope=email%20profile` went out with its token. A route with a query, such as `#inbox?tab=a`, keeps the route, and the allowlist now applies to its query. A route that starts with `#/` or `#!/` still keeps its full query.
