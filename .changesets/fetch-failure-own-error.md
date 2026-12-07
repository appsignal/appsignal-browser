---
bump: patch
type: fix
---

Send a failed `fetch` that the app reports. A request that did not reach the server, such as one blocked by the network, rejects with an error whose stack starts in the SDK's `fetch` wrapper. The SDK took this error for one of its own and dropped it, both from `captureError` and as an unhandled rejection. The SDK now sends it, without the wrapper frame in the backtrace.
