---
bump: patch
type: change
---

Send an error without its context when `beforeError` throws, and log the failure of the hook once. The SDK sent the error unchanged before, which for a failed request included `params.request`.
