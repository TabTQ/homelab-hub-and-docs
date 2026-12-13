import { useId, type RefObject } from "react";
import { Dialog, type DialogVariant } from "../../shared/components/Dialog";

/**
 * A titled dialog with a sticky button row, on the shared native <dialog> (focus trap, Escape closes only the top one,
 * focus returns to the opener). Lives here (not in ConfigPage) so pages that use it do not pull in CodeMirror.
 */
export function Modal({
  title,
  children,
  actions,
  onClose,
  wide,
  className,
  variant = "dialog",
  role,
  initialFocus,
  dismissible,
}: {
  title: string;
  children: React.ReactNode;
  actions: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
  variant?: DialogVariant;
  role?: "dialog" | "alertdialog";
  initialFocus?: RefObject<HTMLElement | null>;
  dismissible?: boolean;
}) {
  const id = useId();
  return (
    <Dialog
      title={title}
      labelledBy={id}
      onClose={onClose}
      className={className}
      variant={variant}
      role={role}
      initialFocus={initialFocus}
      dismissible={dismissible}
      panelStyle={wide ? { width: "min(900px, 100%)" } : undefined}
    >
      <div className="modal">
        <h2 id={id}>{title}</h2>
        {children}
        <div className="mrow">{actions}</div>
      </div>
    </Dialog>
  );
}
