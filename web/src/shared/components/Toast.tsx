import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export type ToastKind = "success" | "error" | "info";
export interface ToastAction {
  label: string;
  run: () => void;
}
export interface ToastOptions {
  kind?: ToastKind;
  /** A button on the toast, e.g. Undo or Reload. Pressing it runs it and dismisses the toast. */
  action?: ToastAction;
  /** Milliseconds; 0 keeps it until dismissed. Default: errors stay, others 5 s (8 s with an action). */
  duration?: number;
}

/** toast("Saved.") still works; toast.success / toast.error / toast.info say what kind it is. */
export interface Toast {
  (message: string, opts?: ToastOptions): number;
  success: (message: string, opts?: Omit<ToastOptions, "kind">) => number;
  error: (message: string, opts?: Omit<ToastOptions, "kind">) => number;
  info: (message: string, opts?: Omit<ToastOptions, "kind">) => number;
  dismiss: (id: number) => void;
}

interface Item {
  id: number;
  message: string;
  kind: ToastKind;
  action?: ToastAction;
  duration: number;
}

const MAX_SHOWN = 4;

function makeToast(push: (m: string, o: ToastOptions) => number, dismiss: (id: number) => void): Toast {
  const t = ((m: string, o: ToastOptions = {}) => push(m, o)) as Toast;
  t.success = (m, o = {}) => push(m, { ...o, kind: "success" });
  t.error = (m, o = {}) => push(m, { ...o, kind: "error" });
  t.info = (m, o = {}) => push(m, { ...o, kind: "info" });
  t.dismiss = dismiss;
  return t;
}

const noop = makeToast(
  () => 0,
  () => {},
);
const Ctx = createContext<Toast>(noop);
export const useToast = (): Toast => useContext(Ctx);

/**
 * A queue of toasts: success and info fade after a few seconds, errors stay until closed, every toast has a close button
 * and may carry one action (Undo). At most four show at once; the rest wait their turn.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((x) => x.id !== id)), []);
  const push = useCallback((message: string, o: ToastOptions) => {
    const kind = o.kind ?? "info";
    const id = next.current++;
    const duration = o.duration ?? (kind === "error" ? 0 : o.action ? 8000 : 5000);
    setItems((l) => {
      // The same message twice in a row only shows once (a retry loop must not stack toasts).
      const last = l[l.length - 1];
      if (last && last.message === message && last.kind === kind) return l;
      return [...l, { id, message, kind, action: o.action, duration }];
    });
    return id;
  }, []);
  const toast = useMemo(() => makeToast(push, dismiss), [push, dismiss]);
  const shown = items.slice(0, MAX_SHOWN);
  return (
    <Ctx.Provider value={toast}>
      {children}
      <div className="toasts" aria-label="Notifications">
        {shown.map((t) => (
          <ToastView key={t.id} item={t} dismiss={dismiss} />
        ))}
      </div>
    </Ctx.Provider>
  );
}

function ToastView({ item, dismiss }: { item: Item; dismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const onDismiss = useCallback(() => dismiss(item.id), [dismiss, item.id]);
  useEffect(() => {
    if (!item.duration || paused) return;
    const t = window.setTimeout(onDismiss, item.duration);
    return () => window.clearTimeout(t);
  }, [item.duration, paused, onDismiss]);
  return (
    <div
      className={`toast toast-${item.kind}`}
      role={item.kind === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast-msg">{item.message}</span>
      {item.action && (
        <button
          type="button"
          className="btn sm toast-act"
          onClick={() => {
            onDismiss();
            item.action!.run();
          }}
        >
          {item.action.label}
        </button>
      )}
      <button type="button" className="toast-x" aria-label="Dismiss notification" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
