import { useEffect, useRef } from "react";

// One registry of "this page has unsaved changes". useHashRoute asks it before an in-app route change; the browser asks
// through beforeunload before a reload, a closed tab or a link to another site.

const DEFAULT_MESSAGE = "You have unsaved changes. Leave without saving?";
const guards = new Map<symbol, () => string | null>();

/** The message of the first guard that has unsaved changes, or null when nothing would be lost. */
export function pendingLeaveMessage(): string | null {
  for (const g of guards.values()) {
    const m = g();
    if (m) return m;
  }
  return null;
}

/** true when leaving is fine: nothing unsaved, or the person confirmed. */
export function confirmLeave(ask: (m: string) => boolean = (m) => window.confirm(m)): boolean {
  const m = pendingLeaveMessage();
  return m === null || ask(m);
}

/**
 * Warns before unsaved edits are lost: on reload, closing the tab, leaving the site, and on an in-app route change
 * (through useHashRoute). `dirty` may change on every keystroke; the listener is registered once.
 */
export function useUnsavedGuard(dirty: boolean, message: string = DEFAULT_MESSAGE): void {
  const state = useRef({ dirty, message });
  useEffect(() => {
    state.current = { dirty, message };
  });
  useEffect(() => {
    const key = Symbol("unsaved");
    guards.set(key, () => (state.current.dirty ? state.current.message : null));
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!state.current.dirty) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      guards.delete(key);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);
}
