import { useId, type RefObject } from "react";
import { Icon, type IconName } from "../../shared/app/icons";
import { Dialog, type DialogVariant } from "../../shared/components/Dialog";

/**
 * A titled dialog with a sticky button row, on the shared native <dialog> (focus trap, Escape closes only the top one,
 * focus returns to the opener). On phones it is a bottom sheet (the "sheet" variant). An optional round icon sits above
 * the title of a confirmation. Lives here (not in ConfigPage) so pages that use it do not pull in CodeMirror.
 */
export function Modal({
  title,
  children,
  actions,
  onClose,
  wide,
  className,
  variant = "sheet",
  role,
  initialFocus,
  dismissible,
  icon,
  tone,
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
  icon?: IconName;
  tone?: "accent" | "warn" | "bad";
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
        {icon && (
          <span className={"modal-ico" + (tone && tone !== "accent" ? " " + tone : "")} aria-hidden="true">
            <Icon name={icon} size={22} />
          </span>
        )}
        <h2 id={id}>{title}</h2>
        {children}
        <div className="mrow">{actions}</div>
      </div>
    </Dialog>
  );
}
