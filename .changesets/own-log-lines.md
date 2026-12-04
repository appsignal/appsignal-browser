---
bump: patch
type: change
---

Keep the log lines of the SDK out of the console breadcrumbs. Such a line used one of the 25 breadcrumbs of an error, and it can quote the exception of a host hook. `captureError` also ignores a call that a console wrapper of the host makes while the SDK writes such a line.
