---
bump: patch
type: fix
---

Scrub a URL fragment with query params also when one of its values is percent-encoded. A fragment such as `#access_token=...&scope=email%20profile` kept its `access_token`. A `#/` or `#!/` route keeps its query as before.
