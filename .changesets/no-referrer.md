---
bump: patch
type: change
---

Send no `Referer` header with the requests of the SDK. The default endpoint is the origin of the page, so by default each request sent the full page URL, with its query string, to that endpoint. A request that the SDK sends with `sendBeacon` cannot set this.
