---
bump: patch
type: change
---

Replace a DOM node or a window in an error context or in breadcrumb data with a `[Node]` or `[Window]` marker. The copy of breadcrumb data took the own properties of a node before, and React keeps the value of an input there.
