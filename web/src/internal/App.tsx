import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../shared/api";
import { Palette, openPalette, usePaletteHotkey, type PaletteItem } from "../shared/components/Palette";
import { applyTheme, loadTheme, nextTheme, themeLabel, type ThemeChoice } from "../shared/theme";
import { Crest } from "../shared/components/Crest";
import { ActionRunner, useRunAction } from "./components/ActionRunner";
import { useDashboard, useStatus } from "./hooks";
import { Dashboard } from "./pages/Dashboard";
import { Login } from "../shared/components/Login";
import type { EntryView } from "../shared/types";
import { appMode, isMemberContext, wantsMemberHash, type MemberContext } from "./member/context";

// The YAML editor (CodeMirror) is the heaviest part of the app and only one page needs it.
const ConfigPage = lazy(() => import("./pages/ConfigPage"));
// The Budget page is only fetched when opened, so it costs nothing on the dashboard.
const BudgetPage = lazy(() => import("./pages/BudgetPage"));
// The Terminal page carries xterm.js; it is only downloaded when the page is opened.
const TerminalPage = lazy(() => import("./pages/TerminalPage"));
// The Docker page is fetched only when opened, and its stack editor (CodeMirror) only when a stack is edited.
const DockerPage = lazy(() => import("./pages/DockerPage"));
// Uptime history: small, but nobody needs it on the first paint.
const UptimePage = lazy(() => import("./pages/UptimePage"));
// Member mode (a person with a Ledger login) is its own chunk, so the admin never downloads it and a member never downloads the admin pages.
const MemberApp = lazy(() => import("./member/MemberApp"));

/** Every page in one table: the hash, the nav label, and the feature flag that hides it. Nav, palette and routing all read it. */
const PAGES = [
  { route: "dashboard", title: "Dashboard" },
  { route: "uptime", title: "Uptime" },
  { route: "config", title: "Config" },
  { route: "budget", title: "Budget" },
  { route: "docker", title: "Docker", feature: "docker" },
  { route: "terminal", title: "Terminal", feature: "terminal" },
] as const;
type Route = (typeof PAGES)[number]["route"];
const hashOf = (r: Route) => (r === "dashboard" ? "#/" : `#/${r}`);
function visiblePages(features: Record<string, boolean | undefined> | undefined) {
  return PAGES.filter((p) => !("feature" in p) || !!features?.[p.feature]);
}
interface AuthStatus {
  authenticated: boolean;
  mode: "all" | "edit" | "none";
  passwordConfigured: boolean;
}

