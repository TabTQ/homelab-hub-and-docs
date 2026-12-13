import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useServiceWorkerUpdates } from "./serviceWorker";

// A stand-in for navigator.serviceWorker: register() resolves, and the test fires "controllerchange" itself.
function fakeContainer(controller: object | null) {
  const t = new EventTarget();
  return Object.assign(t, {
    controller,
    register: vi.fn(() =>
      Promise.resolve({ waiting: null, addEventListener: () => undefined, update: () => Promise.resolve() }),
    ),
  });
}

describe("service worker updates", () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  beforeEach(() => {
    vi.stubEnv("PROD", true);
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  });
  afterEach(() => {
    cleanup(); // unmount while the fake is still there
    vi.unstubAllEnvs();
    if (original) Object.defineProperty(navigator, "serviceWorker", original);
    else delete (navigator as unknown as Record<string, unknown>).serviceWorker;
  });
  const start = (controller: object | null) => {
    const sw = fakeContainer(controller);
    Object.defineProperty(navigator, "serviceWorker", { value: sw, configurable: true });
    const reload = vi.fn();
    renderHook(() => useServiceWorkerUpdates("/sw.js", reload));
    return { sw, reload };
  };

  it("does not reload when the very first worker takes control", () => {
    const { sw, reload } = start(null);
    act(() => void sw.dispatchEvent(new Event("controllerchange")));
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once when a new version replaces the worker in charge", () => {
    const { sw, reload } = start({});
    act(() => void sw.dispatchEvent(new Event("controllerchange")));
    act(() => void sw.dispatchEvent(new Event("controllerchange")));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("after the first install, a later update still reloads", () => {
    const { sw, reload } = start(null);
    act(() => void sw.dispatchEvent(new Event("controllerchange")));
    act(() => void sw.dispatchEvent(new Event("controllerchange")));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
