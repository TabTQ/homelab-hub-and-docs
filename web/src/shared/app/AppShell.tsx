import { useCallback, useState, type ReactNode } from "react";
import { Dialog } from "../components/Dialog";
import { themeLabel, type ThemeChoice } from "../theme";
import { Icon, Logo, type IconName } from "./icons";

export interface NavItem {
  href: string;
  label: string;
  current?: boolean;
  /** Extra line for the tooltip (e.g. "Back to the Homelab Hub"). */
  title?: string;
  /** A small count after the label (e.g. services down). */
  badge?: string | number | null;
  icon?: IconName;
}

/** How many nav items the phone tab bar shows before the rest go under More. */
export const TAB_BAR_ITEMS = 4;

const hasBadge = (b: NavItem["badge"]) => b != null && b !== "" && b !== 0;

/**
 * A plain horizontal app header: brand, a semantic main nav (a list of links, the current one with
 * aria-current="page") and an actions slot. Used where a page brings its own full-width layout (the portfolio editor in
 * Docs); everything else uses SideShell.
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
  /** Rendered before the brand. */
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
                {n.icon && <Icon name={n.icon} />}
                {n.label}
                {hasBadge(n.badge) && <span className="nav-badge">{n.badge}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {actions}
    </header>
  );
}

function readRail(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

/**
 * The Fjord app frame of the hub and of Docs: a left sidebar (brand, main nav, collapse button, who is signed in) that
 * collapses to an icon rail (the choice is remembered), a top bar, and the main landmark. Below 760px the sidebar is a
 * bottom tab bar: the first four links, then More for the rest and for signing out.
 */
export function SideShell({
  brandName,
  brandSub,
  nav,
  top,
  children,
  user,
  railKey,
  mainClassName,
  bodyClassName,
}: {
  brandName: string;
  brandSub?: string;
  nav: NavItem[];
  /** The top bar's contents (search, live state, theme). */
  top: ReactNode;
  children: ReactNode;
  /** Who is signed in, and how to sign out; null when the app has no sign-in. */
  user?: { name: string; role: string; onSignOut: () => void } | null;
  /** localStorage key for the collapsed state. */
  railKey: string;
  mainClassName?: string;
  /** Extra class on the body column (the Terminal fills the height). */
  bodyClassName?: string;
}) {
  const [rail, setRail] = useState(() => readRail(railKey));
  const [more, setMore] = useState(false);
  const toggle = useCallback(() => {
    setRail((r) => {
      try {
        localStorage.setItem(railKey, r ? "0" : "1");
      } catch {
        /* private window: not remembered */
      }
      return !r;
    });
  }, [railKey]);
  const extra = nav.slice(TAB_BAR_ITEMS);
  const showMore = extra.length > 0 || !!user;
  const moreCurrent = extra.some((n) => n.current);
  return (
    <div className={"app-shell side-shell" + (rail ? " rail" : "")}>
      <a className="skip-link" href="#main" onClick={skipToMain}>
        Skip to content
      </a>
      <aside className="side" aria-label="App menu">
        <div className="side-brand">
          <Logo />
          <div className="side-brand-txt">
            <strong>{brandName}</strong>
            {brandSub && <span>{brandSub}</span>}
          </div>
        </div>
        <nav className="side-nav" aria-label="Main">
          <ul className="nav-list">
            {nav.map((n, i) => (
              <li key={n.href + n.label} className={i >= TAB_BAR_ITEMS ? "nav-extra" : undefined}>
                <a
                  href={n.href}
                  aria-current={n.current ? "page" : undefined}
                  title={rail ? (n.title ?? n.label) : n.title}
                >
                  <Icon name={n.icon ?? "dashboard"} />
                  <span className="nav-label">{n.label}</span>
                  {hasBadge(n.badge) && <span className="nav-badge">{n.badge}</span>}
                </a>
              </li>
            ))}
            {showMore && (
              <li className="nav-more">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-current={moreCurrent ? "page" : undefined}
                  onClick={() => setMore(true)}
                >
                  <Icon name="more" />
                  <span className="nav-label">More</span>
                </button>
              </li>
            )}
          </ul>
        </nav>
        <div className="side-spacer" />
        <button type="button" className="side-collapse" aria-expanded={!rail} onClick={toggle}>
          <Icon name={rail ? "forward" : "back"} />
          <span className="nav-label">{rail ? "Expand menu" : "Collapse menu"}</span>
        </button>
        {user && (
          <div className="side-user">
            <span className="avatar" aria-hidden="true">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="side-user-txt">
              <span>{user.name}</span>
              <small>{user.role}</small>
            </span>
            <button type="button" className="iconbtn sm side-signout" onClick={user.onSignOut} title="Sign out">
              <Icon name="signout" />
              <span className="sr">Sign out</span>
            </button>
          </div>
        )}
      </aside>
      <div className={bodyClassName ? `app-body ${bodyClassName}` : "app-body"}>
        <header className="topbar">{top}</header>
        <main id="main" className={mainClassName ? `app-main ${mainClassName}` : "app-main"} tabIndex={-1}>
          {children}
        </main>
      </div>
      {more && (
        <Dialog title="More" variant="sheet" onClose={() => setMore(false)} panelClassName="dialog more-sheet">
          <div className="modal">
            <h2>More</h2>
            <ul className="more-list">
              {extra.map((n) => (
                <li key={n.href + n.label}>
                  <a href={n.href} aria-current={n.current ? "page" : undefined} onClick={() => setMore(false)}>
                    <Icon name={n.icon ?? "dashboard"} />
                    {n.label}
                  </a>
                </li>
              ))}
              {user && (
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setMore(false);
                      user.onSignOut();
                    }}
                  >
                    <Icon name="signout" />
                    Sign out
                  </button>
                </li>
              )}
            </ul>
            <div className="mrow">
              <button className="btn" onClick={() => setMore(false)}>
                Close
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** Skip link, header region and the main landmark, for pages with a plain top header (the portfolio editor). */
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

/** The search pill of the top bar: opens the Ctrl+K palette. */
export function SearchPill({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button type="button" className="kbd-search" onClick={onOpen} aria-keyshortcuts="Control+K">
      <Icon name="search" />
      <span>{label}</span>
      <kbd>Ctrl K</kbd>
    </button>
  );
}

const THEME_ICON: Record<ThemeChoice, IconName> = { dark: "moon", light: "sun", system: "auto" };

/**
 * The theme button. Its accessible name contains its visible text ("Theme: Dark", "Theme:" only for screen readers);
 * the tooltip says what it does. On narrow screens the word is visually hidden and only the icon shows.
 */
export function ThemeButton({ theme, onCycle, small }: { theme: ThemeChoice; onCycle: () => void; small?: boolean }) {
  return (
    <button
      type="button"
      className={"btn theme-btn" + (small ? " sm" : "")}
      onClick={onCycle}
      title="Change the colour theme"
    >
      <Icon name={THEME_ICON[theme]} />
      <span className="theme-lbl">
        <span className="sr">Theme: </span>
        {themeLabel(theme)}
      </span>
    </button>
  );
}
