import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

export type DialogVariant = "dialog" | "sheet" | "drawer";

export interface DialogProps {
  /** The accessible name (aria-label), unless `labelledBy` names a visible heading inside the children. */
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** dialog: centred panel. sheet: a dialog on desktop, a bottom sheet on phones. drawer: a panel from the right. */
  variant?: DialogVariant;
  /** Extra class on the backdrop layer (existing styles: dx-sheet, bud-sheet, dk-drawer-wrap). */
  className?: string;
  /** Class of the panel; defaults to "dialog". Drawers pass their own (dk-drawer, ed-drawer). */
  panelClassName?: string;
  /** Inline style of the panel (the wide variant of Modal). */
  panelStyle?: React.CSSProperties;
  /** alertdialog for confirmations of risky steps. */
  role?: "dialog" | "alertdialog";
  /** The element to focus when the dialog opens; otherwise the first [autofocus] or focusable element. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** false: Escape and the backdrop do nothing (a step is running). */
  dismissible?: boolean;
  /** id of the visible heading inside the children. */
  labelledBy?: string;
  describedBy?: string;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * One accessible dialog on the native <dialog> element with showModal(): the browser traps focus, makes the rest of the
 * page inert, stacks dialogs in the top layer, and Escape closes only the top one. Focus goes to the first field (or
 * `initialFocus`) and returns to the element that opened it. Mount it to open, unmount it to close.
 *
 * Markup: <dialog.hub-dialog> > <div.overlay> > <div.dialog>, so the existing overlay and panel styles keep working.
 */
export function Dialog({
  title,
  onClose,
  children,
  variant = "dialog",
  className,
  panelClassName = "dialog",
  panelStyle,
  role = "dialog",
  initialFocus,
  dismissible = true,
  labelledBy,
  describedBy,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const dismissRef = useRef(dismissible);
  useEffect(() => {
    closeRef.current = onClose;
    dismissRef.current = dismissible;
  });

  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (typeof d.showModal === "function") {
      if (!d.open) d.showModal();
    } else d.setAttribute("open", ""); // jsdom and very old browsers: still shown, just without the top layer
    const target =
      initialFocus?.current ??
      panel.current?.querySelector<HTMLElement>("[autofocus]") ??
      panel.current?.querySelector<HTMLElement>(FOCUSABLE) ??
      panel.current;
    target?.focus({ preventScroll: false });
    return () => {
      if (typeof d.close === "function" && d.open) d.close();
      // Give focus back to what opened the dialog, if it is still on the page.
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
    // Runs once per open: the dialog's own focus logic must not re-run on every render.
  }, [initialFocus]);

  // Escape: the native "cancel" event goes to the top dialog only. React decides whether it closes.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      if (dismissRef.current) closeRef.current();
    };
    // jsdom has no "cancel" event: handle Escape on the element itself (it bubbles from the focused child).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || typeof d.showModal === "function") return;
      e.stopPropagation();
      if (dismissRef.current) closeRef.current();
    };
    d.addEventListener("cancel", onCancel);
    d.addEventListener("keydown", onKey);
    return () => {
      d.removeEventListener("cancel", onCancel);
      d.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`hub-dialog hub-dialog-${variant}`}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : title}
      aria-describedby={describedBy}
      role={role === "alertdialog" ? "alertdialog" : undefined}
      aria-modal="true"
    >
      <div
        className={className ? `overlay ${className}` : "overlay"}
        role="presentation"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && dismissRef.current) closeRef.current();
        }}
      >
        <div ref={panel} className={panelClassName} style={panelStyle} tabIndex={-1} data-variant={variant}>
          {children}
        </div>
      </div>
    </dialog>
  );
}
