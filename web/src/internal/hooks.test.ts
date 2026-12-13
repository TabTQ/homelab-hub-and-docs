import { describe, expect, it } from "vitest";
import { backoffMs, dashboardRefetchMs, parseEvent } from "./hooks";

describe("status stream helpers", () => {
  it("backs off 1 s, 2 s, 4 s … up to 30 s", () => {
    expect(backoffMs(0)).toBe(1000);
    expect(backoffMs(1)).toBe(2000);
    expect(backoffMs(3)).toBe(8000);
    expect(backoffMs(20)).toBe(30_000);
  });
  it("ignores events that are not JSON", () => {
    expect(parseEvent<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
    expect(parseEvent("<html>")).toBeNull();
    expect(parseEvent(undefined)).toBeNull();
  });
});

describe("dashboardRefetchMs", () => {
  const view = (health: string) => ({ config: { health } }) as unknown as Parameters<typeof dashboardRefetchMs>[0];
  it("reads slowly while the file is fine and quickly while it has errors", () => {
    expect(dashboardRefetchMs(undefined)).toBe(120_000);
    expect(dashboardRefetchMs(view("ok"))).toBe(120_000);
    expect(dashboardRefetchMs(view("using_last_good"))).toBe(10_000);
  });
});
