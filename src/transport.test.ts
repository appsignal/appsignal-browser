import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { initTransport, sendError, sendEvents, sendBeaconEvents, sendReplayChunk, destroyTransport } from "./transport.js";
import { destroyLifecycle } from "./lifecycle.js";
import type { EventPayload, FrontendTransaction, ReplayChunk, SessionContext } from "./types.js";
import { SDK_VERSION } from "./version.js";

const mockSession: SessionContext = {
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
};

function errorPayload(message = "Test error"): FrontendTransaction {
  return {
    timestamp: Math.floor(Date.now() / 1000),
    namespace: "browser",
    action: "/test",
    error: { name: "Error", message, backtrace: [] },
    breadcrumbs: [],
    tags: {
      session_id: mockSession.session_id,
      tab_id: mockSession.tab_id,
      anonymous_id: mockSession.anonymous_id,
    },
    environment: { url: "http://localhost/test" },
    user_agent: "test",
  };
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", {
    value: state,
    configurable: true,
  });
}

describe("transport", () => {
  beforeEach(() => {
    initTransport("http://localhost", "test-key");
    setVisibility("visible");
    vi.restoreAllMocks();
  });

  afterEach(() => {
    // Clear retry queue and periodic drain timer to keep tests isolated.
    destroyTransport();
    vi.useRealTimers();
  });

  it("POSTs errors to /ingest/browser/errors with api_key and application/json", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    sendError(errorPayload());

    expect(fetchSpy).toHaveBeenCalledWith(
      `http://localhost/ingest/browser/errors?api_key=test-key&version=${SDK_VERSION}`,
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  it("sendError uses sendBeacon when document.visibilityState is hidden", () => {
    // Mid-unload the fetch can be cancelled; beacon survives.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const beaconSpy = vi.fn().mockReturnValue(true);
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = beaconSpy;

    setVisibility("hidden");
    sendError(errorPayload());

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).toHaveBeenCalledWith(
      `http://localhost/ingest/browser/errors?api_key=test-key&version=${SDK_VERSION}`,
      expect.any(Blob),
    );
  });

  it("sends the error beacon as text/plain, not application/json", () => {
    // A beacon is always credentialed, so a non-safelisted type makes it a CORS
    // request that a wildcard ACAO rejects. It fails silently, returning true.
    const beaconSpy = vi.fn().mockReturnValue(true);
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = beaconSpy;

    setVisibility("hidden");
    sendError(errorPayload());

    const blob = beaconSpy.mock.calls[0][1] as Blob;
    // Only the declared type changes; the body is still JSON and the endpoint
    // reads it raw, ignoring Content-Type.
    expect(blob.type).toBe("text/plain");
    expect(blob.size).toBeGreaterThan(0);
  });

  it("sends event payload via fetch", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    const payload: EventPayload = {
      type: "events",
      session: mockSession,
      breadcrumbs: [],
      vitals: [],
    };

    sendEvents(payload);

    expect(fetchSpy).toHaveBeenCalled();
  });

  const replayPayload = (eventsSizeBytes = 100): ReplayChunk => ({
    type: "replay",
    session_id: "sess",
    tab_id: "tab",
    chunk_index: 0,
    events: ["x".repeat(eventsSizeBytes)],
  });

  it("sendReplayChunk without useBeacon uses plain fetch", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const beaconSpy = vi.fn();
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = beaconSpy;

    sendReplayChunk(replayPayload());

    expect(beaconSpy).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith(
      `http://localhost/ingest/browser?api_key=test-key&version=${SDK_VERSION}`,
      expect.objectContaining({ method: "POST" }),
    );
    // Plain fetch path — no keepalive
    expect(fetchSpy.mock.calls[0][1]?.keepalive).not.toBe(true);
  });

  it("sendReplayChunk with useBeacon uses sendBeacon for small payloads", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const beaconSpy = vi.fn().mockReturnValue(true);
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = beaconSpy;

    sendReplayChunk(replayPayload(), true);

    expect(beaconSpy).toHaveBeenCalledWith(
      `http://localhost/ingest/browser?api_key=test-key&version=${SDK_VERSION}`,
      expect.any(Blob),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sendReplayChunk with useBeacon queues bodies larger than the beacon cap", () => {
    // fetch({keepalive:true}) has the same ~64 KB cap in Chromium, so there is
    // no rescue path on unload. The payload goes to the retry queue instead of
    // nowhere, which a hidden but live tab can still drain.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const beaconSpy = vi.fn();
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = beaconSpy;

    sendReplayChunk(replayPayload(80 * 1024), true); // 80 KB > 64 KB cap

    expect(beaconSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // The drain sends it when the tab comes back.
    window.dispatchEvent(new Event("online"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("repairs half of an emoji in each string of an error", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const payload = errorPayload("the message 👍".slice(0, -1));
    payload.breadcrumbs = [
      { timestamp: 1, category: "click", action: "button", message: "a label 👍".slice(0, -1), metadata: {} },
    ];

    sendError(payload);

    const body = fetchSpy.mock.calls[0][1]?.body as string;
    // JSON.stringify writes an escape for half of a pair only.
    expect(body).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
    expect(JSON.parse(body).error.message).toBe("the message \uFFFD");
    expect(JSON.parse(body).breadcrumbs[0].message).toBe("a label \uFFFD");
  });

  it("repairs half of an emoji in a key", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const payload = errorPayload();
    payload.tags = { ["plan 👍".slice(0, -1)]: "pro" };

    sendError(payload);

    const body = fetchSpy.mock.calls[0][1]?.body as string;
    expect(body).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
    expect(JSON.parse(body).tags).toEqual({ "plan \uFFFD": "pro" });
  });

  it("keeps text that only looks like an escape, and a full emoji", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const message = "the text \\ud83d and a path C:\\\\ud83d and 👍";

    sendError(errorPayload(message));

    const body = fetchSpy.mock.calls[0][1]?.body as string;
    expect(JSON.parse(body).error.message).toBe(message);
  });

  it("repairs half of an emoji in a replay chunk", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    sendReplayChunk({
      type: "replay",
      session_id: "s",
      tab_id: "t",
      chunk_index: 0,
      events: [{ text: "page text 👍".slice(0, -1) }],
    });

    const body = fetchSpy.mock.calls[0][1]?.body as string;
    expect(body).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
  });

  it("sends no Referer, which would hold the page URL", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    sendEvents({ type: "events", session: mockSession, breadcrumbs: [], vitals: [] });

    expect(fetchSpy.mock.calls[0][1]?.referrerPolicy).toBe("no-referrer");
  });

  it("repairs half of an emoji in an events payload", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    sendEvents({
      type: "events",
      session: mockSession,
      breadcrumbs: [{ timestamp: 1, category: "click", message: "a label 👍".slice(0, -1) }],
      vitals: [],
    });

    const body = fetchSpy.mock.calls[0][1]?.body as string;
    expect(body).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
  });

  it("keeps the queue when the browser goes offline", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = vi.fn();
    sendReplayChunk(replayPayload(80 * 1024), true);

    window.dispatchEvent(new Event("offline"));
    expect(fetchSpy).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("online"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("subscribes again when it starts after a lifecycle destroy", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = vi.fn();
    destroyLifecycle();
    initTransport("http://localhost", "test-key");
    sendReplayChunk(replayPayload(80 * 1024), true);

    window.dispatchEvent(new Event("online"));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("queues the payload when sendBeacon refuses it", () => {
    // sendBeacon returns false when the user agent will not queue the body, for
    // example when the per-origin budget is spent. Without a check the payload
    // goes nowhere and nothing reports it.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const beaconSpy = vi.fn().mockReturnValue(false);
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = beaconSpy;

    setVisibility("hidden");
    sendError(errorPayload());

    expect(beaconSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("online"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("measures the payload limit in bytes, not UTF-16 units", () => {
    // A 3-byte character counts as one UTF-16 unit, so a check on the length
    // passes a body of three times the limit. The server then answers 413, and
    // doFetch drops a 4xx without a retry.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    // 4M characters of a 3-byte character is 12 MB, over the limit of 10 MB.
    const payload = {
      type: "replay" as const,
      session_id: "sess",
      tab_id: "tab",
      chunk_index: 0,
      events: ["\u3042".repeat(4 * 1024 * 1024)],
    };
    sendReplayChunk(payload);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("send() transmits large replay payloads up to the 10 MB limit", () => {
    // Previously capped at 512 KB; a FullSnapshot for a rich DOM routinely
    // exceeded that and was silently dropped, leaving replays without their
    // initial snapshot.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    sendReplayChunk(replayPayload(2 * 1024 * 1024)); // 2 MB

    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("send() still drops payloads above the 10 MB cap", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    sendReplayChunk(replayPayload(11 * 1024 * 1024)); // 11 MB > 10 MB cap

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("re-enqueues a chunk whose in-line retries are exhausted on 5xx", async () => {
    // Three successive 503s should exhaust MAX_RETRIES and hand the body to
    // the retry queue rather than silently dropping it. Transient server
    // outages (e.g. container restart) must not leave permanent gaps in the
    // replay chunk sequence.
    vi.useFakeTimers();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("", { status: 503 }));

    sendReplayChunk(replayPayload());

    // Let the initial attempt plus all three in-line retries fire. Backoff
    // delays are 1s, 2s, 4s (plus up to 20 % jitter). 20 s is plenty.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchSpy).toHaveBeenCalledTimes(4);

    // The body is now in the retry queue. The 30 s periodic drain fires and
    // re-sends it. With the server now returning 200, no further retries.
    fetchSpy.mockResolvedValue(new Response());
    await vi.advanceTimersByTimeAsync(31_000);
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it("keeps the chunk queued if the server is still 5xx when the drain fires", async () => {
    // The queue drain calls doFetch(body, 0), which starts a fresh retry
    // chain. If the server is still failing, that chain must itself
    // re-enqueue via the exhausted-retries path — otherwise a second drain
    // finds an empty queue and the chunk is silently lost.
    vi.useFakeTimers();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("", { status: 503 }));

    sendReplayChunk(replayPayload());

    // First cycle: 4 attempts, then queued.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchSpy).toHaveBeenCalledTimes(4);

    // Drain fires at 30 s, server still 503. drainQueue → doFetch →
    // 4 more attempts → re-enqueue → scheduleRetryDrain for another 30 s.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(fetchSpy).toHaveBeenCalledTimes(8);

    // Second drain: server finally 200. drainQueue → doFetch → success.
    fetchSpy.mockResolvedValue(new Response());
    await vi.advanceTimersByTimeAsync(61_000);
    expect(fetchSpy).toHaveBeenCalledTimes(9);
  });

  it("destroyTransport fails closed — no fetch fires after destroy", () => {
    // The endpoint/key reset and in-flight retry cancellation in
    // destroyTransport() is the fail-closed guarantee for the torn-down
    // SDK. A caller that somehow still holds a reference to sendEvents
    // (e.g. a leftover event handler) must not dispatch to the old target.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    sendError(errorPayload("pre-destroy"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    destroyTransport();
    fetchSpy.mockClear();

    sendError(errorPayload("post-destroy"));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("evicts oldest queued payloads when total bytes exceed the cap", async () => {
    // The retry queue used to be count-bounded (100 items). Replay chunks
    // can be ~10 MB each, so an offline tab could pin ~1 GB. Switch the
    // bound to bytes — when the cap is reached, drop the oldest entries
    // until the new payload fits.
    vi.useFakeTimers();
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());

    // Each payload's serialised body is ≈9 MB; the cap is 32 MB. Queueing
    // four of them pushes the total over the cap, so the oldest gets evicted
    // and only three drain when we go back online.
    const tagged = (id: string): ReplayChunk => ({
      type: "replay",
      session_id: "s",
      tab_id: "t",
      chunk_index: 0,
      events: [id, "x".repeat(9 * 1024 * 1024)],
    });

    sendReplayChunk(tagged("#1"));
    sendReplayChunk(tagged("#2"));
    sendReplayChunk(tagged("#3"));
    sendReplayChunk(tagged("#4"));

    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const sentBodies = fetchSpy.mock.calls.map((c) => c[1]?.body as string);
    expect(sentBodies.some((b) => b.includes('"#1"'))).toBe(false);
    expect(sentBodies.some((b) => b.includes('"#2"'))).toBe(true);
    expect(sentBodies.some((b) => b.includes('"#4"'))).toBe(true);
  });

  it("re-enqueues a chunk on network error after retries exhausted", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new TypeError("network"));
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });

    sendReplayChunk(replayPayload());

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchSpy).toHaveBeenCalledTimes(4);

    // Retry queue drains after 30 s with a now-recovered server.
    fetchSpy.mockResolvedValue(new Response());
    await vi.advanceTimersByTimeAsync(31_000);
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it("drops an unserializable payload instead of throwing at the caller", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = errorPayload() as unknown as Record<string, unknown>;
    payload.self = payload;

    expect(() => sendError(payload as unknown as FrontendTransaction)).not.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("drops an unserializable events payload rather than throwing at the flush", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const payload: EventPayload = { type: "events", session: mockSession, breadcrumbs: [], vitals: [] };
    (payload as unknown as Record<string, unknown>).self = payload;

    expect(() => sendEvents(payload)).not.toThrow();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("drops an unserializable beacon payload rather than throwing on page hide", () => {
    const beaconSpy = vi.fn(() => true);
    (navigator as unknown as { sendBeacon: unknown }).sendBeacon = beaconSpy;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const payload: EventPayload = { type: "events", session: mockSession, breadcrumbs: [], vitals: [] };
    (payload as unknown as Record<string, unknown>).self = payload;

    expect(() => sendBeaconEvents(payload)).not.toThrow();

    expect(beaconSpy).not.toHaveBeenCalled();
  });

  it("drops an unserializable replay chunk rather than throwing at the recorder", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    vi.spyOn(console, "error").mockImplementation(() => {});
    const payload: ReplayChunk = {
      type: "replay",
      session_id: "sess",
      tab_id: "tab",
      chunk_index: 0,
      events: ["x"],
    };
    (payload as unknown as Record<string, unknown>).self = payload;

    expect(() => sendReplayChunk(payload)).not.toThrow();

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
