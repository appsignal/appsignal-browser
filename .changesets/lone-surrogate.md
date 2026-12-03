---
bump: patch
type: fix
---

Repair half of an emoji in each payload that the SDK sends. The SDK cuts a click label at 50 characters and a console line at 200, and a cut inside an emoji made the server refuse the whole payload.
