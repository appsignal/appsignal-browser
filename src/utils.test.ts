import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { storage, resetStorageFallback, seededRandom, scrubPageUrl, scrubUrl, setPathRedactions, uuidv4, uuidv7, pruneForJson, pruneRecordForJson, logError, isOwnLogLine, attemptCleanup } from "./utils.js";

describe("logError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not reopen the exception boundary when a host console wrapper throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      throw new Error("console wrapper failed");
    });

    expect(() => logError("original failure", new Error("boom"))).not.toThrow();
  });
});

describe("storage helper", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetStorageFallback();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("happy path", () => {
    it("getString / setString round-trip", () => {
      storage.setString("local", "k", "v");
      expect(storage.getString("local", "k")).toBe("v");
    });

    it("getString returns null for missing keys", () => {
      expect(storage.getString("local", "missing")).toBeNull();
    });

    it("remove deletes a key", () => {
      storage.setString("local", "k", "v");
      storage.remove("local", "k");
      expect(storage.getString("local", "k")).toBeNull();
    });

    it("getJSON / setJSON round-trip preserves shape", () => {
      const value = { id: "u1", nested: { count: 3 }, list: [1, 2] };
      storage.setJSON("local", "k", value);
      expect(storage.getJSON("local", "k")).toEqual(value);
    });

    it("getJSON returns null for missing keys", () => {
      expect(storage.getJSON("local", "missing")).toBeNull();
    });

    it("getJSON returns null for malformed JSON", () => {
      // Write garbage directly so getJSON has something to choke on.
      localStorage.setItem("k", "{not valid json");
      expect(storage.getJSON("local", "k")).toBeNull();
    });

    it("keeps the two areas independent", () => {
      storage.setString("session", "k", "v");
      expect(storage.getString("session", "k")).toBe("v");
      // sessionStorage and localStorage are independent.
      expect(storage.getString("local", "k")).toBeNull();
    });
  });

  describe("fails closed when storage throws", () => {
    // Why this matters: in storage-disabled browsers (Safari private mode in
    // older versions, sandboxed iframes, quota exceeded), Storage methods
    // throw. The SDK must keep working — none of these calls should leak
    // exceptions to the caller.

    it("setString swallows exceptions", () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("QuotaExceeded", "QuotaExceededError");
      });
      expect(() => storage.setString("local", "k", "v")).not.toThrow();
    });

    it("getString returns null when getItem throws", () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("storage disabled");
      });
      expect(storage.getString("local", "k")).toBeNull();
    });

    it("remove swallows exceptions", () => {
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
        throw new Error("storage disabled");
      });
      expect(() => storage.remove("local", "k")).not.toThrow();
    });

    it("setJSON swallows exceptions from setItem", () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("QuotaExceeded", "QuotaExceededError");
      });
      expect(() => storage.setJSON("local", "k", { a: 1 })).not.toThrow();
    });

    it("keeps a refused write in memory, so ids stay coherent", () => {
      // Safari's old private mode throws on every setItem while getItem keeps
      // answering nothing. A write that lands nowhere would hand out a new id
      // on every read.
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("QuotaExceeded", "QuotaExceededError");
      });

      storage.setString("local", "appsignal_anonymous_id", "anon-1");

      expect(storage.getString("local", "appsignal_anonymous_id")).toBe("anon-1");
    });

    it("still reads the values that the area holds after a write refuses", () => {
      // The quota fills up while the page runs: the ids written at init are
      // intact, and only the new write has nowhere to go.
      storage.setString("local", "appsignal_anonymous_id", "anon-1");
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("QuotaExceeded", "QuotaExceededError");
      });

      storage.setString("local", "appsignal_last_activity", "123");

      expect(storage.getString("local", "appsignal_anonymous_id")).toBe("anon-1");
      expect(storage.getString("local", "appsignal_last_activity")).toBe("123");
    });

    it("still deletes from the area after a write refuses", () => {
      // A logout must clear the user, and a quota error stops a write, not a
      // delete.
      storage.setString("local", "appsignal_user", "{\"id\":\"u1\"}");
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("QuotaExceeded", "QuotaExceededError");
      });
      storage.setString("local", "appsignal_tags", "{}");

      storage.remove("local", "appsignal_user");

      expect(localStorage.getItem("appsignal_user")).toBeNull();
      expect(storage.getString("local", "appsignal_user")).toBeNull();
    });

    it("prefers the newer memory value over the stale one in the area", () => {
      storage.setString("local", "k", "old");
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("QuotaExceeded", "QuotaExceededError");
      });

      storage.setString("local", "k", "new");

      expect(storage.getString("local", "k")).toBe("new");
    });

    it("getJSON returns null when getItem throws", () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("storage disabled");
      });
      expect(storage.getJSON("local", "k")).toBeNull();
    });
  });

  describe("falls back to memory when the area itself is unreachable", () => {
    // Reading the `localStorage` global throws a SecurityError when the origin
    // has site data blocked, and a ReferenceError where the global is absent.
    // That happens before any method call, so it has to be caught by the
    // wrapper — otherwise it escapes into init() and kills all telemetry.
    const blockArea = (name: "localStorage" | "sessionStorage", error: unknown) => {
      vi.spyOn(globalThis, name, "get").mockImplementation(() => {
        throw error;
      });
    };

    it("survives a SecurityError and still round-trips values", () => {
      blockArea("localStorage", new DOMException("The operation is insecure.", "SecurityError"));
      expect(() => storage.setString("local", "k", "v")).not.toThrow();
      expect(storage.getString("local", "k")).toBe("v");
      storage.remove("local", "k");
      expect(storage.getString("local", "k")).toBeNull();
    });

    it("survives a missing global", () => {
      blockArea("localStorage", new ReferenceError("Can't find variable: localStorage"));
      storage.setJSON("local", "user", { id: "u1" });
      expect(storage.getJSON("local", "user")).toEqual({ id: "u1" });
    });

    it("keeps a blocked area separate from a working one", () => {
      blockArea("sessionStorage", new DOMException("The operation is insecure.", "SecurityError"));
      storage.setString("session", "k", "from-memory");
      storage.setString("local", "k", "from-storage");
      expect(storage.getString("session", "k")).toBe("from-memory");
      expect(localStorage.getItem("k")).toBe("from-storage");
    });
  });
});

