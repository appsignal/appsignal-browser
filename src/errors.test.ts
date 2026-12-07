import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  initErrors,
  destroyErrors,
  getLastErrorTimestamp,
  onErrorReported,
  reportError,
} from "./errors.js";
import * as transport from "./transport.js";
import * as breadcrumbs from "./breadcrumbs.js";
import * as session from "./session.js";
import { setRouteTemplate } from "./vitals.js";
import type { Breadcrumb, FrontendTransaction, IncomingError } from "./types.js";
import { setPathRedactions } from "./utils.js";

vi.mock("./transport.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./transport.js")>()),
  sendError: vi.fn(),
}));

vi.mock("./breadcrumbs.js", () => ({
  addBreadcrumb: vi.fn(),
  getErrorBreadcrumbs: vi.fn(() => []),
}));

vi.mock("./session.js", () => ({
  getSessionContext: vi.fn(() => ({
    session_id: "test-session",
    tab_id: "test-tab",
    anonymous_id: "test-anon",
    page_url: "http://localhost/",
    referrer: "",
    user_agent: "test",
    screen_width: 1920,
    screen_height: 1080,
    viewport_width: 1200,
    viewport_height: 800,
    language: "en",
    timezone: "UTC",
  })),
  getTags: vi.fn(() => ({})),
}));

const sendErrorMock = transport.sendError as ReturnType<typeof vi.fn>;
const addBreadcrumbMock = breadcrumbs.addBreadcrumb as ReturnType<typeof vi.fn>;
const getErrorBreadcrumbsMock = breadcrumbs.getErrorBreadcrumbs as ReturnType<typeof vi.fn>;
const getTagsMock = session.getTags as ReturnType<typeof vi.fn>;

function fireError(message: string, stack?: string): void {
  const event = new ErrorEvent("error", {
    message,
    filename: "test.js",
    lineno: 10,
    colno: 5,
    error: stack ? { stack } : undefined,
  });
  window.dispatchEvent(event);
}

function fireRejection(reason: unknown): void {
  const event = new Event("unhandledrejection") as PromiseRejectionEvent;
  Object.defineProperty(event, "reason", { value: reason, configurable: true });
  window.dispatchEvent(event);
}

const originalLocation = window.location;
function setLocation(href: string): void {
  Object.defineProperty(window, "location", { value: new URL(href), configurable: true });
}

