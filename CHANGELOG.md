# AppSignal for Browsers Changelog

## 1.0.0-beta.12

_Published on 2026-12-07._

### Fixed

- Send a failed `fetch` that the app reports. In Chrome, the stack of a failed request starts in the SDK's `fetch` wrapper. The SDK took this error for one of its own and dropped it, both from `captureError` and as an unhandled rejection. The SDK now sends it, without the wrapper frame in the backtrace. The SDK does not change this for a cancelled request. (patch [6436fef](https://github.com/appsignal/appsignal-browser/commit/6436fefdf710ff94dbb639a2e88f9b96c9472540))

## 1.0.0-beta.11

_Published on 2026-12-07._

### Added

- Send the context of `captureError` with the error. The second argument of `captureError(error, context)` now goes to AppSignal as the `params` of the error. The React `ErrorBoundary` sends its component name and component stack this way. The SDK replaces a context over 32 KB with a `[Truncated: over 32 KB]` marker, and still sends the error.

  **Action needed:** If you already pass a context to `captureError`, or use the React `ErrorBoundary`, check what the context holds before you upgrade, because the SDK now sends it. Use `beforeError` to change or remove it.

  (minor [05e1380](https://github.com/appsignal/appsignal-browser/commit/05e1380359751d2825bfa2d3801777a05e3a90e1))
- Add the `privacy.redactPaths` option to remove secrets from the paths of captured URLs. Each entry is a route pattern, such as `/invite/:token`. The SDK sends `:token` in place of the segment in that position. It applies the patterns to each URL that `queryParamsAllowlist` scrubs. When you do not call `setRouteTemplate`, errors and vitals group by the pattern that matches the page path, so a secret in the path does not make one error group for each value. The `tracestate` header also names the pattern. (minor [6ff1044](https://github.com/appsignal/appsignal-browser/commit/6ff1044d0487fef24cc29cbb0cea1997c6028afa))

### Changed

- Remove the message and the data of a breadcrumb when `beforeBreadcrumb` throws. The breadcrumb keeps its time and its category, and its message becomes `[Removed: beforeBreadcrumb failed]`, so the trail of an error shows that the hook is broken. The SDK recorded the breadcrumb unchanged before, so a hook with a bug let through what it was there to remove.

  **Action needed:** Make sure that your `beforeBreadcrumb` hook does not throw for any breadcrumb. A hook that reads `breadcrumb.data.url` throws for an error breadcrumb, which has no `data`, and that breadcrumb now goes out as the marker. Use `breadcrumb.data?.url`, or check the category first.

  (minor [05e1380](https://github.com/appsignal/appsignal-browser/commit/05e1380359751d2825bfa2d3801777a05e3a90e1))
- Send an error without its context when `beforeError` throws, and log the failure of the hook once. The SDK sent the error unchanged before, which for a failed request included `params.request`.

  **Action needed:** Make sure that your `beforeError` hook does not throw for any error. A failed request for which the hook throws now goes out without `params.request`.

  (minor [05e1380](https://github.com/appsignal/appsignal-browser/commit/05e1380359751d2825bfa2d3801777a05e3a90e1))
- Copy only plain objects and arrays from an error context and from breadcrumb data. Each other object, such as a DOM node, an event or an instance of your own class, becomes the name of its class, for example `[HTMLInputElement]`, unless it has a `toJSON` method. An error becomes its name and its message. The copy took the own properties of each object before, and React keeps the value of an input in the properties of its node. A framework object that is a plain object, such as a Vue component instance, is still copied.

  **Action needed:** If you pass an instance of your own class in the `data` of a breadcrumb, pass the fields that you need as plain values.

  (minor [05e1380](https://github.com/appsignal/appsignal-browser/commit/05e1380359751d2825bfa2d3801777a05e3a90e1))
- Keep the log lines of the SDK out of the console breadcrumbs. Such a line used one of the 25 breadcrumbs of an error, and it can quote the exception of a host hook. `captureError` also ignores a call that a console wrapper of the host makes while the SDK writes such a line. (patch [05e1380](https://github.com/appsignal/appsignal-browser/commit/05e1380359751d2825bfa2d3801777a05e3a90e1))

### Fixed

- Repair half of an emoji in each payload that the SDK sends. The SDK cuts a click label at 50 characters and a console line at 200, and a cut inside an emoji made the server refuse the whole payload. (patch [05e1380](https://github.com/appsignal/appsignal-browser/commit/05e1380359751d2825bfa2d3801777a05e3a90e1))
- Scrub the script URL of a long task breadcrumb with `privacy.queryParamsAllowlist` and `privacy.redactPaths`, as the SDK does with each other captured URL. The SDK sent the query string of that URL unchanged before. (patch [6ff1044](https://github.com/appsignal/appsignal-browser/commit/6ff1044d0487fef24cc29cbb0cea1997c6028afa))
- Scrub the page URL in the stack trace of an error with `privacy.queryParamsAllowlist` and `privacy.redactPaths`. An error from an inline script or an inline event handler has the page URL in its stack frames, and the SDK sent its query string unchanged before. (patch [6ff1044](https://github.com/appsignal/appsignal-browser/commit/6ff1044d0487fef24cc29cbb0cea1997c6028afa))
- The SDK's own requests no longer send a `Referer` header. The default endpoint is the page's origin, so each request sent the full page URL, with its query string, to that endpoint. A request that the SDK sends with `sendBeacon` cannot remove the header. For that request, the `Referrer-Policy` of your page applies. (patch [6ff1044](https://github.com/appsignal/appsignal-browser/commit/6ff1044d0487fef24cc29cbb0cea1997c6028afa))

## 1.0.0-beta.10

_Published on 2026-12-03._

### Added

- Add a `connectivity` breadcrumb. The SDK records it each time the browser goes offline or online, so the breadcrumbs of an error show a lost connection. (patch [ebf58c1](https://github.com/appsignal/appsignal-browser/commit/ebf58c15f1e0b8983ddc51e1a79db65017863855))
- Mark an error that occurs while the browser is offline. The error payload then has `environment.offline` set to `"true"`. An error from an online browser does not have this key. (patch [ebf58c1](https://github.com/appsignal/appsignal-browser/commit/ebf58c15f1e0b8983ddc51e1a79db65017863855))

### Fixed

- Do not record the network breadcrumb for the initial document load when `breadcrumbs.network` is `false`. The option stopped all other network breadcrumbs, but this one was still recorded. (patch [ebf58c1](https://github.com/appsignal/appsignal-browser/commit/ebf58c15f1e0b8983ddc51e1a79db65017863855))
- Apply `privacy.queryParamsAllowlist` and `privacy.networkBlocklist` to the network breadcrumb for the initial document load. This breadcrumb kept all query params of the page URL, and the blocklist did not stop it. (patch [ebf58c1](https://github.com/appsignal/appsignal-browser/commit/ebf58c15f1e0b8983ddc51e1a79db65017863855))
- Apply `privacy.queryParamsAllowlist` to more URL fragments. The SDK kept a fragment whole when it could not read it back unchanged as a query string, so `#access_token=...&scope=email%20profile` went out with its token. A route with a query, such as `#inbox?tab=a`, keeps the route, and the allowlist now applies to its query. A route that starts with `#/` or `#!/` still keeps its full query. (patch [ebf58c1](https://github.com/appsignal/appsignal-browser/commit/ebf58c15f1e0b8983ddc51e1a79db65017863855))
- Apply `privacy.queryParamsAllowlist` to the URL in the scroll depth breadcrumb. This breadcrumb kept all query params of the page URL. The SDK sends it only when `session.enabled` is `true`. (patch [ebf58c1](https://github.com/appsignal/appsignal-browser/commit/ebf58c15f1e0b8983ddc51e1a79db65017863855))

## 1.0.0-beta.9

_Published on 2026-10-23._

### Added

- Send the SDK version with every payload sent to AppSignal. (patch [0ae94e5](https://github.com/appsignal/appsignal-browser/commit/0ae94e51337abff1e5a922547cb7c3ad5b6e0a58))

## 1.0.0-beta.8

_Published on 2026-10-23._

### Changed

- Send the `tracestate` header with each traced request, so the trace shows the
  front end's service name and route; allow it in your CORS configuration next
  to `traceparent`.

  **Action needed:** Update your CORS configuration to allow the `tracestate` header, for example: `Access-Control-Allow-Headers` with value `content-type, traceparent, tracestate`

  (minor [f9e3599](https://github.com/appsignal/appsignal-browser/commit/f9e3599e452aca2bb2ecb7de1ded1fbdf2a5bba6))

## 1.0.0-beta.7

_Published on 2026-10-06._

### Added

- Report a failed request as an error, in the trace of the backend work it
  caused. A request matching `tracePropagationTargets` sends a `traceparent`
  header that names a span, and the backend's spans for that request point at it.
  Until now the browser never sent that span, so those spans named a parent that
  does not exist. A request that answers 5xx, or runs out of time, is now
  reported as an `HTTPError` or a `TimeoutError` carrying that span's ids, so the
  error and the backend work beneath it read as one trace.

  Only a failure the backend can answer for is reported. A timeout means the
  server usually took the request and traced it, although a deadline can also
  expire during DNS or connect. A request that was refused,
  undeliverable or blocked by an extension leaves no span to join, and the browser
  reports every one of those the same way, so none of them is reported. A 4xx is
  not a failure, and a deadline missed while the device is offline says nothing
  about the backend. A rejection that the SDK reports this way is not reported a
  second time when it reaches `window.onerror`.

  (minor [49ad5ff](https://github.com/appsignal/appsignal-browser/commit/49ad5ffc534a3b83b4dd859a1e2aca8ffa2ad552))
- Add the `serviceName` option. It names this frontend as a service in traces,
  and every error report carries it. The default is `Browser`. Set one name per
  frontend when one organization runs several.

  (minor [49ad5ff](https://github.com/appsignal/appsignal-browser/commit/49ad5ffc534a3b83b4dd859a1e2aca8ffa2ad552))

### Fixed

- Keep the SDK's own posts out of the network hook. A propagation target that
  covers the ingest host no longer adds a `traceparent` to them, and they skip
  any `fetch` wrapper that the host installs after `init`.

  A network breadcrumb now carries the trace id of its own request. Two requests
  to one URL that answered out of order could swap their ids before.

  (patch [fa7bdcb](https://github.com/appsignal/appsignal-browser/commit/fa7bdcb29af78009f9d47557e8c10ed4139cc125))

## 1.0.0-beta.6

_Published on 2026-09-18._

### Fixed

- Report errors from a tab that is not in front. `sendError` uses `sendBeacon`
  when the tab is hidden, and it sent the body with the type `application/json`.
  That type is not CORS-safelisted, so the beacon becomes a CORS request, and the
  credentials mode of a beacon is always `include`. The preflight then gets
  `Access-Control-Allow-Origin: *` and fails, the POST does not leave the browser,
  and `sendBeacon` returns true. The beacon now uses `text/plain`, which the events
  channel already used and which the endpoint reads raw. This applies to each
  hidden tab, not only to page unload.

  Keep the request that caused an error in that error. The network breadcrumb
  waited up to 150ms for its resource timing, which put it after an error from the
  response handler of the caller. The payload of that error is the only path to
  the server when session streaming is off, so the request and its `trace_id` went
  missing. The SDK now adds the breadcrumb immediately and adds the timing when
  the PerformanceObserver supplies it. A failed request also keeps its own
  `trace_id` now: it did not consume the id, and `pendingTraces` is a FIFO queue
  with a URL key, so the next request to that URL took it. A request that the host
  cancels reports as cancelled, not as a failure, for the same reason.

  Count each payload size in bytes. `String.length` counts UTF-16 units, so a body
  of 3-byte characters passed a check at three times the limit. The limit of 10 MB
  for one payload, the budget of 32 MB for the queue, and the cap of 64 KB for the
  beacon all used that count. A payload that the beacon cannot take now goes to
  the retry queue, which a tab that is hidden but still alive can drain.

  (patch [b2c4c58](https://github.com/appsignal/appsignal-browser/commit/b2c4c58fd94633a34a08f4fe2428e2f58039083b))

## 1.0.0-beta.5

_Published on 2026-09-17._

### Fixed

- Keep every public method from throwing into the host page. `init` was guarded,
  and the other ten exports were not, so a failure inside the SDK surfaced in
  whoever called it: a React render, a router effect, a catch block. Each export
  now logs the failure and returns.

  A `beforeError` hook that throws is now treated as passthrough, which is the
  rule `beforeBreadcrumb` already followed. A bug in host code no longer drops
  the error it was called for.

  The wrapped exports keep their tree shaking: each one is marked as a pure
  call, so a bundler still drops the methods an application does not import.

  Session logout and SDK destruction now finish their cleanup even when the
  best-effort final flush fails. Teardown steps are isolated from one another,
  and diagnostic logging is itself guarded, so one hostile browser API or host
  console wrapper cannot leave collection half-active or reopen the exception
  boundary.

  (patch [dba7e6e](https://github.com/appsignal/appsignal-browser/commit/dba7e6e7ac252b9c10bfba0b53fdd117d036d156))
- Report a failed `init` as inactive instead of half-started. The initialised
  flag went up before collection started, so a failure inside `startCollection`
  left `captureError`, `setTags` and `clearTags` running against modules that
  were never configured — every call raised a `TypeError`. The flag now goes up
  last, a failed `init` rolls back what it built, and the error is logged rather
  than thrown into the host page.

  (patch [dba7e6e](https://github.com/appsignal/appsignal-browser/commit/dba7e6e7ac252b9c10bfba0b53fdd117d036d156))
- Report errors whose breadcrumb data points back at itself. A host that passes a
  framework controller or a DOM node to `addBreadcrumb` stored a circular
  structure, and `JSON.stringify` in `sendError` then threw in whoever called
  `captureError` — so the error never arrived.

  Breadcrumb data is now pruned after `beforeBreadcrumb`, so a hook cannot put a
  host object back: back-references become `[Circular]`, depth and entry count
  are capped, the whole walk stops after 1000 values, and `toJSON` is honoured. Error context gets the same treatment
  after `beforeError`, which releases the host's object graph and protects the
  `onErrorReported` subscribers. Both hooks still receive the host's own object.
  Serialisation failures in the transport drop the payload and log, rather than
  throw.

  (patch [dba7e6e](https://github.com/appsignal/appsignal-browser/commit/dba7e6e7ac252b9c10bfba0b53fdd117d036d156))
- Keep `init` from throwing where the random number generator refuses. Firefox
  raises `OperationError` when `crypto.getRandomValues` fails, and `crypto` is
  absent in some embedded webviews. The UUID helpers run during init, so the
  throw escaped `init` and no telemetry was sent at all.

  Randomness now falls back to `Math.random`. These IDs correlate a visitor, a
  tab and a session; they carry no secret, so a weaker source costs collision
  odds, not security.

  (patch [dba7e6e](https://github.com/appsignal/appsignal-browser/commit/dba7e6e7ac252b9c10bfba0b53fdd117d036d156))
- Keep `init` from throwing when the browser blocks site data. Reading the
  `localStorage` global is itself a throwing operation — a `SecurityError` when
  the origin has cookies or site data blocked, a `ReferenceError` where the global
  is absent — and it happened outside the storage wrapper's guard, so it escaped
  `init` and no telemetry was sent at all.

  The area is now resolved inside the guard, and a write that the area refuses,
  such as a write that exceeds the quota, is kept in an in-memory store. The
  anonymous, tab and session IDs stay coherent for the page. A key whose write
  was refused reads from that store until a later write to the area succeeds, so
  the tab stops seeing other tabs' updates to it. Every other key still reads
  from the real area, and deletes always reach it. Visitors with blocked site
  data start a new session on every page load.

  (patch [dba7e6e](https://github.com/appsignal/appsignal-browser/commit/dba7e6e7ac252b9c10bfba0b53fdd117d036d156))

## 1.0.0-beta.4

_Published on 2026-09-01._

### Fixed

- Report one page URL when a path has a trailing slash. `/checkout` and
  `/checkout/` are now one page for the web vitals, the session context, the
  error URL and the error action. This also applies to a hash route. A breadcrumb
  and the session referrer keep the URL as it occurred.

  The aggregation key changes with this release. A dashboard row for `/checkout/`
  stops, and a new row for `/checkout` starts.

  (patch [958331b](https://github.com/appsignal/appsignal-browser/commit/958331bef8c482908d1f134b56556f857c8803b6))

## 1.0.0-beta.3

_Published on 2026-08-06._

### Fixed

- Report stack-less errors by name instead of `{}`. A rejection carrying a
  `DOMException` — an aborted fetch, a denied permission — keeps `name` and
  `message` on the prototype and has no stack, so the duck-typed check rejected it
  and `JSON.stringify` collapsed it to `"{}"`. Every such rejection then shared one
  dedupe key and reached the dashboard with no message at all.

  An error shape no longer has to carry a stack to be recognised, and a reason
  that `JSON.stringify` cannot see falls back to its own string form and then its
  class name.

  (patch [de04140](https://github.com/appsignal/appsignal-browser/commit/de041405680b01336b2243afe2361d5545fef608))

## 1.0.0-beta.2

_Published on 2026-08-04._

### Fixed

- Fix `active: false` not being a complete no-op: importing the SDK patched
  `history.pushState` before `init()` ran. The patch now happens in `init()`, so an
  inactive SDK leaves the page untouched, and importing the SDK where there is no
  DOM no longer throws.

  (patch [df80265](https://github.com/appsignal/appsignal-browser/commit/df80265ec83309286be6cae9902bfb37dfb879b2))

## 1.0.0-beta.1

_Published on 2026-08-04._

### Added

- Add the AppSignal browser SDK. Collects frontend errors with stack traces, a
  breadcrumb trail leading up to each error, and web vitals, and posts them to
  the AppSignal ingest endpoint. Ships as an ES module and a UMD bundle, with an
  optional React adapter for error boundaries and route tracking.

  (major [a509f61](https://github.com/appsignal/appsignal-browser/commit/a509f61f51e370ed482416a7d0b018fe067764ff))
