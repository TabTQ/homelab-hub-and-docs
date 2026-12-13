import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, parseRetryAfter, tooManyMessage, UNAUTHORIZED_EVENT } from "./api";
import { retryDelay, shouldRetry } from "./query";

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers });
}

afterEach(() => {
  vi.restoreAllMocks();
  document.cookie = "XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
});

describe("api()", () => {
  it("returns the parsed body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(respond(200, { ok: 1 }));
    expect(await api("/api/x")).toEqual({ ok: 1 });
  });

  it("primes the CSRF cookie once before the first write and sends the header", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      calls.push([String(url), init]);
      if (String(url) === "/api/auth/status") {
        document.cookie = "XSRF-TOKEN=abc; path=/";
        return respond(200, { mode: "all" });
      }
      return respond(200, {});
    });
    await Promise.all([api("/api/a", { method: "POST", body: {} }), api("/api/b", { method: "PUT", body: {} })]);
    expect(calls.filter(([u]) => u === "/api/auth/status")).toHaveLength(1);
    const write = calls.find(([u]) => u === "/api/a")![1]!;
    expect((write.headers as Record<string, string>)["X-XSRF-TOKEN"]).toBe("abc");
  });

  it("throws ApiError with status, code and Retry-After", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      respond(429, { error: "too_many_attempts" }, { "Retry-After": "12" }),
    );
    const e = (await api("/api/x").catch((x) => x)) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(429);
    expect(e.code).toBe("too_many_attempts");
    expect(e.retryAfterSeconds).toBe(12);
    expect(tooManyMessage(e)).toBe("Too many attempts, try again in 12 s.");
  });

  it("takes the wait from the body when there is no header", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(respond(429, { error: "busy", retryAfterSeconds: 3 }));
    const e = await api("/api/x").catch((x) => x);
    expect(tooManyMessage(e)).toBe("The server is busy, try again in 3 s.");
  });

  it("fires the global 401 event for a lost session, not for a wrong password", async () => {
    const seen = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, seen);
    const f = vi.spyOn(globalThis, "fetch");
    f.mockResolvedValueOnce(respond(401, { error: "unauthorized" }));
    await api("/api/x").catch(() => {});
    expect(seen).toHaveBeenCalledTimes(1);
    f.mockResolvedValueOnce(respond(401, { error: "invalid_credentials" }));
    await api("/api/x").catch(() => {});
    f.mockResolvedValueOnce(respond(401, {}));
    await api("/api/x", { authEvent: false }).catch(() => {});
    f.mockResolvedValueOnce(respond(403, { error: "wrong_password" }));
    await api("/api/x").catch(() => {});
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener(UNAUTHORIZED_EVENT, seen);
  });

  it("gives up after the timeout with a readable error", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_u, init) =>
        new Promise((_r, reject) =>
          init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        ),
    );
    const p = api("/api/slow", { timeoutMs: 1000 }).catch((x) => x);
    await vi.advanceTimersByTimeAsync(1001);
    const e = (await p) as ApiError;
    vi.useRealTimers();
    expect(e.code).toBe("timeout");
  });

  it("passes the caller's abort through as an AbortError", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_u, init) =>
        new Promise((_r, reject) =>
          init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        ),
    );
    const ctl = new AbortController();
    const p = api("/api/x", { signal: ctl.signal }).catch((x) => x);
    ctl.abort();
    expect(((await p) as Error).name).toBe("AbortError");
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds and HTTP dates", () => {
    expect(parseRetryAfter("5")).toBe(5);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:28:10 GMT", Date.parse("Wed, 21 Oct 2015 07:28:00 GMT"))).toBe(10);
    expect(parseRetryAfter("soon")).toBeNull();
  });
});

describe("query retry policy", () => {
  it("never retries client errors or aborts, retries others three times", () => {
    expect(shouldRetry(0, new ApiError(404, {}))).toBe(false);
    expect(shouldRetry(0, new ApiError(401, {}))).toBe(false);
    expect(shouldRetry(0, new DOMException("x", "AbortError"))).toBe(false);
    expect(shouldRetry(0, new ApiError(503, {}))).toBe(true);
    expect(shouldRetry(2, new ApiError(0, { error: "network" }))).toBe(true);
    expect(shouldRetry(3, new ApiError(500, {}))).toBe(false);
  });
  it("backs off exponentially up to 15 s", () => {
    expect(retryDelay(0)).toBeGreaterThanOrEqual(1000);
    expect(retryDelay(0)).toBeLessThan(1250);
    expect(retryDelay(3)).toBeGreaterThanOrEqual(8000);
    expect(retryDelay(10)).toBeLessThan(15_250);
  });
});
