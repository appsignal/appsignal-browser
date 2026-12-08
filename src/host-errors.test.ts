import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { init, destroy, captureError } from "./index.js";
import type { FrontendTransaction } from "./types.js";

const SDK_FRAME = "    at wrapper (https://unpkg.com/@appsignal/browser@1.0.0/dist/browser.umd.js:500:7)";
const APP_FRAME = "    at submit (https://shop.example/app.js:10:5)";
const reports: FrontendTransaction[] = [];

beforeEach(() => {
  reports.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  vi.spyOn(window, "fetch").mockImplementation(async (input, options) => {
    if (String(input).includes("/errors")) reports.push(JSON.parse(String(options?.body)));
    return new Response();
  });
  init({ key: "test", endpoint: "http://localhost" });
});

afterEach(() => {
  destroy();
  vi.restoreAllMocks();
});

function thrownBy(call: () => void): Error {
  try {
    call();
  } catch (error) {
    return error as Error;
  }
  throw new Error("The call did not throw");
}

function withSdkFrame(error: Error): Error {
  error.stack = `${error.name}: ${error.message}\n${SDK_FRAME}\n${APP_FRAME}`;
  return error;
}

describe("an error that a wrapped native method throws", () => {
  it.each([
    ["XHR setRequestHeader before open", () => new XMLHttpRequest().setRequestHeader("X-Id", "1")],
    ["XHR send before open", () => new XMLHttpRequest().send()],
    ["XHR open with an invalid method", () => new XMLHttpRequest().open("bad method", "/orders")],
    ["XHR send twice", () => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", "http://localhost/orders");
      xhr.send();
      xhr.send();
    }],
    ["history.pushState to another origin", () => history.pushState(null, "", "https://other.example/")],
    ["history.replaceState to another origin", () => history.replaceState(null, "", "https://other.example/")],
  ])("sends the error of %s without the SDK frame", (_name, call) => {
    const error = withSdkFrame(thrownBy(call));
    captureError(error);
    expect(reports).toHaveLength(1);
    expect(reports[0].error.backtrace).toEqual([`${error.name}: ${error.message}`, APP_FRAME]);
  });

  it("still drops an error with the SDK frame that no wrapper marked", () => {
    captureError(withSdkFrame(new TypeError("broken")));
    expect(reports).toHaveLength(0);
  });
});
