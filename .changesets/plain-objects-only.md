---
bump: minor
type: change
---

Copy only plain objects and arrays from an error context and from breadcrumb data. Each other object, such as a DOM node, an event or an instance of your own class, becomes the name of its class, for example `[HTMLInputElement]`, unless it has a `toJSON` method. An error becomes its name and its message. The copy took the own properties of each object before, and React keeps the value of an input in the properties of its node. A framework object that is a plain object, such as a Vue component instance, is still copied.

**Action needed:** If you pass an instance of your own class in the `data` of a breadcrumb, pass the fields that you need as plain values.
