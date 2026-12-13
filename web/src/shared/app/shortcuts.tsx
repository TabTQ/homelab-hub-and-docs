import { useEffect, useRef } from "react";
import { Dialog } from "../components/Dialog";

export interface Shortcut {
  /** "?" or "/" or "r", or a two-key sequence "g d". */
  keys: string;
  label: string;
  run: () => void;
}

/** True for anything that takes typing: fields, editors, the terminal (xterm types into a hidden textarea). */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof Element)) return false;
  if (t.closest(".term-xterm, .xterm, .cm-editor, [contenteditable='true'], [contenteditable='']")) return true;
  const tag = t.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (t as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color"].includes(type);
  }
  return false;
}

/**
 * Single-key shortcuts and "g then x" sequences. They never fire while typing in a field, an editor or the terminal,
 * with Ctrl/Alt/Meta held, or while a dialog is open (that dialog owns the keyboard).
 */
export function useShortcuts(list: Shortcut[], enabled = true): void {
  const ref = useRef(list);
  useEffect(() => {
    ref.current = list;
  });
  useEffect(() => {
    if (!enabled) return;
    let prefix: string | null = null;
    let timer: number | undefined;
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target) || document.querySelector("dialog[open]")) return;
      const key = e.key;
      if (prefix) {
        const seq = `${prefix} ${key}`;
        prefix = null;
        window.clearTimeout(timer);
        const s = ref.current.find((x) => x.keys === seq);
        if (s) {
          e.preventDefault();
          s.run();
        }
        return;
      }
      if (ref.current.some((x) => x.keys.startsWith(key + " "))) {
        prefix = key;
        timer = window.setTimeout(() => (prefix = null), 1200);
        return;
      }
      const s = ref.current.find((x) => x.keys === key);
      if (s) {
        e.preventDefault();
        s.run();
      }
    };
    window.addEventListener("keydown", h);
    return () => {
      window.removeEventListener("keydown", h);
      window.clearTimeout(timer);
    };
  }, [enabled]);
}

/** The "?" overlay: every shortcut of this app. */
export function ShortcutHelp({ list, onClose }: { list: Shortcut[]; onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" labelledBy="kb-help-title" onClose={onClose}>
      <div className="modal">
        <h2 id="kb-help-title">Keyboard shortcuts</h2>
        <dl className="kb-help">
          {[{ keys: "Ctrl K", label: "Search and commands" }, ...list].map((s) => (
            <div key={s.keys} className="kb-row">
              <dt>
                {s.keys.split(" ").map((k, i) => (
                  <kbd key={i}>{k}</kbd>
                ))}
              </dt>
              <dd>{s.label}</dd>
            </div>
          ))}
        </dl>
        <p className="sub">Shortcuts are off while you type in a field, an editor or the terminal.</p>
        <div className="mrow">
          <button className="btn pri" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
