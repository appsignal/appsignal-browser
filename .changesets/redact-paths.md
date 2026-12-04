---
bump: minor
type: add
---

Add the `privacy.redactPaths` option to remove secrets from the paths of captured URLs. Each entry is a route pattern, such as `/invite/:token`. The SDK sends `:token` in place of the segment in that position. It applies the patterns to each URL that `queryParamsAllowlist` scrubs. When you set no route template, the pattern that matches the page path is also the route for error grouping, vitals and the `tracestate` header.