function useRoute(): [Route, (r: Route) => void] {
  const parse = (): Route =>
    PAGES.find((p) => p.route !== "dashboard" && location.hash.startsWith(`#/${p.route}`))?.route ?? "dashboard";
  const [route, setRoute] = useState<Route>(parse);
  useEffect(() => {
    const h = () => setRoute(parse());
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  return [
    route,
    (r) => {
      location.hash = hashOf(r);
    },
  ];
}

function flatItems(entries: EntryView[]): { name: string; href: string | null; action: string | null }[] {
  return entries.flatMap((e) =>
    e.kind === "group" ? flatItems(e.entries) : [{ name: e.name, href: e.href, action: e.action }],
  );
}

/** Asks who is looking before anything else. An older server has no such endpoint: then the app is exactly as before. */
export function App() {
  const [ctx, setCtx] = useState<MemberContext | null | undefined>(undefined);
  const [wantsMember, setWantsMember] = useState(wantsMemberHash);
  const loadCtx = useCallback(() => {
    api("/api/member/context")
      .then((c) => setCtx(isMemberContext(c) ? c : null))
      .catch(() => setCtx(null));
  }, []);
  useEffect(loadCtx, [loadCtx]);
  useEffect(() => {
    const h = () => setWantsMember(wantsMemberHash());
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);

  if (ctx === undefined)
    return (
      <div className="wrap">
        <p className="sub" style={{ marginTop: 40 }}>
          Loading…
        </p>
      </div>
    );
  if (ctx && appMode(ctx, wantsMember) === "member") {
    return (
      <Suspense
        fallback={
          <div className="wrap">
            <p className="sub" style={{ marginTop: 40 }}>
              Loading…
            </p>
          </div>
        }
      >
        <MemberApp ctx={ctx} reload={loadCtx} />
      </Suspense>
    );
  }
  return <AdminApp memberLink={!!ctx} />;
}

function AdminApp({ memberLink }: { memberLink: boolean }) {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [forceLogin, setForceLogin] = useState(false);
  const [offline, setOffline] = useState<string | null>(null);

  const loadAuth = useCallback(() => {
    api<AuthStatus>("/api/auth/status")
      .then((a) => {
        setAuth(a);
        setOffline(null);
      })
      .catch((e) => setOffline(e.message));
  }, []);
  useEffect(loadAuth, [loadAuth]);

  if (offline)
    return (
      <div className="wrap">
        <div className="login" role="alert">
          <h2>Cannot reach the server</h2>
          <p className="sub">{offline}</p>
          <button className="btn" onClick={loadAuth}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!auth)
    return (
      <div className="wrap">
        <p className="sub" style={{ marginTop: 40 }}>
          Loading…
        </p>
      </div>
    );

  const needsLogin = forceLogin || (auth.mode === "all" && !auth.authenticated);
  if (needsLogin) {
    return (
      <>
        <Login
          passwordConfigured={auth.passwordConfigured}
          onLoggedIn={() => {
            setForceLogin(false);
            loadAuth();
          }}
        />
        {memberLink && (
          <p className="sub" style={{ textAlign: "center", marginTop: 14 }}>
            <a href="#/member">Member sign-in</a>
          </p>
        )}
      </>
    );
  }
  const onUnauthorized = () => {
    setAuth({ ...auth, authenticated: false });
    if (auth.mode !== "none") setForceLogin(true);
  };
  return (
    <Shell
      auth={auth}
      onUnauthorized={onUnauthorized}
      onLogout={() =>
        api("/api/auth/logout", { method: "POST" }).finally(() => {
          setForceLogin(false);
          loadAuth();
        })
      }
    />
  );
}

function Shell({
  auth,
  onUnauthorized,
  onLogout,
}: {
  auth: AuthStatus;
  onUnauthorized: () => void;
  onLogout: () => void;
}) {
  const [route, go] = useRoute();
  const [theme, setTheme] = useState<ThemeChoice>(loadTheme);
  useEffect(() => applyTheme(theme), [theme]);
  const dash = useDashboard(onUnauthorized);
  const status = useStatus();
  const [paletteOpen, setPaletteOpen] = useState(false);

  // On the Terminal page Ctrl+K belongs to the shell (readline: delete to end of line); the Search button still works.
  usePaletteHotkey(
    useCallback(() => {
      if (route !== "terminal") setPaletteOpen((o) => !o);
    }, [route]),
  );
  useEffect(() => {
    const h = () => {
      setPaletteOpen(true);
    };
    window.addEventListener("hub:open-palette", h);
    return () => window.removeEventListener("hub:open-palette", h);
  }, [route]);

  const header = (
    <div className="wrap">
      <header className="top">
        <div className="brand">
          <Crest className="crest" />
          Homelab Hub
        </div>
        <nav className="nav" aria-label="Main">
          {visiblePages(dash.data?.features).map((p) => (
            <a key={p.route} href={hashOf(p.route)} aria-current={route === p.route ? "page" : undefined}>
              {p.title}
            </a>
          ))}
          {dash.data?.docsUrl && (
            <a href={dash.data.docsUrl} title="Docs (its own app, on the Docs LXC)">
              Docs
            </a>
          )}
        </nav>
        <span className="grow" />
        <span className="scope" title="This app is only reachable from your LAN and Tailscale">
          <b>●</b> Internal · LAN + Tailscale
        </span>
        <button className="btn" onClick={() => setTheme(nextTheme(theme))} aria-label="Change theme">
          Theme: {themeLabel(theme)}
        </button>
        {auth.mode !== "none" && auth.authenticated && (
          <button className="btn" onClick={onLogout}>
            Sign out
          </button>
        )}
        <button className="kbd-search" onClick={openPalette} aria-label="Search">
          <span>Search services and actions</span>
          <kbd>Ctrl K</kbd>
        </button>
      </header>
    </div>
  );

  return (
    <ActionRunner onDone={status.refresh}>
      <Content
        route={route}
        go={go}
        header={header}
        dash={dash}
        status={status}
        onUnauthorized={onUnauthorized}
        palette={{ open: paletteOpen, setOpen: setPaletteOpen }}
      />
    </ActionRunner>
  );
}

function Content({
  route,
  go,
  header,
  dash,
  status,
  onUnauthorized,
  palette,
}: {
  route: Route;
  go: (r: Route) => void;
  header: React.ReactNode;
  dash: ReturnType<typeof useDashboard>;
  status: ReturnType<typeof useStatus>;
  onUnauthorized: () => void;
  palette: { open: boolean; setOpen: (b: boolean) => void };
}) {
  const run = useRunAction();
  const view = dash.data;
  const items: PaletteItem[] = useMemo(() => {
    const pages: PaletteItem[] = visiblePages(view?.features).map((p) => ({
      group: "Pages",
      title: p.title,
      hint: "Go to",
      run: () => go(p.route),
    }));
    if (view?.docsUrl)
      pages.push({
        group: "Pages",
        title: "Open Docs",
        hint: view.docsUrl,
        run: () => {
          location.href = view.docsUrl!;
        },
      });
    if (!view) return pages;
    const services = flatItems(view.groups.flatMap((g) => g.entries))
      .filter((i) => !i.action && i.href)
      .map((i) => ({
        group: "Services",
        title: i.name,
        hint: i.href ?? "",
        run: () => {
          window.open(i.href!, "_blank", "noopener,noreferrer");
        },
      }));
    const actions = view.actions.map((a) => ({ group: "Actions", title: a.label, hint: a.type, run: () => run(a.id) }));
    return [...pages, ...services, ...actions];
  }, [view, go, run]);

  if (route === "terminal") {
    // Its own layout: the terminal fills the remaining height instead of sitting in the padded page flow.
    return (
      <>
        {header}
        <Suspense
          fallback={
            <div className="wrap">
              <p className="sub">Loading the terminal…</p>
            </div>
          }
        >
          <TerminalPage onUnauthorized={onUnauthorized} />
        </Suspense>
        <Palette items={items} open={palette.open} onClose={() => palette.setOpen(false)} />
      </>
    );
  }
  return (
    <>
      {header}
      <div className="wrap" style={{ paddingBottom: 80 }}>
        {route === "config" && (
          <Suspense fallback={<p className="sub">Loading the editor…</p>}>
            <ConfigPage onUnauthorized={onUnauthorized} onSaved={dash.reload} />
          </Suspense>
        )}
        {route === "budget" && (
          <Suspense fallback={<p className="sub">Loading the budget…</p>}>
            <BudgetPage onUnauthorized={onUnauthorized} />
          </Suspense>
        )}
        {route === "docker" && (
          <Suspense fallback={<p className="sub">Loading Docker…</p>}>
            <DockerPage onUnauthorized={onUnauthorized} />
          </Suspense>
        )}
        {route === "uptime" &&
          (view ? (
            <Suspense fallback={<p className="sub">Loading uptime…</p>}>
              <UptimePage view={view} statuses={status.map} onUnauthorized={onUnauthorized} />
            </Suspense>
          ) : (
            <p className="sub">Loading…</p>
          ))}
        {route === "dashboard" &&
          (dash.error ? (
            <div className="banner bad" role="alert">
              {dash.error}
            </div>
          ) : !view ? (
            <p className="sub">Loading the dashboard…</p>
          ) : (
            <Dashboard
              view={view}
              statuses={status.map}
              live={status.live}
              refresh={status.refresh}
              gotoConfig={() => go("config")}
            />
          ))}
      </div>
      <Palette items={items} open={palette.open} onClose={() => palette.setOpen(false)} />
    </>
  );
}