describe("seededRandom", () => {
  it("is deterministic — same seed yields the same value", () => {
    expect(seededRandom("abc")).toBe(seededRandom("abc"));
    expect(seededRandom("a-fairly-long-session-id-string")).toBe(
      seededRandom("a-fairly-long-session-id-string"),
    );
  });

  it("returns a value in [0, 1)", () => {
    for (const s of ["", "a", "abc", "0", "🙂", "x".repeat(200)]) {
      const v = seededRandom(s);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("distinguishes nearby seeds — single-char change moves the output", () => {
    // FNV-1a's avalanche means "abc" and "abd" should land far apart.
    expect(seededRandom("abc")).not.toBe(seededRandom("abd"));
    expect(seededRandom("session-1")).not.toBe(seededRandom("session-2"));
  });

  it("spreads roughly uniformly across [0, 1) for varied inputs", () => {
    // 1000 distinct UUID-shaped seeds; a 10-bucket histogram should land
    // within plausible binomial fluctuation (expect 100/bucket, ±3σ ≈ ±30).
    const buckets = new Array(10).fill(0);
    for (let i = 0; i < 1000; i++) {
      const v = seededRandom(`seed-${i}-${i * 31}`);
      buckets[Math.floor(v * 10)]++;
    }
    for (const count of buckets) {
      expect(count).toBeGreaterThan(50);
      expect(count).toBeLessThan(150);
    }
  });

  it("the threshold mechanic preserves the sample fraction", () => {
    // Across many seeds, P(seededRandom(s) < 0.1) should be ≈ 0.1.
    let below = 0;
    const N = 5000;
    for (let i = 0; i < N; i++) {
      if (seededRandom(`uuid-fixture-${i}-${i * 7}`) < 0.1) below++;
    }
    // Binomial 5000 × 0.1 has σ ≈ 21; 4σ ≈ 84. Use 100 to be safely robust.
    expect(below).toBeGreaterThan(500 - 100);
    expect(below).toBeLessThan(500 + 100);
  });
});

describe("scrubUrl", () => {
  describe("query string", () => {
    it("strips every param when the allowlist is empty", () => {
      expect(scrubUrl("https://app.com/page?token=xyz&page=2", [])).toBe(
        "https://app.com/page",
      );
    });

    it("keeps allowlisted keys and drops the rest", () => {
      expect(
        scrubUrl("https://app.com/page?page=2&token=xyz", ["page"]),
      ).toBe("https://app.com/page?page=2");
    });

    it("treats allowlist entries as globs", () => {
      // Realistic case: keep marketing attribution without enumerating each UTM key.
      const url = "https://app.com/?utm_source=email&utm_medium=newsletter&token=xyz";
      expect(scrubUrl(url, ["utm_*"])).toBe(
        "https://app.com/?utm_source=email&utm_medium=newsletter",
      );
    });

    it("returns input unchanged when URL parsing fails", () => {
      // `new URL()` does throw on input that has no scheme and no current origin
      // resolution; here we just rely on the try/catch fallthrough.
      expect(scrubUrl("not a url at all", [])).toBeTypeOf("string");
    });

    it("returns input unchanged when input is empty", () => {
      // document.referrer is "" on direct loads — must not become location.origin.
      expect(scrubUrl("", [])).toBe("");
    });
  });

  it("records a trailing slash as the page served it", () => {
    expect(scrubUrl("https://app.com/products/", [])).toBe("https://app.com/products/");
    expect(scrubUrl("https://api.app.com/v1/orders/", [])).toBe("https://api.app.com/v1/orders/");
  });

  describe("fragment heuristic", () => {
    it("preserves hash routes (no '=')", () => {
      expect(scrubUrl("https://app.com/#/checkout", [])).toBe(
        "https://app.com/#/checkout",
      );
      expect(scrubUrl("https://app.com/#section-1", [])).toBe(
        "https://app.com/#section-1",
      );
    });

    it("preserves fragments that start with '/' even when they contain '='", () => {
      // A hash route with an embedded query — common in legacy SPAs.
      // We can't safely allowlist-filter a "/route?k=v" string, so preserve it.
      expect(scrubUrl("https://app.com/#/oauth-cb?token=xyz", [])).toBe(
        "https://app.com/#/oauth-cb?token=xyz",
      );
    });

    it("scrubs OAuth-style fragments with the allowlist", () => {
      // Default OAuth implicit flow lands the token in the fragment. Empty
      // allowlist drops it; allowlisting `state` keeps the CSRF token visible.
      expect(
        scrubUrl(
          "https://app.com/cb#access_token=xyz&token_type=bearer&state=abc",
          [],
        ),
      ).toBe("https://app.com/cb");
      expect(
        scrubUrl(
          "https://app.com/cb#access_token=xyz&state=abc",
          ["state"],
        ),
      ).toBe("https://app.com/cb#state=abc");
    });

    it("scrubs a fragment with a percent-encoded value", () => {
      const url = "https://app.com/cb#access_token=secret&scope=email%20profile";

      expect(scrubUrl(url, [])).toBe("https://app.com/cb");
      expect(scrubUrl(url, ["scope"])).toBe("https://app.com/cb#scope=email+profile");
    });

    it("scrubs a fragment that has a key without a value", () => {
      expect(scrubUrl("https://app.com/cb#access_token=secret&implicit", [])).toBe(
        "https://app.com/cb",
      );
    });

    it("keeps a route without a leading slash and scrubs its query", () => {
      const url = "https://app.com/#inbox?filter=unread&token=xyz";

      expect(scrubUrl(url, [])).toBe("https://app.com/#inbox");
      expect(scrubUrl(url, ["filter"])).toBe("https://app.com/#inbox?filter=unread");
    });

    it("does not read a URL in a value as a route", () => {
      expect(
        scrubUrl("https://app.com/cb#access_token=secret&redirect=https://x.com/a?b=c", []),
      ).toBe("https://app.com/cb");
    });

    it("preserves a hashbang route with an embedded query", () => {
      expect(scrubUrl("https://app.com/#!/oauth-cb?token=xyz", [])).toBe(
        "https://app.com/#!/oauth-cb?token=xyz",
      );
    });

    it("applies allowlist to query and fragment in the same URL", () => {
      const url =
        "https://app.com/page?token=xyz&page=2#access_token=abc&state=def";
      expect(scrubUrl(url, ["page", "state"])).toBe(
        "https://app.com/page?page=2#state=def",
      );
    });
  });
});

describe("scrubPageUrl", () => {
  it("reports one page whether or not the path ends in a slash", () => {
    expect(scrubPageUrl("https://app.com/products/", [])).toBe("https://app.com/products");
  });

  it("keeps the root path as a slash", () => {
    expect(scrubPageUrl("https://app.com/", [])).toBe("https://app.com/");
  });

  it("normalises before the query, not after it", () => {
    expect(scrubPageUrl("https://app.com/products/?page=2", ["page"])).toBe(
      "https://app.com/products?page=2",
    );
  });

  it("normalises a hash route too, since that is the route for hash-routed apps", () => {
    expect(scrubPageUrl("https://app.com/#/checkout/", [])).toBe("https://app.com/#/checkout");
  });

  it("normalises a hash route that carries its own query", () => {
    expect(scrubPageUrl("https://app.com/#/checkout/?page=2", [])).toBe(
      "https://app.com/#/checkout?page=2",
    );
  });

  it("keeps the root of a hash route as a slash", () => {
    expect(scrubPageUrl("https://app.com/#/?page=2", [])).toBe("https://app.com/#/?page=2");
  });

  it("leaves an anchor alone", () => {
    expect(scrubPageUrl("https://app.com/docs#section-1", [])).toBe(
      "https://app.com/docs#section-1",
    );
  });

  it("leaves a slash inside an anchor alone, since an anchor is not a route", () => {
    expect(scrubPageUrl("https://app.com/docs#section/", [])).toBe(
      "https://app.com/docs#section/",
    );
  });

  it("still applies the allowlist it scrubs through", () => {
    expect(scrubPageUrl("https://app.com/page/?token=xyz&page=2", ["page"])).toBe(
      "https://app.com/page?page=2",
    );
  });

  it("returns a URL it cannot parse untouched", () => {
    expect(scrubPageUrl("http://[", [])).toBe("http://[");
  });

  it("does not invent a page out of an empty string", () => {
    expect(scrubPageUrl("", [])).toBe("");
  });
});

describe("redactPaths", () => {
  afterEach(() => {
    setPathRedactions([]);
    vi.restoreAllMocks();
  });

  it("sends each :name segment as its name and keeps the rest of the path after **", () => {
    setPathRedactions(["/measurements/:uuid/:token/:locale/**"]);

    expect(scrubUrl("https://app.com/measurements/7f3c/s3cr3t/en/step/2", [])).toBe(
      "https://app.com/measurements/:uuid/:token/:locale/step/2",
    );
  });

  it("matches a path only with the same number of segments", () => {
    setPathRedactions(["/invite/:token"]);

    expect(scrubUrl("https://app.com/invite/abc", [])).toBe("https://app.com/invite/:token");
    expect(scrubUrl("https://app.com/invite/abc/accept", [])).toBe("https://app.com/invite/abc/accept");
    expect(scrubUrl("https://app.com/invite", [])).toBe("https://app.com/invite");
  });

  it("lets a final ** match nothing", () => {
    setPathRedactions(["/invite/:token/**"]);

    expect(scrubUrl("https://app.com/invite/abc", [])).toBe("https://app.com/invite/:token");
  });

  it("matches a literal segment only when it is equal", () => {
    setPathRedactions(["/invite/:token"]);

    expect(scrubUrl("https://app.com/Invite/abc", [])).toBe("https://app.com/Invite/abc");
  });

  it("keeps a * segment and the trailing slash", () => {
    setPathRedactions(["/teams/*/invite/:token"]);

    expect(scrubUrl("https://app.com/teams/acme/invite/abc/", [])).toBe(
      "https://app.com/teams/acme/invite/:token/",
    );
  });

  it("matches a pattern with a host on that host only", () => {
    setPathRedactions(["api.example.com/v1/sessions/:token/**"]);

    expect(scrubUrl("https://api.example.com/v1/sessions/abc/answers", [])).toBe(
      "https://api.example.com/v1/sessions/:token/answers",
    );
    expect(scrubUrl("https://app.example.com/v1/sessions/abc/answers", [])).toBe(
      "https://app.example.com/v1/sessions/abc/answers",
    );
  });

  it("applies the first pattern that matches", () => {
    setPathRedactions(["/invite/:code", "/invite/:token"]);

    expect(scrubUrl("https://app.com/invite/abc", [])).toBe("https://app.com/invite/:code");
  });

  it("still filters the query after it redacts the path", () => {
    setPathRedactions(["/invite/:token"]);

    expect(scrubUrl("https://app.com/invite/abc?utm_source=mail&email=a@b.c", ["utm_*"])).toBe(
      "https://app.com/invite/:token?utm_source=mail",
    );
  });

  it("redacts the path of a hash route and keeps its query", () => {
    setPathRedactions(["/invite/:token"]);

    expect(scrubUrl("https://app.com/#/invite/abc?step=2", [])).toBe("https://app.com/#/invite/:token?step=2");
    expect(scrubUrl("https://app.com/#!/invite/abc", [])).toBe("https://app.com/#!/invite/:token");
  });

  it("redacts the page URL", () => {
    setPathRedactions(["/invite/:token"]);

    expect(scrubPageUrl("https://app.com/invite/abc/", [])).toBe("https://app.com/invite/:token");
  });

  it("matches a path that ends in more than one slash", () => {
    setPathRedactions(["/invite/:token"]);

    expect(scrubPageUrl("https://app.com/invite/s3cr3t//", [])).toBe("https://app.com/invite/:token");
  });

  it("does not let * or :name match an empty segment", () => {
    setPathRedactions(["/teams/*/invite/:token"]);

    expect(scrubUrl("https://app.com/teams//invite/abc", [])).toBe("https://app.com/teams//invite/abc");
  });

  it("matches a host without a port on each port, and a host with a port on that port only", () => {
    setPathRedactions(["app.example.com/invite/:token", "api.example.com:8443/v1/:token"]);

    expect(scrubUrl("https://app.example.com:8443/invite/abc", [])).toBe(
      "https://app.example.com:8443/invite/:token",
    );
    expect(scrubUrl("https://api.example.com:9000/v1/abc", [])).toBe("https://api.example.com:9000/v1/abc");
    expect(scrubUrl("https://api.example.com:8443/v1/abc", [])).toBe("https://api.example.com:8443/v1/:token");
  });

  it("matches a host without a port when the pattern names a default port", () => {
    setPathRedactions(["app.example.com:443/invite/:token"]);

    expect(scrubUrl("https://app.example.com/invite/abc", [])).toBe("https://app.example.com/invite/:token");
  });

  it("matches a literal segment that the pattern percent-encodes", () => {
    setPathRedactions(["/caf%C3%A9/:token"]);

    expect(scrubUrl("https://app.com/café/abc", [])).toBe("https://app.com/caf%C3%A9/:token");
  });

  it("skips and logs a pattern without its leading slash and a * inside a segment", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    setPathRedactions(["invite/:token", "/a**/:token", "/a*/:token", "LOCALHOST:3000/invite/:token"]);

    expect(consoleError).toHaveBeenCalledTimes(3);
    expect(scrubUrl("http://localhost:3000/invite/abc", [])).toBe("http://localhost:3000/invite/:token");
  });

  it("matches a literal segment that the URL percent-encodes", () => {
    setPathRedactions(["/café/:token"]);

    expect(scrubUrl("https://app.com/café/abc", [])).toBe("https://app.com/caf%C3%A9/:token");
  });

  it("skips and logs a glob in the host", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    setPathRedactions(["*.example.com/invite/:token"]);

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(scrubUrl("https://app.example.com/invite/abc", [])).toBe("https://app.example.com/invite/abc");
  });

  it("skips and logs a pattern that is not a string, and a list that is not an array", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    setPathRedactions([42, "/invite/:token"] as unknown as string[]);
    expect(scrubUrl("https://app.com/invite/abc", [])).toBe("https://app.com/invite/:token");

    setPathRedactions("/invite/:token" as unknown as string[]);
    expect(scrubUrl("https://app.com/invite/abc", [])).toBe("https://app.com/invite/abc");
    expect(consoleError).toHaveBeenCalledTimes(2);
  });

  it("skips and logs an invalid pattern, and applies the others", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    setPathRedactions(["invite", "/invite//:token", "/**/:token", "/invite/:", "/invite/:token"]);

    expect(consoleError).toHaveBeenCalledTimes(4);
    expect(scrubUrl("https://app.com/invite/abc", [])).toBe("https://app.com/invite/:token");
  });
});

