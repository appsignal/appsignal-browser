/** Client-side configuration. Every group is optional; only `key` is
 * required. */
export interface BrowserConfig {
  key: string;
  endpoint?: string;
  /** Master switch. Defaults to active. Set `false` to make `init()` a complete
   * no-op — nothing is patched (fetch/XHR), no timers start, and no network
   * request ever fires. Every public method (`addBreadcrumb`, `captureError`,
   * …) already no-ops while the SDK is inactive, so app code can
   * call them unconditionally. Gate this on your build environment to keep
   * dev/test/CI from sending data, e.g. `active: import.meta.env.PROD` or
   * `active: process.env.NODE_ENV === "production"`. */
  active?: boolean;
  appVersion?: string;
  /** The name of this frontend as a service in traces. Defaults to "Browser".
   * Set it when one organization runs several frontends, so each one gets its
   * own node in the service map. Sent on every error. */
  serviceName?: string;
  user?: UserContext;
  /** Inspect or modify each error at the entry point, before the SDK adds an
   * error breadcrumb, records `lastErrorTimestamp`, or runs deduplication.
   * Return null to drop the error entirely — none of those side effects fire.
   * Mutate fields to filter or redact (message, stack, etc.). Receives an
   * `IncomingError`, *not* the full payload: breadcrumbs and session are
   * attached later. Use `beforeBreadcrumb` to filter or redact those. Sync
   * only — Promise returns are detected, logged, and the error dropped. When
   * the hook throws, the SDK sends the error without its `context`. */
  beforeError?: (event: IncomingError) => IncomingError | null;
  /** Inspect or modify each breadcrumb at the moment it's pushed into the
   * ring buffer, before any flush. Fires for every breadcrumb the SDK
   * collects (network, click, navigation, console, long_task, visibility, connectivity, error, manual). Return
   * null to drop it — the breadcrumb never enters the buffer and ships in
   * neither error payloads nor periodic events payloads. Mutate to redact
   * (PII in messages, sensitive data fields). Runs on the page's hot path;
   * keep it cheap. When the hook throws, the SDK keeps the time and the
   * category of that breadcrumb, and removes its message and its data. */
  beforeBreadcrumb?: (breadcrumb: Breadcrumb) => Breadcrumb | null;
  /** URL patterns to propagate trace context to. Matching fetch/XHR requests
   * get a `traceparent` and a `tracestate` header, and also report HTTP 5xx
   * responses and timeouts as browser root spans. A cross-origin backend must
   * allow both headers in `Access-Control-Allow-Headers`.
   * Glob syntax against host + pathname, including a non-default port.
   * The host is checked separately to keep path segments out of host matches. */
  tracePropagationTargets?: string[];

  errors?: ErrorsConfig;
  breadcrumbs?: BreadcrumbsConfig;
  session?: SessionConfig;
  /** Cross-cutting privacy controls. Each option lists the subsystems that
   * consume it; if no subsystem applies (e.g. error messages, console args)
   * the option has no effect there. */
  privacy?: PrivacyConfig;
}

export interface ErrorsConfig {
  enabled?: boolean;
  sampleRate?: number;
}

export interface BreadcrumbsConfig {
  network?: boolean;
  console?: boolean;
  clicks?: boolean;
  longTasks?: boolean;
  scrollDepth?: boolean;
}

export interface SessionConfig {
  /** Whether the session/journey stream is *sent* — the periodic `events`
   * payload's breadcrumbs (and, later, session replay). Web vitals always
   * ship and errors (with their own breadcrumb trail via
   * `/ingest/browser/errors`) are unaffected; a `session_id` is still
   * generated for those. Defaults to
   * false: the processor currently ignores session + breadcrumbs on
   * `/ingest/browser` (v1 reads vitals only), so shipping them is wasted
   * bandwidth until the Sessions/Replay tier exists server-side. */
  enabled?: boolean;
  inactivityTimeoutMs?: number;
}

