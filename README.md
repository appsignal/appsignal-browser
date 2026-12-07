# @appsignal/browser

Standalone JavaScript SDK for frontend error tracking, breadcrumbs, and web vitals. Ships as an ES module and a UMD bundle.

## Interface

### Installation

```sh
npm install @appsignal/browser@beta
```

Call `init()` once, as early in the page lifecycle as you can — anything that throws before it runs is not captured. Gate on your build environment so dev/test/CI stay quiet, and pass a deploy identifier so errors and vitals correlate with releases:

```js
import { init } from "@appsignal/browser";

init({
  key: "your-public-ingestion-key",
  endpoint: "https://appsignal-endpoint.net",
  active: process.env.NODE_ENV === "production",
  appVersion: "2024-03-15.abc1234",
});
```

Without a bundler, the UMD build exposes the same API on an `AppsignalBrowser` global:

```html
<script src="https://cdn.jsdelivr.net/npm/@appsignal/browser@1.0.0-beta.2/dist/browser.umd.js"></script>
```

### Configuration

Everything past `key` and `endpoint` has a default. Full reference:

```ts
interface BrowserConfig {
  key: string;           // Public ingestion key (safe to expose in frontend code)
  endpoint?: string;     // https://appsignal-endpoint.net
  active?: boolean;      // default: true — false makes init() and every public
                         // method a no-op, so call sites need no guarding
  appVersion?: string;   // Release tag, commit SHA, or deploy ID
  serviceName?: string;  // default: "Browser" — this frontend's name in traces;
                         // set one per frontend when you run several

  // Drop with null, mutate to redact. Both run before any buffering,
  // and neither can be `async` — a Promise return is not awaited.
  beforeError?: (event: IncomingError) => IncomingError | null;
  beforeBreadcrumb?: (breadcrumb: Breadcrumb) => Breadcrumb | null;

  errors?: {
    enabled?: boolean;             // default: true
    sampleRate?: number;           // 0..1, default: 1.0
  };
  breadcrumbs?: {
    network?: boolean;             // default: true — fetch/XHR and document load breadcrumbs
    console?: boolean;             // default: true — patches warn/error
    clicks?: boolean;              // default: true
    longTasks?: boolean;           // default: true
  };
  privacy?: {
    queryParamsAllowlist?: string[];  // glob list, default: [] (strip all)
    redactPaths?: string[];           // route patterns, default: [] (paths unchanged)
    networkBlocklist?: string[];      // glob URL patterns — request never recorded
    dom?: {
      maskText?: string[];         // CSS selectors — text content masked
      blockElement?: string[];     // CSS selectors — element + subtree dropped
    };
  };
}
```

To change an option, redeploy with the new value. To stop collection for the rest of the page, call `destroy()` — it takes effect immediately but does not persist across a reload.

### API

```ts
// Called once, early in the page lifecycle
function init(config: BrowserConfig): void;

// Attach tags to every subsequent error payload, for filtering and searching.
// Merges with existing tags; an empty value drops a key; values are coerced to
// strings; at most 32 keys, oldest dropped first. Set once when the value is
// known — after authentication, say:
//   setTags({ plan: user.plan, org_id: user.orgId });
function setTags(tags: Record<string, unknown>): void;

// Remove all error tags. Typically on logout — tags outlive a reload otherwise.
function clearTags(): void;

// Tell the SDK which route template the user is on (e.g. "/users/:id").
// Errors group by it and web vitals attribute to it. Pass null to clear.
function setRouteTemplate(template: string | null): void;

// Add a manual breadcrumb
function addBreadcrumb(breadcrumb: {
  category: string;
  message: string;
  data?: Record<string, unknown>;
}): void;

// Report a caught error manually. Used by framework plugins and try/catch blocks.
// The SDK sends `context` with the error, as its `params`.
function captureError(error: Error, context?: { componentName?: string; [key: string]: unknown }): void;

// Tear down the SDK: flushes remaining data and stops all collection for the
// rest of the page. Does not persist — the next init() collects again.
function destroy(): void;
```

