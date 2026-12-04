---
bump: patch
type: change
---

Scrub the page URL in the stack trace of an error with `privacy.queryParamsAllowlist`. An error from an inline script or an inline event handler has the page URL in its stack frames, and the SDK sent its query string unchanged before.
