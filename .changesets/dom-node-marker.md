---
bump: patch
type: change
---

Replace a DOM node, a window or a React fiber in an error context or in breadcrumb data with a marker: `[Node]`, `[Window]` or `[ReactFiber]`. The copy of breadcrumb data took the own properties of a node before, and React keeps the value of an input there.