## Behavior

### Error collection

Instrument `window.onerror` and `window.addEventListener("unhandledrejection")`. For each error:

1. Capture: message, filename, line, column, stack trace (as a string).
2. Attach current breadcrumbs (snapshot of the ring buffer).
3. Send immediately (do not buffer).

Stack traces are sent as raw strings.

**Request failures and backend traces.** With `tracePropagationTargets` set, a
matching request that answers 5xx or runs out of time is reported as an error,
carrying the trace and span ids it sent in its `traceparent`. The backend's
spans for that request name that span as their parent, so both ends read as one
trace.

Only a failure the backend can answer for is reported. A timeout means the
server usually took the request and traced it, although a deadline can also
expire during DNS or connect. A request that was refused,
undeliverable or blocked by an extension leaves no span to join, and the browser
reports every one of those the same way, so none of them is reported. They are
still recorded as network breadcrumbs. Successful requests, HTTP 4xx responses,
and intentional cancellations do not generate these reports either. Ordinary
JavaScript errors keep independent traces; there is no time window that
associates them with a preceding request. Fetch responses/rejections remain
unchanged for application code.

**Trace headers and CORS.** When the SDK starts a trace for a matching request,
it sends two headers: `traceparent` and `tracestate`. The `tracestate` header
carries the `serviceName` and the route: the template from `setRouteTemplate`,
else the `privacy.redactPaths` pattern that matches the page, else the page
path. The backend uses them to show the
browser as the caller of its spans. A cross-origin backend must allow both
headers, for example
`Access-Control-Allow-Headers: traceparent, tracestate`. If it allows only
`traceparent`, the browser blocks the preflight and the request fails.

Request reports honor `errors.enabled`, `errors.sampleRate`, `beforeError`,
rate limits, `privacy.networkBlocklist`, and `privacy.queryParamsAllowlist`.
Anchor each tracing pattern on a host. Patterns match `host + pathname`,
including non-default ports, and tracing checks the host separately so path
segments cannot satisfy a host pattern. A wildcard host such as `**/api/**`
still matches that path on third-party hosts. Use `api.example.com/**` for a
specific host, or include its port, such as `api.example.com:8443/**`.

`beforeError` receives `HTTPError` or `TimeoutError`, with request details in
`context.request`; those details are sent as `params.request`. Network
breadcrumb collection can be disabled without disabling request reports.
The same fetch rejection object is not reported again via `captureError` or
the global error handlers after its request report is sent. A new error thrown
by application code after a 500 remains a separate JavaScript error.

**Cross-origin scripts.** When a script from another origin throws, the browser collapses it to an opaque `"Script error."` with no stack and no location, unless that script is served with `crossorigin="anonymous"` **and** an `Access-Control-Allow-Origin` header. The SDK drops these opaque, unsymbolicatable `"Script error."` entries rather than fill the stream with indistinguishable noise. To capture real errors from third-party/CDN-hosted scripts, add `crossorigin="anonymous"` to those `<script>` tags and ensure the host serves the matching CORS header.

**Non-`Error` rejections.** A rejection carrying anything error-shaped — a `name` and `message`, stack or not — keeps both, so a `DOMException` from an aborted fetch reports as `AbortError` rather than losing its identity. Everything else is JSON-stringified so the detail survives in `message` (`reject({ code: 500 })` stays readable), falling back to the value's own string form and then its class name. Primitives use `String()`.

**Error context.** The second argument of `captureError(error, context)` goes to AppSignal as the `params` of the error. `beforeError` receives it as `context` and can change or remove it. The hook gets your own object and not a copy, so return a new `context` when you remove a value. An empty context sends no `params`. When `beforeError` throws, the SDK sends the error without its context. It logs the failure of the hook for the first such error after `init` only. Each later such error also goes out without its context, and without a new log line.

