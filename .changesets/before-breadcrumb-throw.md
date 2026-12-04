---
bump: patch
type: change
---

Remove the message and the data of a breadcrumb when `beforeBreadcrumb` throws. The breadcrumb keeps its time and its category, and its message becomes `[Removed: beforeBreadcrumb failed]`, so the trail of an error shows that the hook is broken. The SDK recorded the breadcrumb unchanged before, so a hook with a bug let through what it was there to remove.
