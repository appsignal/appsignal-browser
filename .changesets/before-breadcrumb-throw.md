---
bump: minor
type: change
---

Remove the message and the data of a breadcrumb when `beforeBreadcrumb` throws. The breadcrumb keeps its time and its category, and its message becomes `[Removed: beforeBreadcrumb failed]`, so the trail of an error shows that the hook is broken. The SDK recorded the breadcrumb unchanged before, so a hook with a bug let through what it was there to remove.

**Action needed:** Make sure that your `beforeBreadcrumb` hook does not throw for any breadcrumb. A hook that reads `breadcrumb.data.url` throws for a click breadcrumb, which has no such field, and that breadcrumb now goes out as the marker. Use `breadcrumb.data?.url`, or check the category first.