The SDK sends a copy of the context. The copy keeps objects 4 levels deep, with the context as the first level. The result of a `toJSON` method counts as one more level. It keeps 50 entries in each object or array, and 1000 values in total. A deeper object becomes `[Object]` or `[Array]`, and a value after the 1000th becomes `[Truncated]`. The copy takes plain objects and arrays only. Each other object becomes the name of its class, such as `[HTMLInputElement]`, `[KeyboardEvent]` or `[Storage]`, unless it has a `toJSON` method. An error becomes its name and its message, also when it has a `toJSON` method. So pass the fields that you need as plain values, and not an instance of your own class. One limit: a framework can build its own objects as plain objects. Vue does, so the copy takes a Vue component instance or a vnode with its props and its state. The copy does not shorten a string. When the copy is over 32 KB, the SDK sends `{ "value": "[Truncated: over 32 KB]" }` in its place. A hidden tab sends the whole error with `sendBeacon`, which takes 64 KB at most, so this limit leaves room for the stack and the breadcrumbs. The `data` of breadcrumbs has no such limit.

`captureError` does not report a fetch rejection again when the SDK already reported it as a failed request, so the SDK does not send the context of that call. To send details for that failure, report a new error: `captureError(new Error("Order failed", { cause: error }), context)`.

**URL privacy.** The error payload's `environment.url` is scrubbed through `privacy.queryParamsAllowlist`, identically to every other captured URL — raw query params and OAuth fragments never ride along.

**Offline state.** The error payload has `environment.offline: "true"` when `navigator.onLine` is `false` at the moment of the error. An error from an online browser does not have the key.

**Error grouping (`action`).** Errors group server-side by `action`, which is the `setRouteTemplate()` template (e.g. `/users/:id`) when set, else the `privacy.redactPaths` pattern that matches the page, else the raw `location.pathname`. Declaring a template keeps ID-heavy routes from fragmenting into one error group per id — the same route key vitals attribution uses.

**Error tags.** The wire payload's `tags` map carries only what the host set via `setTags()` — arbitrary string key-values, coerced to strings (server-truncated to 256 bytes), capped at 32 keys. The SDK injects no identity of its own.

**beforeError hook.** If provided, called once per error at the entry point — *before* the error breadcrumb is added and *before* deduplication. Returning `null` drops the error completely; none of those side effects fire. Mutating fields on the returned `IncomingError` propagates into the eventual payload. This is the single hook for both noise suppression and field redaction:

```ts
beforeError: (e) => {
  if (/ResizeObserver/.test(e.message)) return null;        // drop noise
  e.message = e.message.replace(emailRe, "[redacted]");     // redact error fields
  e.stack   = e.stack?.replace(emailRe, "[redacted]");
  return e;
}
```

`beforeError` does *not* see `breadcrumbs` — those are attached after the hook approves. Redact breadcrumb-level data in `beforeBreadcrumb` instead (see *Privacy and PII*).

**Throttling.** The same error (same message and top stack frame) is sent at most 5 times per 10 seconds. Independently, total sends are capped at 100 per 10-second window across all distinct errors, which catches a page emitting many *different* errors. If errors go missing during a storm, this is why.

**Top-window scope (by design).** Instrumentation is attached to the top-level `window` only. Same-origin `<iframe>`s have their own `window` (and their own `fetch` / `XMLHttpRequest`), so errors thrown and network calls made *inside* a same-origin iframe are not captured. Cross-origin iframes are inaccessible regardless (same-origin policy). To monitor an embedded same-origin frame, initialize a separate SDK instance inside it.

### Breadcrumbs

Ordered timeline of what happened before an error, snapshotted into the error payload. Some categories have an on/off option in `breadcrumbs.*` at `init()` (see *Configuration*). To drop a category without an option, use `beforeBreadcrumb`.

Error payloads carry the **last 25 breadcrumbs**; older entries drop as newer ones arrive.

