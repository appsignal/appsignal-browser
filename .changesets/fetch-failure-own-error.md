---
bump: patch
type: fix
---

Send a failed `fetch` that the app reports. In Chrome, the stack of a failed request starts in the SDK's `fetch` wrapper. The SDK took this error for one of its own and dropped it, both from `captureError` and as an unhandled rejection. The SDK now sends it, without the wrapper frame in the backtrace. The SDK does not change this for a cancelled request.