export interface PrivacyConfig {
  /** Query-string keys to keep in captured URLs. Empty list strips all
   * params. Glob-matched (e.g. `"utm_*"` keeps every UTM key).
   *
   * Fragments are scrubbed by the same allowlist *only when they look like
   * a query string* (`#k=v&k=v`); hash routes (`#/route`) and opaque
   * anchors (`#section-1`) are preserved. A `#route?k=v` fragment keeps its
   * route, and the allowlist applies to its query.
   *
   * Applied to:
   *  - network breadcrumb URLs and automatic request-error URLs
   *  - SPA navigation breadcrumbs (`data.from`, `data.to`)
   *  - the scroll depth breadcrumb URL
   *  - the script URL of a long task breadcrumb
   *  - `session_context.page_url` and `session_context.referrer`
   *  - `web_vitals.page_url`
   *  - the error payload's `environment.url`
   *  - the page URL in the stack trace of an error */
  queryParamsAllowlist?: string[];
  /** Route patterns whose path segments are redacted in captured URLs, such
   * as `/invite/:token` or `/surveys/:id/:token/**`. A path matches when it
   * has the same number of segments and each literal segment is equal. A
   * `:name` segment matches any one segment and is sent as `:name`. A `*`
   * segment matches any one segment and keeps it. A final `**` matches the
   * rest of the path, also when it is empty, and keeps it. Start a pattern
   * with a host (`api.example.com/v1/:token`) to match that host only, on
   * each port unless the pattern names one. A host cannot be a glob, and it
   * needs a dot unless it is `localhost` or an IPv6 address. The
   * first pattern that matches applies. An invalid pattern is logged and
   * skipped.
   *
   * Applied to each URL that `queryParamsAllowlist` lists, and to the path of
   * a hash route. When the host has set no route template, the pattern that
   * matches the page path is also the route: the error `action`,
   * `web_vitals.page_url` and the `tracestate` header use it. A hash route
   * does not give a route. */
  redactPaths?: string[];
  /** Glob URL patterns whose requests are never recorded. Matched against
   * host + pathname. Applied to network breadcrumbs and automatic request
   * errors; when replay returns it will gate replay's network capture too. */
  networkBlocklist?: string[];
  /** DOM-derived captures only. Selectors are CSS selectors evaluated
   * against live DOM nodes; they have no effect on data that isn't sourced
   * from an element (error messages, console args, network bodies). */
  dom?: PrivacyDomConfig;
}

export interface PrivacyDomConfig {
  /** CSS selectors whose **text content** is masked. The element itself,
   * its structure, and its non-text attributes are still recorded — only
   * the visible text is replaced. Applied to click breadcrumb text content
   * (→ `"[masked]"`) when the click target matches or descends from a
   * listed selector. */
  maskText?: string[];
  /** CSS selectors whose **elements are entirely excluded** from capture.
   * Click breadcrumbs — and any rage/dead/error click derived from them —
   * are suppressed when the click target matches or descends from a listed
   * selector. */
  blockElement?: string[];
}

export const DEFAULT_SERVICE_NAME = "Browser";

/** Fully-resolved config (every field present) — the shape modules see
 * after defaults are merged with the user's input. Distinct from
 * BrowserConfig because that has Partial groups for ergonomic init() calls. */
export interface ResolvedConfig {
  serviceName: string;
  errors: Required<ErrorsConfig>;
  breadcrumbs: Required<BreadcrumbsConfig>;
  session: Required<SessionConfig>;
  privacy: {
    queryParamsAllowlist: string[];
    redactPaths: string[];
    networkBlocklist: string[];
    dom: Required<PrivacyDomConfig>;
  };
}

export const DEFAULT_CONFIG: ResolvedConfig = {
  serviceName: DEFAULT_SERVICE_NAME,
  errors: { enabled: true, sampleRate: 1.0 },
  breadcrumbs: {
    network: true,
    console: true,
    clicks: true,
    longTasks: true,
    scrollDepth: true,
  },
  session: { enabled: false, inactivityTimeoutMs: 1_800_000 },
  privacy: {
    queryParamsAllowlist: [],
    redactPaths: [],
    networkBlocklist: [],
    dom: { maskText: [], blockElement: [] },
  },
};

/** Merge user input over the static defaults. Group-level only — leaf
 * arrays replace rather than concat, which is what users want for an
 * allowlist/blocklist. */