| Category | Recorded |
|---|---|
| `navigation` | The URL on init, then every `pushState` / `replaceState` / `popstate` / `hashchange`, with the previous and new URL. |
| `click` | A readable label for the clicked element — `data-breadcrumb` if present, otherwise its semantic type and text (`button "Submit"`, `link "Dashboard"`, `icon "Close"`). Capped at 50 chars. |
| `network` | Method, URL, status and duration for every `fetch` / XHR, plus the initial document load. Carries a `resource_timing` waterfall (dns, connect, ssl, ttfb, download, sizes, protocol) where the browser exposes one. |
| `console` | `console.warn` and `console.error`, first 200 chars. `console.log` is not patched. |
| `long_task` | Any main-thread block over 50 ms, with script attribution where the Long Animation Frame API is available. |
| `visibility` | Tab became hidden or visible. |
| `connectivity` | The browser went offline or online, from the `offline` and `online` events. |
| `error` | Each captured error, so an earlier error appears in a later one's trail. |

URLs are scrubbed through `privacy.queryParamsAllowlist`, and requests matching `privacy.networkBlocklist` — or going to the AppSignal endpoint — are skipped entirely. Request and response **bodies are never captured**; attach what you need with `addBreadcrumb` instead. The `data` of a breadcrumb goes through the same copy as the context of an error.

A network breadcrumb reads `<METHOD> <url> <status>` whenever a response arrived, 404s and 500s included. The `(error)` suffix and `data.error: true` mean the request failed at transport level with no response at all.

Cross-origin requests report zero timings unless the server sends `Timing-Allow-Origin` — a browser restriction, not an SDK one.

### Web vitals

| Metric | Description | Core Web Vital | Per route? |
|--------|-------------|----------------|------------|
| LCP | Largest Contentful Paint — loading performance | Yes | Load only |
| CLS | Cumulative Layout Shift — visual stability | Yes | Yes |
| INP | Interaction to Next Paint — responsiveness | Yes | Yes |
| FCP | First Contentful Paint | No | Load only |
| TTFB | Time to First Byte | No | Load only |

