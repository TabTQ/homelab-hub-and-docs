import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBudgetMonth } from "./useMonth";

describe("budget month loading", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the month asked for even when the previous month's answer arrives last", async () => {
    document.cookie = "XSRF-TOKEN=t; path=/";
    const answers = new Map<string, (v: unknown) => void>();
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      const m = /months\/(\d{4}-\d{2})/.exec(String(url))![1];
      return new Promise((resolve) => answers.set(m, (v) => resolve(new Response(JSON.stringify(v), { status: 200 }))));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(({ m }) => useBudgetMonth(m, false), {
      wrapper,
      initialProps: { m: "2026-09" },
    });
    await waitFor(() => expect(answers.has("2026-09")).toBe(true));
    rerender({ m: "2026-10" });
    await waitFor(() => expect(answers.has("2026-10")).toBe(true));
    await act(async () => answers.get("2026-10")!({ month: "2026-10", people: [] }));
    await waitFor(() => expect(result.current.view?.month).toBe("2026-10"));
    await act(async () => answers.get("2026-09")!({ month: "2026-09", people: [] }));
    expect(result.current.view?.month).toBe("2026-10");
    expect(result.current.loading).toBe(false);
  });
});
