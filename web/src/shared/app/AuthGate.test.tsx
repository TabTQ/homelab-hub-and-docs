import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The server: signed in until /api/auth/logout is called.
let signedIn = true;
vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  api: vi.fn(async (path: string) => {
    if (path === "/api/auth/logout") {
      signedIn = false;
      return {};
    }
    // After signing out the status read is slow: the form must not wait for it.
    if (path === "/api/auth/status" && !signedIn) return new Promise(() => undefined);
    if (path === "/api/auth/status") return { authenticated: true, mode: "all", passwordConfigured: true };
    throw new Error("unexpected " + path);
  }),
}));

const { AuthGate } = await import("./AuthGate");

describe("AuthGate", () => {
  it("signing out shows the sign-in form at once", async () => {
    signedIn = true;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthGate needsLogin={(a) => a.mode === "all" && !a.authenticated}>
          {({ onLogout }) => <button onClick={onLogout}>Sign out</button>}
        </AuthGate>
      </QueryClientProvider>,
    );
    const out = await screen.findByRole("button", { name: "Sign out" });
    await act(async () => {
      fireEvent.click(out);
    });
    expect(await screen.findByLabelText("Password")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });
});
