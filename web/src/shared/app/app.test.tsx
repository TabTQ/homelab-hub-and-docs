import { act, render, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { isChunkLoadError, reloadOnceForChunkError } from "./chunkReload";
import { isTypingTarget, useShortcuts } from "./shortcuts";
import { confirmLeave, pendingLeaveMessage, useUnsavedGuard } from "./unsaved";
import { useHashRoute } from "./useHashRoute";

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("chunk reload", () => {
  it("recognises failed lazy imports", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /assets/x.js"))).toBe(true);
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
  });
  it("reloads once, then not again within a minute", () => {
    const s = memoryStorage();
    const reload = vi.fn();
    expect(reloadOnceForChunkError(s, reload, 1_000_000)).toBe(true);
    expect(reloadOnceForChunkError(s, reload, 1_030_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnceForChunkError(s, reload, 1_070_000)).toBe(true);
  });
  it("never reloads without storage to remember it", () => {
    const reload = vi.fn();
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {},
    };
    expect(reloadOnceForChunkError(broken, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("unsaved guard", () => {
  it("asks before leaving only while dirty", () => {
    const { rerender, unmount } = renderHook(({ d }) => useUnsavedGuard(d, "Unsaved config."), {
      initialProps: { d: false },
    });
    expect(pendingLeaveMessage()).toBeNull();
    rerender({ d: true });
    expect(pendingLeaveMessage()).toBe("Unsaved config.");
    const ask = vi.fn(() => false);
    expect(confirmLeave(ask)).toBe(false);
    expect(ask).toHaveBeenCalledWith("Unsaved config.");
    const ev = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    unmount();
    expect(pendingLeaveMessage()).toBeNull();
  });

  it("keeps the route when the person cancels a hash change", () => {
    location.hash = "#config";
    const { result } = renderHook(() => useHashRoute((h) => h.replace(/^#/, "") || "dashboard"));
    expect(result.current[0]).toBe("config");
    renderHook(() => useUnsavedGuard(true));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    act(() => {
      location.hash = "#docker";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(confirm).toHaveBeenCalled();
    expect(result.current[0]).toBe("config");
    expect(location.hash).toBe("#config");
    confirm.mockRestore();
  });
});

describe("shortcuts", () => {
  it("treats fields, editors and the terminal as typing", () => {
    const input = document.createElement("input");
    const box = document.createElement("input");
    box.type = "checkbox";
    const term = document.createElement("div");
    term.className = "xterm";
    const inner = document.createElement("textarea");
    term.append(inner);
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(box)).toBe(false);
    expect(isTypingTarget(inner)).toBe(true);
    expect(isTypingTarget(document.body)).toBe(false);
  });

  it("runs single keys and g-sequences, never inside a field", () => {
    const help = vi.fn();
    const dash = vi.fn();
    function T() {
      useShortcuts([
        { keys: "?", label: "Help", run: help },
        { keys: "g d", label: "Dashboard", run: dash },
      ]);
      return <input aria-label="field" />;
    }
    const { getByLabelText } = render(<T />);
    const key = (k: string, target: EventTarget = document.body) =>
      target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    key("?");
    key("g");
    key("d");
    expect(help).toHaveBeenCalledTimes(1);
    expect(dash).toHaveBeenCalledTimes(1);
    key("?", getByLabelText("field"));
    expect(help).toHaveBeenCalledTimes(1);
  });
});