describe("errors", () => {
  beforeEach(() => {
    // initErrors is idempotent — but explicitly tear down + clear mocks so
    // each test starts from zero and assertions can use direct counts.
    destroyErrors();
    sendErrorMock.mockClear();
    addBreadcrumbMock.mockClear();
    getErrorBreadcrumbsMock.mockReturnValue([]);
    getTagsMock.mockReturnValue({});
    setRouteTemplate(null);
    Object.defineProperty(window, "location", { value: originalLocation, configurable: true });
  });

  it("sends error events via transport", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, [], "v1.0");
    fireError("Test error");

    expect(sendErrorMock).toHaveBeenCalledTimes(1);
    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.namespace).toBe("browser");
    expect(payload.error.message).toBe("Test error");
    expect(payload.revision).toBe("v1.0");
    // No tags set → empty map. SDK identity (session/tab/anonymous ids) is
    // never sent as tags; tags carry only what the host set via setTags.
    expect(payload.tags).toEqual({});
    expect(payload.environment.url).toBe(location.href);
    expect(payload.user_agent).toBe(navigator.userAgent);
  });

  it("ships the host's error tags (from getTags) on the payload", () => {
    // setTags' coercion/cap happens in the session layer; errors carry the
    // resulting map verbatim.
    getTagsMock.mockReturnValue({ plan: "pro", org_id: "acme" });
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    fireError("tagged error");

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.tags).toEqual({ plan: "pro", org_id: "acme" });
  });

  it("captures error name from the Error constructor", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    const err = new TypeError("Cannot read property 'name' of undefined");
    const event = new ErrorEvent("error", {
      message: err.message,
      filename: "app.js",
      lineno: 1,
      colno: 1,
      error: err,
    });
    window.dispatchEvent(event);

    expect(sendErrorMock).toHaveBeenCalledTimes(1);
    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.error.name).toBe("TypeError");
  });

  it("splits stack into backtrace lines, empty when no stack", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    fireError("no stack here");

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.error.backtrace).toEqual([]);

    sendErrorMock.mockClear();
    fireError("with stack", "Error: with stack\n    at a (a.js:1:1)\n    at b (b.js:2:2)");
    const withStack = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(withStack.error.backtrace).toEqual([
      "Error: with stack",
      "    at a (a.js:1:1)",
      "    at b (b.js:2:2)",
    ]);
  });

  it("uses location.pathname for action and seconds-since-epoch for timestamp", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    const before = Math.floor(Date.now() / 1000);
    fireError("shape check");
    const after = Math.floor(Date.now() / 1000);

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.action).toBe(location.pathname);
    expect(payload.timestamp).toBeGreaterThanOrEqual(before);
    expect(payload.timestamp).toBeLessThanOrEqual(after);
  });

  it("does not send when disabled", () => {
    initErrors({ enabled: false, sampleRate: 1.0 }, []);
    fireError("Test error");

    expect(sendErrorMock).not.toHaveBeenCalled();
  });

  it("repeated init does not stack listeners", () => {
    // Regression: a second initErrors used to leave the previous listener
    // attached, so a single dispatched error fired the pipeline twice.
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    fireError("only once");

    expect(sendErrorMock).toHaveBeenCalledTimes(1);
  });

  describe("beforeError", () => {
    it("can modify the payload by mutating the incoming event", () => {
      const hook = vi.fn((event: IncomingError) => {
        event.message = "redacted";
        return event;
      });
      initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, hook);
      fireError("sensitive data");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("redacted");
    });

    it("can drop the event by returning null", () => {
      const hook = vi.fn(() => null);
      initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, hook);
      fireError("drop me");

      expect(hook).toHaveBeenCalled();
      expect(sendErrorMock).not.toHaveBeenCalled();
    });

    it("dropping skips the error breadcrumb (early-pipeline)", () => {
      // The defining property of beforeError vs the old late-pipeline
      // beforeSend: a dropped error must not pollute the breadcrumb buffer
      // with its own error breadcrumb.
      initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, () => null);
      fireError("never seen");

      const errorCrumbs = addBreadcrumbMock.mock.calls.filter(
        (c: unknown[]) => (c[0] as { category: string }).category === "error",
      );
      expect(errorCrumbs).toHaveLength(0);
    });

    it("dropping skips the lastErrorTimestamp update (early-pipeline)", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, () => null);
      const before = getLastErrorTimestamp();
      fireError("never seen");
      expect(getLastErrorTimestamp()).toBe(before);
    });

    it("supports common one-liner drop patterns (former ignoreErrors)", () => {
      const hook = (e: IncomingError): IncomingError | null =>
        /ResizeObserver/.test(e.message) ? null : e;
      initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, hook);

      fireError("ResizeObserver loop limit exceeded");
      expect(sendErrorMock).not.toHaveBeenCalled();

      fireError("TypeError: Cannot read property 'foo'");
      expect(sendErrorMock).toHaveBeenCalledTimes(1);
    });

    it("drops the event and logs when beforeError returns a Promise", () => {
      // beforeError is sync only. A Promise return would otherwise pass the
      // truthy check and the SDK would proceed treating the Promise as the
      // incoming event — silent breakage. The guard turns that into a loud,
      // droppable failure.
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const hook = vi.fn((event: IncomingError) => Promise.resolve(event)) as unknown as
        (event: IncomingError) => IncomingError | null;
      initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, hook);

      fireError("async hook");

      expect(sendErrorMock).not.toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      expect(consoleErrorSpy.mock.calls[0][0]).toContain("beforeError returned a Promise");

      consoleErrorSpy.mockRestore();
    });
  });

  describe("deduplication", () => {
    it("suppresses repeated identical errors after 5 occurrences", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);

      for (let i = 0; i < 10; i++) {
        fireError("dedup test error");
      }

      // First 5 should be sent, 6-10 suppressed
      expect(sendErrorMock).toHaveBeenCalledTimes(5);
    });
  });

  describe("global rate limit", () => {
    it("caps total errors per window even when every message is distinct", () => {
      // Distinct messages bypass dedupe entirely (different keys), so without
      // a global cap a loop would fire one send per error. 120 distinct
      // errors in one window must be capped at the 100 limit.
      initErrors({ enabled: true, sampleRate: 1.0 }, []);

      for (let i = 0; i < 120; i++) {
        fireError(`distinct error ${i}`);
      }

      expect(sendErrorMock).toHaveBeenCalledTimes(100);
    });

    it("does not run the pipeline for rate-limited errors", () => {
      // The cap is checked before the error breadcrumb is added, so suppressed
      // errors cost no per-error work downstream.
      initErrors({ enabled: true, sampleRate: 1.0 }, []);

      for (let i = 0; i < 120; i++) {
        fireError(`distinct error ${i}`);
      }

      expect(addBreadcrumbMock).toHaveBeenCalledTimes(100);
    });
  });

  describe("sample rate", () => {
    it("drops errors when sampleRate is 0", () => {
      initErrors({ enabled: true, sampleRate: 0 }, []);
      fireError("should be dropped");

      expect(sendErrorMock).not.toHaveBeenCalled();
    });
  });

  it("updates lastErrorTimestamp", () => {
    const before = Date.now();
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    fireError("timestamp test");
    const after = Date.now();

    const ts = getLastErrorTimestamp();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });

  it("notifies onErrorReported subscribers after the error has shipped", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    const subscriber = vi.fn();
    onErrorReported(subscriber);

    fireError("subscriber test");

    expect(subscriber).toHaveBeenCalledTimes(1);
    // Subscribers still receive the internal BrowserError shape — it has
    // breadcrumbs and full session context that the wire FrontendTransaction
    // drops. The wire format is an implementation detail of transport.
    const event = subscriber.mock.calls[0][0];
    expect(event.message).toBe("subscriber test");
    // Session context is computed lazily, but a registered subscriber must
    // still receive it.
    expect(event.session?.session_id).toBe("test-session");
  });

  it("does not notify subscribers when beforeError drops the error", () => {
    initErrors(
      { enabled: true, sampleRate: 1.0 },
      [],
      undefined,
      () => null,
    );
    const subscriber = vi.fn();
    onErrorReported(subscriber);

    fireError("dropped by beforeError");

    expect(sendErrorMock).not.toHaveBeenCalled();
    expect(subscriber).not.toHaveBeenCalled();
  });

  it("adds error breadcrumb", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    fireError("breadcrumb test error");

    const errorBreadcrumb = addBreadcrumbMock.mock.calls.find(
      (call: unknown[]) => (call[0] as { category: string }).category === "error",
    );
    expect(errorBreadcrumb).toBeTruthy();
    expect(errorBreadcrumb![0].message).toContain("breadcrumb test error");
  });

  describe("breadcrumb mapping into the FrontendTransaction wire shape", () => {
    function captureSentBreadcrumbs(): FrontendTransaction["breadcrumbs"] {
      return (sendErrorMock.mock.calls[0][0] as FrontendTransaction).breadcrumbs;
    }

    it("ships an empty breadcrumbs array when the buffer is empty", () => {
      getErrorBreadcrumbsMock.mockReturnValue([]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("empty buffer");

      const sent = captureSentBreadcrumbs();
      expect(sent).toEqual([]);
    });

    it("derives a network breadcrumb's action from data.url", () => {
      const crumb: Breadcrumb = {
        timestamp: 1747756799_000,
        category: "network",
        message: "POST 500 https://api.example.com/cart/items",
        data: { method: "POST", url: "https://api.example.com/cart/items", status: 500, duration_ms: 230 },
      };
      getErrorBreadcrumbsMock.mockReturnValue([crumb]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("with network crumb");

      const sent = captureSentBreadcrumbs();
      expect(sent[0]).toEqual({
        timestamp: 1747756799,
        category: "network",
        action: "https://api.example.com/cart/items",
        message: "POST 500 https://api.example.com/cart/items",
        metadata: crumb.data,
      });
    });

    it("derives action per category (navigation, click, console, visibility, connectivity)", () => {
      const crumbs: Breadcrumb[] = [
        {
          timestamp: 1747756795_000, category: "navigation",
          message: "navigated to /products",
          data: { from: "/", to: "/products" },
        },
        {
          timestamp: 1747756798_000, category: "click",
          message: 'clicked "Add to cart"',
          data: { selector: "button#add-to-cart", text: "Add to cart" },
        },
        {
          timestamp: 1747756799_000, category: "console",
          message: "[warn] retrying",
          data: { level: "warn" },
        },
        {
          timestamp: 1747756800_000, category: "visibility",
          message: "hidden",
          data: { state: "hidden" },
        },
        {
          timestamp: 1747756801_000, category: "connectivity",
          message: "Browser went offline",
          data: { state: "offline" },
        },
      ];
      getErrorBreadcrumbsMock.mockReturnValue(crumbs);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("derive actions");

      const sent = captureSentBreadcrumbs();
      expect(sent.map((b) => b.action)).toEqual([
        "/products",       // navigation.data.to
        "button#add-to-cart",
        "warn",
        "hidden",
        "offline",
      ]);
    });

    it("defaults metadata to {} when the breadcrumb has no data", () => {
      const crumb: Breadcrumb = {
        timestamp: 1747756800_000, category: "error",
        message: "Test error",
      };
      getErrorBreadcrumbsMock.mockReturnValue([crumb]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("metadata default");

      const sent = captureSentBreadcrumbs();
      expect(sent[0].metadata).toEqual({});
      // Categories with no obvious primary identifier get "" — present but
      // empty, never undefined.
      expect(sent[0].action).toBe("");
    });

    it("converts breadcrumb timestamps from ms to unix seconds", () => {
      getErrorBreadcrumbsMock.mockReturnValue([
        { timestamp: 1747756799_500, category: "click", message: "x", data: { selector: "a" } },
      ]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("timestamp");

      expect(captureSentBreadcrumbs()[0].timestamp).toBe(1747756799);
    });
  });

  describe("environment.url scrubbing", () => {
    it("strips query params not on the allowlist", () => {
      setLocation("https://app.example.com/checkout?token=secret&utm_source=ad");
      initErrors({ enabled: true, sampleRate: 1.0 }, ["utm_*"]);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      // Allowlisted utm_* survives; the token is stripped — same gate every
      // other captured URL goes through.
      expect(payload.environment.url).toBe("https://app.example.com/checkout?utm_source=ad");
    });

    it("strips all query params when the allowlist is empty", () => {
      setLocation("https://app.example.com/p?token=secret");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.environment.url).toBe("https://app.example.com/p");
    });

    it("reports one URL whether or not the path ends in a slash", () => {
      setLocation("https://app.example.com/checkout/");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.environment.url).toBe("https://app.example.com/checkout");
    });

    it("redacts the path, and groups by the pattern when no template is set", () => {
      setLocation("https://app.example.com/invite/s3cr3t?token=secret");
      setPathRedactions(["/invite/:token"]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");
      setPathRedactions([]);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.environment.url).toBe("https://app.example.com/invite/:token");
      expect(payload.action).toBe("/invite/:token");
    });

    it("scrubs the page URL in the frames of an inline script, and keeps other frames", () => {
      setLocation("https://app.example.com/invite/s3cr3t?token=secret");
      setPathRedactions(["/invite/:token"]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError(
        "boom",
        [
          "Error: boom",
          "    at onclick (https://app.example.com/invite/s3cr3t?token=secret:12:5)",
          "    at run (https://app.example.com/assets/app.js?v=3:1:200)",
        ].join("\n"),
      );
      setPathRedactions([]);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.backtrace).toEqual([
        "Error: boom",
        "    at onclick (https://app.example.com/invite/:token:12:5)",
        "    at run (https://app.example.com/assets/app.js?v=3:1:200)",
      ]);
    });

    it("scrubs the page URL from before a pushState in a stack frame", () => {
      setLocation("https://app.example.com/invite/s3cr3t");
      setPathRedactions(["/invite/:token"]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      setLocation("https://app.example.com/welcome");
      fireError("boom", "Error: boom\n    at https://app.example.com/invite/s3cr3t:3:9");
      setPathRedactions([]);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.backtrace).toEqual(["Error: boom", "    at https://app.example.com/invite/:token:3:9"]);
    });

    it("scrubs a current URL that the URL at init starts", () => {
      setLocation("https://app.example.com/invite/s3cr3t");
      setPathRedactions(["/invite/:token"]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      setLocation("https://app.example.com/invite/s3cr3t?email=bob@x.com");
      fireError("boom", "Error: boom\n    at onclick (https://app.example.com/invite/s3cr3t?email=bob@x.com:3:9)");
      setPathRedactions([]);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.backtrace[1]).toBe("    at onclick (https://app.example.com/invite/:token:3:9)");
    });

    it("keeps a script URL that the page URL starts", () => {
      setLocation("https://app.example.com/p/abc");
      setPathRedactions(["/p/:id"]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom", "Error: boom\n    at run (https://app.example.com/p/abc.js:1:2)");
      setPathRedactions([]);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.backtrace[1]).toBe("    at run (https://app.example.com/p/abc.js:1:2)");
    });

    it("scrubs a frame that keeps the fragment of the page URL", () => {
      setLocation("https://app.example.com/callback#access_token=s3cr3t");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom", "Error: boom\n    @https://app.example.com/callback#access_token=s3cr3t:4:1");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.backtrace[1]).toBe("    @https://app.example.com/callback:4:1");
    });

    it("writes a scrubbed URL with a dollar sign as it is", () => {
      setLocation("https://app.example.com/pay$&/s3cr3t");
      setPathRedactions(["/*/:token"]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom", "Error: boom\n    at https://app.example.com/pay$&/s3cr3t:2:7");
      setPathRedactions([]);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.backtrace[1]).toBe("    at https://app.example.com/pay$&/:token:2:7");
    });

    it("groups by the route template over the pattern", () => {
      setLocation("https://app.example.com/invite/s3cr3t");
      setPathRedactions(["/invite/:token"]);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      setRouteTemplate("/invite/:code");
      fireError("boom");
      setPathRedactions([]);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.action).toBe("/invite/:code");
    });
  });

  describe("environment.offline", () => {
    let restoreOnLine = (): void => {};
    const setOnLine = (isOnline: boolean): void => {
      const spy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(isOnline);
      restoreOnLine = () => spy.mockRestore();
    };

    afterEach(() => {
      restoreOnLine();
    });

    it("says that the browser was offline when the error occurred", () => {
      setOnLine(false);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.environment.offline).toBe("true");
    });

    it("sends no offline value when the browser was online", () => {
      setOnLine(true);
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.environment).toEqual({ url: location.href });
    });
  });

  describe("error action grouping", () => {
    it("groups by the route template when set", () => {
      setLocation("https://app.example.com/users/12345");
      setRouteTemplate("/users/:id");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.action).toBe("/users/:id");
    });

    it("falls back to the raw pathname when no template is set", () => {
      setLocation("https://app.example.com/users/12345");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.action).toBe("/users/12345");
    });

    it("gives one group whether or not the pathname ends in a slash", () => {
      setLocation("https://app.example.com/checkout/");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.action).toBe("/checkout");
    });

    it("keeps the root pathname as a slash", () => {
      setLocation("https://app.example.com/");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.action).toBe("/");
    });

    it("removes the trailing slash from a route template too", () => {
      setLocation("https://app.example.com/users/12345/");
      setRouteTemplate("/users/:id/");
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("boom");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.action).toBe("/users/:id");
    });
  });

  describe("opaque cross-origin script errors", () => {
    it("drops 'Script error.' with no stack", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("Script error.");

      expect(sendErrorMock).not.toHaveBeenCalled();
    });

    it("keeps a 'Script error.' that carries a real stack", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireError("Script error.", "Error: Script error.\n  at app.js:1:1");

      expect(sendErrorMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("non-Error promise rejections", () => {
    it("JSON-stringifies an object reason so detail survives", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireRejection({ code: 500, detail: "upstream down" });

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe('{"code":500,"detail":"upstream down"}');
    });

    it("uses String() for a primitive reason", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireRejection("plain string reason");

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("plain string reason");
    });

    it("falls back to String() for a non-serialisable object (circular ref)", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      fireRejection(circular);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("[object Object]");
    });

    it("keeps {} for a genuinely empty plain object", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      fireRejection({});

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("{}");
    });

    it("still reports a null-prototype reason, which String() throws on", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      const bare = Object.create(null);
      expect(JSON.stringify(bare)).toBe("{}");
      expect(() => String(bare)).toThrow();

      fireRejection(bare);

      expect(sendErrorMock).toHaveBeenCalledTimes(1);
      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("{}");
    });
  });

  describe("stack-less host error rejections", () => {
    // A DOMException — an aborted fetch, a denied permission — has `name` and
    // `message` as prototype getters and no stack. JSON.stringify sees nothing
    // enumerable, so before the duck-typed path accepted it these all reported
    // as class "Error" with the message "{}", sharing one dedupe key.
    const domException = (name: string, message: string): object =>
      Object.create(
        Object.create(null, {
          name: { get: () => name },
          message: { get: () => message },
        }),
      ) as object;

    it("keeps name and message when the value carries no stack", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      const reason = domException("AbortError", "The operation was aborted.");
      expect(JSON.stringify(reason)).toBe("{}");

      fireRejection(reason);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.name).toBe("AbortError");
      expect(payload.error.message).toBe("The operation was aborted.");
    });

    it("dedupes stack-less host errors by message", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);

      for (let i = 0; i < 8; i++) {
        fireRejection(domException("AbortError", `aborted ${i}`));
      }

      expect(sendErrorMock).toHaveBeenCalledTimes(8);
    });

    it("names the class for an instance whose fields are all private", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      class UploadFailure {
        #reason = "quota";
        get reason() {
          return this.#reason;
        }
      }
      const reason = new UploadFailure();
      expect(JSON.stringify(reason)).toBe("{}");

      fireRejection(reason);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("UploadFailure");
    });

    it("prefers a custom toString over the class name", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      class Timeout {
        toString() {
          return "Timeout after 30s";
        }
      }
      fireRejection(new Timeout());

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("Timeout after 30s");
    });
  });

  describe("cross-realm error rejections", () => {
    // An error thrown inside a same-origin iframe or a worker carries that
    // realm's Error constructor, so `instanceof Error` is false for it. The
    // fields must be non-enumerable, as they are on a real Error — that is what
    // makes JSON.stringify yield "{}" and is the whole point of the defect.
    const foreignError = (name: string, message: string): object =>
      Object.create(null, {
        name: { value: name },
        message: { value: message },
        stack: {
          value: `${name}: ${message}\n    at frame (https://example.com/iframe.js:4:9)`,
        },
      }) as object;

    it("keeps message, class and stack instead of collapsing to {}", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);
      const reason = foreignError("TypeError", "iframe boom");
      expect(reason instanceof Error).toBe(false);
      expect(JSON.stringify(reason)).toBe("{}");

      fireRejection(reason);

      const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
      expect(payload.error.message).toBe("iframe boom");
      expect(payload.error.name).toBe("TypeError");
      expect(payload.error.backtrace.length).toBeGreaterThan(0);
    });

    it("dedupes distinct cross-realm errors separately", () => {
      initErrors({ enabled: true, sampleRate: 1.0 }, []);

      // All eight share the message "{}" and carry no stack under the old
      // `instanceof Error` gate, so they collapse to one dedupe key and
      // everything past DEDUPE_MAX_COUNT (5) is dropped.
      for (let i = 0; i < 8; i++) {
        fireRejection(foreignError("TypeError", `boom ${i}`));
      }

      expect(sendErrorMock).toHaveBeenCalledTimes(8);
    });
  });

  it("sends the context of a manual report as params", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);

    reportError(new Error("checkout failed"), { step: "payment", attempt: 2 });

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.params).toEqual({ step: "payment", attempt: 2 });
  });

  it("sends no params for a manual report without a context", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);

    reportError(new Error("checkout failed without a context"));

    expect(sendErrorMock.mock.calls[0][0]).not.toHaveProperty("params");
  });

  it("sends no params for an empty context", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);

    reportError(new Error("checkout failed with an empty context"), {});

    expect(sendErrorMock.mock.calls[0][0]).not.toHaveProperty("params");
  });

  it("reads the context once for the wire and the subscribers", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    const subscriber = vi.fn();
    onErrorReported(subscriber);
    let reads = 0;
    const context = {
      get step() {
        reads++;
        return "payment";
      },
    };

    reportError(new Error("checkout failed with a getter"), context);

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.params).toEqual({ step: "payment" });
    expect(subscriber.mock.calls[0][0].context).toEqual({ step: "payment" });
    expect(reads).toBe(1);
  });

  it("sends the error with a marker in place of a context over 32 KB", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);

    // `{"r":"…"}` is 8 bytes plus the string, so this is one byte over 32 KB.
    reportError(new Error("checkout failed with a large context"), { r: "x".repeat(32_761) });

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.error.message).toBe("checkout failed with a large context");
    expect(payload.params).toEqual({ value: "[Truncated: over 32 KB]" });
  });

  it("keeps a context of exactly 32 KB", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);

    reportError(new Error("checkout failed with a medium context"), { r: "x".repeat(32_760) });

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.params).toEqual({ r: "x".repeat(32_760) });
  });

  it("measures the context in bytes, not in characters", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);

    // 12 000 euro signs are 36 KB in UTF-8.
    reportError(new Error("checkout failed with euro signs"), { response: "€".repeat(12_000) });

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.params).toEqual({ value: "[Truncated: over 32 KB]" });
  });

  it("sends the context that beforeError returns", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, (event) => ({
      ...event,
      context: { step: event.context?.step },
    }));

    reportError(new Error("checkout failed with a card"), { step: "payment", cardNumber: "4111" });

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.params).toEqual({ step: "payment" });
  });

  it("prunes a context that points back at itself before it sends the params", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    const controller: Record<string, unknown> = { identifier: "dropdown" };
    controller.self = controller;

    reportError(new Error("controller failed to send"), controller);

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.params).toEqual({ identifier: "dropdown", self: "[Circular]" });
  });

  it("prunes a context that points back at itself before subscribers see it", () => {
    initErrors({ enabled: true, sampleRate: 1.0 }, []);
    const subscriber = vi.fn();
    onErrorReported(subscriber);

    // Stimulus hands its own controller to captureError; a controller reaches
    // itself through its application. Keeping the reference would also pin the
    // host's object graph in the SDK until the error is sent.
    const controller: Record<string, unknown> = { identifier: "dropdown" };
    controller.self = controller;

    expect(() => reportError(new Error("controller failed"), controller)).not.toThrow();

    const event = subscriber.mock.calls[0][0];
    expect(event.context).toEqual({ identifier: "dropdown", self: "[Circular]" });
  });

  it("gives beforeError the host's own context object", () => {
    // The hook inspects class instances (`context.request instanceof Request`),
    // so it must see the original, not the pruned copy.
    const seen: unknown[] = [];
    initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, (event) => {
      seen.push(event.context);
      return event;
    });

    const controller: Record<string, unknown> = { identifier: "dropdown" };
    controller.self = controller;

    reportError(new Error("controller failed"), controller);

    expect(seen[0]).toBe(controller);
  });

  it("sends the error without its context when beforeError throws", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, () => {
      throw new Error("hook is broken");
    });

    reportError(new Error("checkout failed in a broken hook"), { cardNumber: "4111" });

    const payload = sendErrorMock.mock.calls[0][0] as FrontendTransaction;
    expect(payload.error.message).toBe("checkout failed in a broken hook");
    expect(payload).not.toHaveProperty("params");
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0][0]).toContain("beforeError threw");
    consoleError.mockRestore();
  });

  it("logs the failure of the hook once", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, () => {
      throw new Error("hook is broken");
    });

    reportError(new Error("first failure in a broken hook"));
    reportError(new Error("second failure in a broken hook"));
    reportError(new Error("third failure in a broken hook"));

    expect(sendErrorMock).toHaveBeenCalledTimes(3);
    expect(consoleError).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  it("reports the error when beforeError throws", () => {
    // A bug in host code must not swallow the error, and must not surface in
    // whoever called captureError.
    initErrors({ enabled: true, sampleRate: 1.0 }, [], undefined, () => {
      throw new Error("hook is broken");
    });

    expect(() => reportError(new Error("real failure"))).not.toThrow();

    expect(sendErrorMock).toHaveBeenCalledTimes(1);
    expect(sendErrorMock.mock.calls[0][0].error.message).toBe("real failure");
  });
});