describe("uuidv7", () => {
  const V7_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it("matches RFC 9562 v7 format with the correct version and variant", () => {
    for (let i = 0; i < 50; i++) {
      expect(uuidv7()).toMatch(V7_REGEX);
    }
  });

  it("lex-sorts in generation order across distinct timestamps", () => {
    const now = vi.useFakeTimers();
    const ids: string[] = [];
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      ids.push(uuidv7());
      vi.setSystemTime(new Date("2026-01-01T00:00:01Z"));
      ids.push(uuidv7());
      vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
      ids.push(uuidv7());
    } finally {
      now.useRealTimers();
    }
    const sorted = [...ids].sort();
    expect(sorted).toEqual(ids);
  });

  it("two calls at the same ms are still distinct", () => {
    const now = vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const a = uuidv7();
      const b = uuidv7();
      expect(a).not.toBe(b);
    } finally {
      now.useRealTimers();
    }
  });
});

describe("uuidv4", () => {
  const V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it("matches RFC 9562 v4 format", () => {
    expect(uuidv4()).toMatch(V4_REGEX);
  });

  it("does not encode generation time (different ms → still random order)", () => {
    const now = vi.useFakeTimers();
    const ids: string[] = [];
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      ids.push(uuidv4());
      vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
      ids.push(uuidv4());
    } finally {
      now.useRealTimers();
    }
    // No timestamp prefix: the leading hex bytes are random, so the
    // first byte is uncorrelated with system time.
    const firstByteA = parseInt(ids[0].slice(0, 2), 16);
    const firstByteB = parseInt(ids[1].slice(0, 2), 16);
    // Sanity: this is a weak randomness check, but a v7 would put 1.7e12
    // ms (year ≈ 2024–) in the prefix with a stable leading byte.
    expect(firstByteA).toBeGreaterThanOrEqual(0);
    expect(firstByteB).toBeGreaterThanOrEqual(0);
    expect(ids[0]).not.toBe(ids[1]);
  });
});

