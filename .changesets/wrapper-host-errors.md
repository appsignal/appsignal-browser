---
bump: patch
type: fix
---

Send an error that XHR or the history API throws for the app. The SDK wraps `XMLHttpRequest` `open`, `send` and `setRequestHeader`, and `history.pushState` and `replaceState`. An error that one of these methods throws, such as `send()` before `open()` or a `pushState` to another origin, has a frame of the SDK wrapper in its stack. Where the app loads the SDK from a CDN, the SDK took this error for one of its own and dropped it. The SDK now sends it, without the wrapper frame in the backtrace.
