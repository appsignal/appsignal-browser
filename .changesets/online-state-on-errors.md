---
bump: patch
type: add
---

Mark an error that occurs while the browser is offline. The error payload then has `environment.offline` set to `"true"`. An error from an online browser does not have this key.
