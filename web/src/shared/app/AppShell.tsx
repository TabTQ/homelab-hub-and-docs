import type { ReactNode } from "react";
import { themeLabel, type ThemeChoice } from "../theme";

export interface NavItem {
  href: string;
  label: string;
  current?: boolean;
  /** Extra line for the tooltip (e.g. "Back to the Homelab Hub"). */
  title?: string;
  /** A small count after the label (e.g. services down). */
  badge?: string | number | null;
}

/**
 * The app header of the hub and of Docs: brand, a semantic main nav (a list of links, the current one with
 * aria-current="page") and an actions slot. The class names are props so each app keeps its current look until the
 * restyle turns this into a sidebar.
 */
export function AppHeader({
  brand,
  nav,
  actions,
  className = "top",
  navClassName = "nav",
  before,
}: {
  brand: ReactNode;
  nav: NavItem[];
  actions?: ReactNode;
  className?: string;
  navClassName?: string;
  /** Rendered before the brand (the Docs page-tree toggle on phones). */
  before?: ReactNode;
}) {
  return (
    <header className={`app-header ${className}`}>
      {before}
      {brand}
      <nav className={navClassName} aria-label="Main">
        <ul className="nav-list">
          {nav.map((n) => (
            <li key={n.href + n.label}>
              <a href={n.href} aria-current={n.current ? "page" : undefined} title={n.title}>
                {n.label}
                {n.badge != null && n.badge !== "" && n.badge !== 0 && <span className="nav-badge">{n.badge}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {actions}
    </header>
  );
}

/** Skip link, header region and the main landmark. `wrapHeader` keeps the hub's centred header row. */
export function AppShell({
  header,
  children,
  mainClassName,
  wrapHeader = true,
}: {
  header: ReactNode;
  children: ReactNode;
  mainClassName?: string;
  wrapHeader?: boolean;
}) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main" onClick={skipToMain}>
        Skip to content
      </a>
      {wrapHeader ? <div className="wrap app-header-wrap">{header}</div> : header}
      <main id="main" className={mainClassName ? `app-main ${mainClassName}` : "app-main"} tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

/** The skip link must not change the hash: the hash is the router. */
function skipToMain(e: React.MouseEvent) {
  e.preventDefault();
  document.getElementById("main")?.focus();
}

/** The theme button. Its accessible name is its visible text ("Theme: Stone"); the tooltip says what it does. */
export function ThemeButton({ theme, onCycle, small }: { theme: ThemeChoice; onCycle: () => void; small?: boolean }) {
  return (
    <button className={small ? "btn sm" : "btn"} onClick={onCycle} title="Change the colour theme">
      Theme: {themeLabel(theme)}
    </button>
  );
}
