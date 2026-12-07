---
bump: minor
type: add
---

Add the `privacy.redactPaths` option to remove secrets from the paths of captured URLs. Each entry is a route pattern, such as `/invite/:token`. The SDK sends `:token` in place of the segment in that position. It applies the patterns to each URL that `queryParamsAllowlist` scrubs. When you do not call `setRouteTemplate`, errors and vitals group by the pattern that matches the page path, so a secret in the path does not make one error group for each value. The `tracestate` header also names the pattern.
