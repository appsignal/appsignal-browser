---
bump: patch
type: fix
---

The SDK's own requests no longer send a `Referer` header. The default endpoint is the page's origin, so each request sent the full page URL, with its query string, to that endpoint. A request sent with `sendBeacon`, when the tab is hidden, cannot remove the header. For that request, the `Referrer-Policy` of your page applies.