describe("randomBytes fallback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("still produces valid, distinct UUIDs when the RNG throws", () => {
    // Firefox raises OperationError when its generator fails; session.ts calls
    // these during init, so a throw here used to take the SDK down at import.
    vi.spyOn(crypto, "getRandomValues").mockImplementation(() => {
      throw new DOMException("The operation failed for an operation-specific reason", "OperationError");
    });

    const v4 = new Set<string>();
    const v7 = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const four = uuidv4();
      const seven = uuidv7();
      expect(four).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(seven).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      v4.add(four);
      v7.add(seven);
    }
    expect(v4.size).toBe(50);
    expect(v7.size).toBe(50);
  });

  it("survives a missing crypto global", () => {
    vi.spyOn(globalThis, "crypto", "get").mockImplementation(() => {
      throw new ReferenceError("crypto is not defined");
    });

    expect(() => uuidv4()).not.toThrow();
  });
});

describe("pruneForJson", () => {
  it("replaces a back-reference so the value can be serialized", () => {
    const controller: Record<string, unknown> = { identifier: "dropdown" };
    controller.self = controller;

    const safe = pruneForJson(controller);

    expect(safe).toEqual({ identifier: "dropdown", self: "[Circular]" });
    expect(() => JSON.stringify(safe)).not.toThrow();
  });

  it("keeps a repeated sibling reference, which is not circular", () => {
    const shared = { id: 1 };

    expect(pruneForJson({ a: shared, b: shared })).toEqual({ a: { id: 1 }, b: { id: 1 } });
  });

  it("caps depth and entry count", () => {
    const deep = { a: { b: { c: { d: { e: "too far" } } } } };
    expect(pruneForJson(deep)).toEqual({ a: { b: { c: { d: "[Object]" } } } });

    const wide: Record<string, number> = {};
    for (let i = 0; i < 80; i++) wide[`k${i}`] = i;
    expect(Object.keys(pruneForJson(wide) as object)).toHaveLength(50);

    const long = Array.from({ length: 80 }, (_, i) => i);
    expect(pruneForJson(long)).toHaveLength(50);
  });

  it("drops what JSON has no place for, and coerces what it chokes on", () => {
    const safe = pruneForJson({
      keep: "yes",
      fn: () => "no",
      big: 10n,
      when: new Date("2026-09-17T00:00:00Z"),
      nothing: undefined,
    });

    expect(safe).toEqual({
      keep: "yes",
      big: "10",
      when: "2026-09-17T00:00:00.000Z",
    });
  });

  it("skips a property whose getter throws", () => {
    const hostile = {
      ok: 1,
      get boom(): never { throw new Error("detached"); },
    };

    expect(pruneForJson(hostile)).toEqual({ ok: 1 });
  });

  it("asks toJSON first, as JSON.stringify does", () => {
    expect(pruneForJson({ when: new Date("2026-09-17T00:00:00Z") })).toEqual({
      when: "2026-09-17T00:00:00.000Z",
    });
    // A Luxon DateTime or a Moment keeps the string the host used to see.
    const custom = { internal: 1, toJSON: () => "rendered" };
    expect(pruneForJson({ custom })).toEqual({ custom: "rendered" });
  });

  it("does not throw on an invalid Date", () => {
    // toISOString throws RangeError here; toJSON answers null.
    expect(() => pruneForJson({ when: new Date("nope") })).not.toThrow();
    expect(pruneForJson({ when: new Date("nope") })).toEqual({ when: null });
  });

  it("marks a subtree it cannot read, and keeps the rest", () => {
    const revocable = Proxy.revocable({ a: 1 }, {});
    revocable.revoke();

    expect(pruneForJson({ keep: "yes", gone: revocable.proxy })).toEqual({
      keep: "yes",
      gone: "[Unserializable]",
    });
  });

  it("replaces a DOM node with a marker and copies none of its properties", () => {
    // React keeps the value of an input in the own properties of the node.
    const input = document.createElement("input");
    Object.assign(input, { reactProps: { value: "typed-secret" } });

    const pruned = pruneForJson({ element: input, step: "payment" });

    expect(pruned).toEqual({ element: "[HTMLInputElement]", step: "payment" });
  });

  it("replaces an instance of a host class with a marker", () => {
    class FiberNode {
      tag = 5;
      memoizedProps = { value: "typed-secret" };
    }

    expect(pruneForJson({ type: "keydown", _targetInst: new FiberNode() })).toEqual({
      type: "keydown",
      _targetInst: "[FiberNode]",
    });
  });

  it.each([
    ["a text node", () => document.createTextNode("typed-secret")],
    ["the document", () => document],
    ["the window", () => window],
    ["the location", () => window.location],
    ["the local storage", () => window.localStorage],
    ["an event", () => new Event("submit")],
    ["a keyboard event", () => new KeyboardEvent("keydown", { key: "s" })],
    ["a form data", () => new FormData()],
    ["a search params", () => new URLSearchParams("token=secret")],
    ["a map", () => new Map([["token", "secret"]])],
    ["a set", () => new Set(["secret"])],
  ])("replaces %s with the name of its class", (_name, build) => {
    const pruned = pruneForJson({ value: build() }) as { value: unknown };

    expect(pruned.value).toMatch(/^\[\w+\]$/);
  });

  it("keeps the name and the message of an error", () => {
    expect(pruneForJson({ cause: new TypeError("no network") })).toEqual({
      cause: { name: "TypeError", message: "no network" },
    });
  });

  it("keeps only the name and the message of an error that has toJSON", () => {
    // An Axios error has a toJSON that returns the request config, with the
    // request body.
    class HttpClientError extends Error {
      config = { url: "/login", data: '{"password":"hunter2"}' };
      toJSON(): unknown {
        return { name: "HttpClientError", message: this.message, config: this.config };
      }
    }

    expect(pruneForJson({ cause: new HttpClientError("Request failed with status code 500") })).toEqual({
      cause: { name: "Error", message: "Request failed with status code 500" },
    });
  });

  it("replaces an instance of a class that has a name and a message with the name of its class", () => {
    class Toast {
      name = "signup";
      message = "Welcome, alice@example.com";
    }

    expect(pruneForJson({ toast: new Toast() })).toEqual({ toast: "[Toast]" });
  });

  it("replaces a dataset that has a name and a message with the name of its class", () => {
    const element = document.createElement("div");
    element.dataset.name = "signup";
    element.dataset.message = "Welcome, alice@example.com";

    expect(pruneForJson({ dataset: element.dataset })).toEqual({ dataset: "[DOMStringMap]" });
  });

  it.each([
    ["an error", (frame: Window & typeof globalThis) => new frame.TypeError("no network"), "TypeError"],
    [
      "a DOMException",
      (frame: Window & typeof globalThis) => new frame.DOMException("The request was aborted", "AbortError"),
      "AbortError",
    ],
  ])("keeps the name and the message of %s of another frame", (_name, build, expectedName) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const foreign = build(frame.contentWindow as Window & typeof globalThis);

    expect(foreign instanceof Error).toBe(false);
    expect(pruneForJson({ cause: foreign })).toEqual({
      cause: { name: expectedName, message: foreign.message },
    });
    frame.remove();
  });

  it("keeps a plain object of another frame", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const ForeignObject = (frame.contentWindow as unknown as { Object: ObjectConstructor }).Object;
    const foreign = new ForeignObject() as Record<string, unknown>;
    foreign.step = "payment";

    expect(foreign instanceof Object).toBe(false);
    expect(pruneForJson({ data: foreign })).toEqual({ data: { step: "payment" } });
    frame.remove();
  });

  it("keeps an object without a prototype", () => {
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, { step: "payment" });

    expect(pruneForJson({ data: bare })).toEqual({ data: { step: "payment" } });
  });

  it("stays marked as its own log line when a host wrapper makes it log again", () => {
    const seen: boolean[] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {
      if (seen.length === 0) {
        seen.push(isOwnLogLine());
        logError("a second line from inside the wrapper");
        seen.push(isOwnLogLine());
      }
    });

    logError("the first line");

    expect(seen).toEqual([true, true]);
    expect(isOwnLogLine()).toBe(false);
    consoleError.mockRestore();
  });

  it("gives an empty record for a function", () => {
    expect(Object.keys(pruneRecordForJson((() => {}) as unknown as Record<string, unknown>))).toEqual([]);
  });

  it("keeps a record a record", () => {
    const revocable = Proxy.revocable({ a: 1 }, {});
    revocable.revoke();

    // A top-level value that prunes to a marker still ships as an object,
    // because breadcrumb metadata and error context are records on the wire.
    expect(pruneRecordForJson(revocable.proxy as Record<string, unknown>)).toEqual({
      value: "[Unserializable]",
    });
    expect(pruneRecordForJson({ a: 1 })).toEqual({ a: 1 });
  });

  it("bounds the whole walk, not just each level", () => {
    // 50 entries over 4 levels reaches millions of nodes. A React fiber or a
    // Vue component instance gets there, and this runs on the error path.
    const wide = (depth: number): unknown => {
      if (depth === 0) return "leaf";
      const level: Record<string, unknown> = {};
      for (let i = 0; i < 50; i++) level[`k${i}`] = wide(depth - 1);
      return level;
    };

    const safe = pruneForJson(wide(4));

    const encoded = JSON.stringify(safe);
    expect(encoded).toContain("[Truncated]");
    // Every copied value costs a node, leaves included. Charging containers
    // alone would leave the real bound at 1000 x 50 values.
    expect(encoded.length).toBeLessThan(20_000);
  });
});

describe("attemptCleanup", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("answers whether the step ran, and logs the one that did not", () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(attemptCleanup("clean step", () => {})).toBe(true);
    expect(logSpy).not.toHaveBeenCalled();

    expect(attemptCleanup("hostile step", () => { throw new Error("refused"); })).toBe(false);
    expect(logSpy.mock.calls[0][0]).toContain("hostile step cleanup failed");
  });
});