export function resolveConfig(input: BrowserConfig): ResolvedConfig {
  const d = DEFAULT_CONFIG;
  return {
    serviceName: input.serviceName?.trim() || d.serviceName,
    errors: { ...d.errors, ...input.errors },
    breadcrumbs: { ...d.breadcrumbs, ...input.breadcrumbs },
    session: { ...d.session, ...input.session },
    privacy: {
      queryParamsAllowlist:
        input.privacy?.queryParamsAllowlist ?? d.privacy.queryParamsAllowlist,
      redactPaths: input.privacy?.redactPaths ?? d.privacy.redactPaths,
      networkBlocklist:
        input.privacy?.networkBlocklist ?? d.privacy.networkBlocklist,
      dom: { ...d.privacy.dom, ...input.privacy?.dom },
    },
  };
}

/** Identity of the current user, set via `setUser`. Rides the session/journey
 * stream as `SessionContext.user_id`/`user_email`/`user_name`. For arbitrary
 * error-filtering metadata (plan, org, …) use `setTags` instead. */
export interface UserContext {
  id?: string;
  email?: string;
  name?: string;
}

/** Arbitrary string key-value annotations attached to error payloads, set via
 * `setTags`. These are the error `tags` map — filter/search errors by them in
 * the UI. The SDK skips empty values, coerces values to strings, and caps the
 * number of tags; the server truncates each value to 256 bytes. */
export type ErrorTags = Record<string, string>;

