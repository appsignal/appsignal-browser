---
bump: patch
type: change
---

Keep the log lines of the SDK out of the console breadcrumbs. A line that starts with `[appsignal]` reports a failure inside the SDK, and it used one of the 25 breadcrumbs of an error.