LCP, FCP and TTFB come from [web-vitals](https://github.com/GoogleChrome/web-vitals). Browsers measure them once per page load and never re-fire them for SPA soft navigations, so they belong to the route the page loaded on. CLS and INP accrue over the page lifetime, so the SDK observes them itself and buckets them per route, resetting at each navigation — they need Chromium's `layout-shift` / `event-timing` entry types and aren't emitted where those are missing.

Call `setRouteTemplate()` on each router navigation so vitals aggregate by route shape (`/users/:id`) rather than raw URL.

Vitals flush at route and page boundaries, so a page killed by a crash or force-quit before one of those records nothing for that view. Hash routers segment only when the new hash looks like a route (`#/x` or `#!/x`) — an in-page anchor jump doesn't end a route.

### Event batching and transport

Errors send immediately on capture. Web vitals batch into an `events` payload and flush on page hide, on SPA navigation, and on an explicit `flush()`.

Live requests use `fetch`; unload flushes use `navigator.sendBeacon`. Failed batches retry with backoff, and payloads queue in memory while the browser is offline, draining when it reconnects.

The ingestion key rides as a query parameter: `POST /ingest/browser?api_key=<key>` — worth knowing if you maintain a CSP `connect-src` allowlist.

### Tracking consent

Collection starts when `init()` runs, so a GDPR-style consent gate is a matter of deferring the call until the user has granted consent. On revocation, `destroy()` stops collection immediately — but only for the current page. Store the decision yourself and gate `init()` on it, or the next page load starts collecting again.

### Privacy and PII

**`queryParamsAllowlist`** scrubs every captured URL — network, navigation and long task breadcrumbs, `page_url`, `referrer`, each vital's `page_url`, and the error payload's `environment.url`. Param names are glob-matched, and the default `[]` strips all of them.

A page URL also loses its trailing slash, so `/checkout` and `/checkout/` report as one page. This applies to `page_url`, each vital's `page_url` and `environment.url`. A breadcrumb and `referrer` keep the URL as it occurred.

```
queryParamsAllowlist: ["utm_*", "page"]

https://example.com/search?q=alice@corp.com&page=2
  → https://example.com/search?page=2

https://example.com/dashboard?utm_source=email&token=abc
  → https://example.com/dashboard?utm_source=email

https://example.com/checkout#/payment
  → unchanged — `#/` and `#!/` hash routes and plain anchors are kept verbatim, apart from `redactPaths`

https://example.com/callback#access_token=ey…&token_type=bearer
  → https://example.com/callback
```

That last case is the point of the fragment handling: an OAuth implicit-flow token never reaches us, while `#/route` apps keep working.

**`redactPaths`** removes secrets from the path of each URL that `queryParamsAllowlist` scrubs, and from the path of a `#/` or `#!/` hash route. Use it when a path holds a token or a personal identifier. Each entry is a route pattern:

- A literal segment, such as `invite`, must be equal to the segment in the path.
- `:name` matches any one segment, and the SDK sends `:name` in its place.
- `*` matches any one segment, and the SDK keeps it.
- A final `**` matches the rest of the path, also when it is empty, and the SDK keeps it.
- A host before the first slash, such as `api.example.com/v1/:token`, limits the pattern to that host, on each port. Add a port, such as `api.example.com:8443/v1/:token`, to limit it to that port. Without a host, the pattern applies to every host.

These patterns are not globs. A `*` or `:name` matches exactly one segment, and never an empty one. A `**` is allowed only at the end. A host cannot contain `*`, and it needs a dot unless it is `localhost` or an IPv6 address. So `invite/:token`, without its leading slash, is invalid. Write a host as the browser stores it: an international domain in punycode, and without a final dot. Write a literal segment as it appears in the address bar, such as `/café/:token`, or encoded with uppercase hex, such as `/caf%C3%A9/:token`.

A path matches only when it has the same number of segments as the pattern, unless the pattern ends in `**`. The first pattern that matches applies. A path that matches no pattern goes out unchanged. The SDK logs and skips an invalid pattern.

```
redactPaths: ["/invite/:token", "/measurements/:uuid/:token/:locale/**"]

https://example.com/invite/abc123
  → https://example.com/invite/:token

https://example.com/invite/abc123/accept
  → unchanged: one segment more than the pattern

https://example.com/measurements/7f3c/s3cr3t/en/step/2
  → https://example.com/measurements/:uuid/:token/:locale/step/2
```

When you set no route template, the pattern that matches the page path is also its route. Errors group by it, vitals aggregate by it, and the `tracestate` header names it. So a secret in the path does not make one error group for each value. A template from `setRouteTemplate` wins over the pattern. Use the parameter names of your router in the pattern, so that the pattern and the template are the same string. If they differ, such as `/invite/:token` and `/invite/:code`, errors before your router sets the template go into a different group than the errors after it. A hash route does not give a route.

Send a fixed name such as `:token` for each secret. Do not try to keep part of the value, for example a hash of it. Such a value still makes one group for each user. If a segment after the secret holds an identifier too, redact that segment as well.

A stack trace holds the page URL when the error comes from an inline script or an inline event handler. The SDK scrubs that URL in the stack with `redactPaths` and `queryParamsAllowlist`. It scrubs both the page URL when `init` ran and the current page URL. In a single-page app, a frame of an inline handler that the browser compiled on another page URL keeps that URL. Other text that holds a URL, such as an error message or a console line, is not scrubbed. Scrub it with the filtering hooks below.

**`networkBlocklist`** is glob-matched against host + pathname, where `*` spans a single path segment and `**` spans any number. The request still happens — it just leaves no breadcrumb.

```
networkBlocklist: ["api.stripe.com/**", "*/auth/token", "example.com/users/*/card"]

  api.stripe.com/**          → every request to that host
  */auth/token               → /auth/token on any host
  example.com/users/*/card   → any single id in that position
```

Both `dom.*` selectors act on **click breadcrumbs only**. They do not reach error messages, network URLs or console output — scrub those with `queryParamsAllowlist` and the filtering hooks below.

**`dom.maskText`** replaces the captured text with `[masked]`. The breadcrumb still fires, so you keep the fact that a click happened.

```
maskText: [".order-total"]

click  button "Pay $42.00"   →   click  button "[masked]"
```

**`dom.blockElement`** drops the breadcrumb entirely — no record of the interaction at all. Use it for card forms, SSN fields, or anything that shouldn't surface.

```
blockElement: ["#card-form"]

click  input#cvc   →   (nothing recorded)
```

Both DOM selectors use `el.closest()`, so listing a wrapper covers every descendant.

Other defaults that round out the privacy posture:

- **HTTP bodies (request and response) are never captured.** No config exposes them.
- Console messages truncated at 200 chars.
- The SDK's own requests send no `Referer` header, which would hold the page URL. A request that the SDK sends with `sendBeacon` cannot set this. For that request, the `Referrer-Policy` of your page applies.
- No cookies read or written. The SDK keeps a small set of `appsignal_*` keys in `localStorage` / `sessionStorage` for its own bookkeeping; none of them is a user identifier.
- The `context` of `captureError` goes out with the error. The SDK does not scrub it, so remove in `beforeError` what must not leave the browser. When that hook throws, the context stays in the browser.

**Filtering hooks.** Two early-pipeline callbacks, both run before any buffering:

- `beforeError(event) → IncomingError | null` — fires once per error at the SDK's entry point, before the error breadcrumb is added and before dedupe. Mutate to redact `message`/`stack`/etc.; return `null` to drop (no breadcrumb pollution, no dedupe slot consumed). Sync only — a `Promise` return is detected, logged as a `console.error`, and the event is dropped.
- `beforeBreadcrumb(breadcrumb) → Breadcrumb | null` — fires once per breadcrumb at insertion (network, click, navigation, console, long_task, visibility, connectivity, error, manual). Mutate to redact `message`/`data`; return `null` to drop. When the hook throws, the SDK keeps the time and the category of that breadcrumb, replaces its message with `[Removed: beforeBreadcrumb failed]` and removes its data. It logs the failure for the first such breadcrumb after `init` only.

## React (`@appsignal/browser/react`)

A subpath export of this package — nothing extra to install. `ErrorBoundary` catches React render errors via `componentDidCatch` and reports them through the core SDK's error pipeline. React does not expose error boundaries as hooks, so it is a class component.

**Props:**
- `captureError` (required) — the `captureError` function imported from `@appsignal/browser`. Passed as a prop to avoid coupling to module resolution (works for ESM and UMD).
- `fallback` — React node or render function `(error, reset) => ReactNode`. Shown when an error is caught.
- `onError` — optional callback `(error, componentStack) => void`. Called before sending to AppSignal.

**Error context:** Each captured error includes `componentName` (parsed from the component stack) and `componentStack` (the full React hierarchy at the time of the error) in the `context` field. The SDK sends this context as the `params` of the error, and replaces it with a marker when it is over 32 KB.

**`withErrorBoundary` HOC:** Wraps any component in an `ErrorBoundary`. Same props minus `children`.

```tsx
import { captureError } from "@appsignal/browser";
import { ErrorBoundary, withErrorBoundary } from "@appsignal/browser/react";

// Direct usage
<ErrorBoundary captureError={captureError} fallback={<p>Something went wrong</p>}>
  <App />
</ErrorBoundary>

// HOC
const SafeWidget = withErrorBoundary(Widget, {
  captureError,
  fallback: <p>Widget failed to load</p>,
});
```