export interface Breadcrumb {
  timestamp: number;
  category: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface SessionContext {
  session_id: string;
  /** Per-tab identifier. Stable for the lifetime of one tab (survives reloads,
   * unique to the tab). Lets the server reconstruct cross-tab journeys: one
   * session_id grouping many tab_ids that ran concurrently. */
  tab_id: string;
  anonymous_id: string;
  page_url: string;
  referrer: string;
  user_agent: string;
  screen_width: number;
  screen_height: number;
  viewport_width: number;
  viewport_height: number;
  language: string;
  timezone: string;
  connection_type?: string;
  device_memory?: number;
  user_id?: string;
  user_email?: string;
  user_name?: string;
}

/** The error as seen by `beforeError` — early-pipeline, before breadcrumbs
 * and session are attached. Mutating any field on the returned object
 * propagates into the eventual `BrowserError` payload. */
export interface IncomingError {
  message: string;
  /** Error constructor name (e.g. "TypeError"). Set when known. */
  error_class?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  stack?: string;
  context?: Record<string, unknown>;
}

export interface BrowserError {
  type: "error";
  timestamp: number;
  message: string;
  /** Error constructor name (e.g. "TypeError"). Sent when known. */
  error_class?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  stack?: string;
  breadcrumbs: Breadcrumb[];
  /** Full session context, attached only when an `onErrorReported` subscriber
   * is registered to consume it (the error wire payload doesn't carry it, so
   * it's not computed otherwise). Present whenever a subscriber receives the
   * event. */
  session?: SessionContext;
  app_version?: string;
  suppressed_count?: number;
  context?: Record<string, unknown>;
}

/** Identity of a failed request's browser root span. */
export interface ErrorTrace {
  /** The trace the request's `traceparent` put its backend spans in. */
  trace_id: string;
  /** The browser span named as parent by the backend's request span. */
  span_id: string;
  /** The request's start, in unix milliseconds, and how long it ran. The span
   * is built from these, so it covers the request. Milliseconds because a
   * request is usually shorter than a second, and a span built from seconds
   * collapses to a point and leaves the backend spans outside their parent. */
  start_time_ms: number;
  duration_ms: number;
}

/** Wire shape for errors POSTed to `/ingest/browser/errors`. Aligned with AppSignal's
 * Transaction schema. Kept separate from `BrowserError` because subscribers
 * (`onErrorReported`) still want the richer internal shape — only the
 * network format follows this. */
export interface FrontendTransaction extends Partial<ErrorTrace> {
  /** Unix seconds (not milliseconds). */
  timestamp: number;
  /** Names the frontend among the services of a trace. See
   * `BrowserConfig.serviceName`. */
  service_name: string;
  namespace: "browser";
  /** Route template if known, else `location.pathname`. */
  action: string;
  /** Maps to `BrowserConfig.appVersion`. */
  revision?: string;
  /** The error context after `beforeError`: a pruned copy, or a marker when
   * the copy is over the size limit. Absent when the context is empty. */
  params?: Record<string, unknown>;
  error: {
    name: string;
    message: string;
    /** Stack lines, one per array entry. Empty when no stack was captured. */
    backtrace: string[];
  };
  breadcrumbs: TransactionBreadcrumb[];
  /** Host-supplied error tags from `setTags` (see `ErrorTags`). The SDK injects
   * no identity of its own — user identity rides the session stream, and
   * session/tab/anonymous ids aren't tags (high-cardinality, not in the
   * server's metadata-distribution allowlist). Empty `{}` when none set. */
  tags: ErrorTags;
  environment: {
    url: string;
    /** Present only when `navigator.onLine` is `false` at the moment of the
     * error. The processor reads each environment value as a string. */
    offline?: "true";
  };
  user_agent: string;
}

/** Wire shape for a breadcrumb inside a FrontendTransaction.
 *
 * Differs from the internal `Breadcrumb` in three ways:
 * - timestamp in unix seconds (internal is ms)
 * - `action` is a category-specific identifier (selector for clicks, URL
 *   for navigation/network, etc.) — present even when empty
 * - `metadata` always present (defaults to `{}`) where internal `data` is
 *   optional */
export interface TransactionBreadcrumb {
  timestamp: number;
  category: string;
  action: string;
  message: string;
  metadata: Record<string, unknown>;
}

/** Web vital — both the in-memory shape the reporters collect (see `vitals.ts`)
 * and the wire shape sent inside an `events` payload to `/ingest/browser`.
 * Matches the processor's `VitalPayload` (browser/convert.rs) exactly: bare
 * metric `name` ("LCP", "CLS", ...), `value`, route, and epoch-ms `timestamp`.
 * Those four are the only fields the server deserializes; `rating` is derived
 * from `value` at query time and `element`/`interaction_type` have no store
 * yet, so none are sent here.
 *
 * `page_url` is the route the SDK attributes the metric to: the template the
 * host set via `setRouteTemplate` if any, otherwise the scrubbed raw URL. The
 * server runs `auto_template` either way — idempotent on templates, helpful on
 * raw URLs. */
export interface EventVital {
  name: string;
  value: number;
  page_url: string;
  timestamp: number;
}

export interface EventPayload {
  type: "events";
  session: SessionContext;
  breadcrumbs: Breadcrumb[];
  vitals: EventVital[];
  app_version?: string;
}

export interface ReplayChunk {
  type: "replay";
  session_id: string;
  /** Per-tab id. Together with session_id and chunk_index, uniquely keys a
   * chunk on the server. Without this, two tabs of the same session both
   * produce chunk_index=0,1,2,… and collide. */
  tab_id: string;
  chunk_index: number;
  events: unknown[];
  app_version?: string;
}

// ─── Session replay (v1: not wired) ──────────────────────────────────────
// The replay module still lives in src/replay.ts but isn't imported by
// index.ts and isn't bundled. These types travel with it so the module
// stays self-consistent and the tests keep running. When replay returns
// for v2+, these get folded back into BrowserConfig/ResolvedConfig.

export interface ReplayConfig {
  enabled: boolean;
  sample_rate: number;
  error_replay: boolean;
  /** rrweb's `maskAllInputs`: every form-field value renders as `***`. */
  mask_all_inputs: boolean;
  max_duration_ms: number;
}

export interface ReplayPrivacyDom {
  /** CSS selectors whose text is replaced with `*` in rrweb output. */
  mask_text: string[];
  /** CSS selectors whose elements are replaced with a placeholder. */
  block_element: string[];
}

export const DEFAULT_REPLAY_CONFIG: ReplayConfig = {
  enabled: true,
  sample_rate: 1.0,
  error_replay: true,
  mask_all_inputs: true,
  max_duration_ms: 14_400_000, // 4 hours
};
