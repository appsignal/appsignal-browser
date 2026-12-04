---
bump: minor
type: change
---

Send an error without its context when `beforeError` throws, and log the failure of the hook once. The SDK sent the error unchanged before, which for a failed request included `params.request`.

**Action needed:** Make sure that your `beforeError` hook does not throw for any error. A failed request for which the hook throws now goes out without `params.request`.
