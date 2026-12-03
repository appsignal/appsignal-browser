---
bump: patch
type: add
---

Send the context of `captureError` with the error. The second argument of `captureError(error, context)` now goes to AppSignal as the `params` of the error. The React `ErrorBoundary` sends its component name and component stack this way. If you already pass a context, check what it holds, because the SDK now sends it. Use `beforeError` to change or remove the context before the SDK sends it. The SDK replaces a context over 32 KB with a `[Truncated: over 32 KB]` marker, and still sends the error.
