---
bump: patch
type: change
---

Replace a DOM node in an error context or in breadcrumb data with a `[Node]` marker. The SDK copied the own properties of the node before, and React keeps the value of an input there.
