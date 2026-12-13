import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConfigValidation } from "./configValidation";

interface Pending {
  text: string;
  resolve: (issues: unknown[]) => void;
}

describe("config live validation", () => {
  let pending: Pending[];
  beforeEach(() => {
    vi.useFakeTimers();
    pending = [];
    document.cookie = "XSRF-TOKEN=t; path=/";
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_u, init) =>
        new Promise((resolve) => {
          const text = JSON.parse(String(init!.body)).text;
          // A real server still answers after the browser aborted: the hook must drop that answer itself.
          pending.push({
            text,
            resolve: (issues) => resolve(new Response(JSON.stringify({ ok: issues.length === 0, issues }))),
          });
        }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const issue = (message: string) => ({ level: "ERROR", line: 1, path: "", message });

  it("applies only the answer for the latest text, even when an older answer arrives last", async () => {
    const seen: string[] = [];
    const { rerender } = renderHook(({ t }) => useConfigValidation(t, true, (i) => seen.push(i[0]?.message ?? "ok")), {
      initialProps: { t: "a: 1" },
    });
    await act(() => vi.advanceTimersByTimeAsync(600));
    rerender({ t: "a: 2" });
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(pending.map((p) => p.text)).toEqual(["a: 1", "a: 2"]);
    await act(async () => pending[1].resolve([issue("new")]));
    await act(async () => pending[0].resolve([issue("old")]));
    expect(seen).toEqual(["new"]);
  });

  it("waits for typing to pause before asking", async () => {
    const { rerender } = renderHook(({ t }) => useConfigValidation(t, true, () => {}), { initialProps: { t: "a" } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    rerender({ t: "ab" });
    await act(() => vi.advanceTimersByTimeAsync(300));
    rerender({ t: "abc" });
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(pending.map((p) => p.text)).toEqual(["abc"]);
  });

  it("says when the check itself failed", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: "boom" }), { status: 500 }));
    const { result } = renderHook(() => useConfigValidation("a", true, () => {}));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(result.current.error).toMatch(/could not be checked/);
  });
});
