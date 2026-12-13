import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../shared/api";
import { SearchPill, SideShell, ThemeButton, type NavItem } from "../shared/app/AppShell";
import { AuthGate, type AuthStatus } from "../shared/app/AuthGate";
import { useDownIndicator } from "../shared/app/downIndicator";
import { ErrorBoundary } from "../shared/app/ErrorBoundary";
import { ShortcutHelp, useShortcuts, type Shortcut } from "../shared/app/shortcuts";
import { Loading } from "../shared/app/Status";
import { useDocumentTitle } from "../shared/app/useDocumentTitle";
import { useHashRoute } from "../shared/app/useHashRoute";
import { useTheme } from "../shared/app/useTheme";
import { Palette, openPalette, usePaletteHotkey, type PaletteItem } from "../shared/components/Palette";
import type { EntryView, StatusEntry } from "../shared/types";
import { ActionRunner, useRunAction } from "./components/ActionRunner";
import { useDashboard, useStatus, type StatusStream } from "./hooks";
import { appMode, isMemberContext, wantsMemberHash, type MemberContext } from "./member/context";
import { Dashboard, FOCUS_FILTER_EVENT } from "./pages/Dashboard";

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

const APP_NAME = "Homelab Hub";

/** Every page in one table: the hash, the nav label, and the feature flag that hides it. Nav, palette and routing all read it. */
const PAGES = [
  { route: "dashboard", title: "Dashboard", icon: "dashboard" },
  { route: "uptime", title: "Uptime", icon: "uptime" },
  { route: "config", title: "Config", icon: "config" },
  { route: "budget", title: "Budget", icon: "budget" },
  { route: "docker", title: "Docker", icon: "docker", feature: "docker" },
  { route: "terminal", title: "Terminal", icon: "terminal", feature: "terminal" },
] as const;
type Route = (typeof PAGES)[number]["route"];
const hashOf = (r: Route) => (r === "dashboard" ? "#/" : `#/${r}`);
function visiblePages(features: Record<string, boolean | undefined> | undefined) {
  return PAGES.filter((p) => !("feature" in p) || !!features?.[p.feature]);
}
export const parseRoute = (hash: string): Route =>
  PAGES.find((p) => p.route !== "dashboard" && hash.startsWith(`#/${p.route}`))?.route ?? "dashboard";

interface FlatItem {
  name: string;
  href: string | null;
  action: string | null;
  statusId: string | null;
}
function flatItems(entries: EntryView[]): FlatItem[] {
  return entries.flatMap((e) =>
    e.kind === "group"
      ? flatItems(e.entries)
      : [{ name: e.name, href: e.href, action: e.action, statusId: e.statusId ?? null }],
  );
}

/** How many monitored services are down right now (for the tab title, the favicon and the app badge). */
export function downCount(entries: EntryView[], statuses: Map<string, StatusEntry>): number {
  return flatItems(entries).filter((i) => i.statusId && statuses.get(i.statusId)?.state === "down").length;
}

/** Asks who is looking before anything else. An older server has no such endpoint: then the app is exactly as before. */
export function App() {
  const [wantsMember, setWantsMember] = useState(wantsMemberHash);
  const ctxQuery = useQuery({
    queryKey: ["member", "context"],
    queryFn: ({ signal }) =>
      api("/api/member/context", { signal, authEvent: false })
        .then((c) => (isMemberContext(c) ? c : null))
        .catch(() => null),
    staleTime: Infinity,
    retry: false,
  });
  const ctx: MemberContext | null | undefined = ctxQuery.isPending ? undefined : (ctxQuery.data ?? null);
  const { refetch } = ctxQuery;
  const loadCtx = useCallback(() => void refetch(), [refetch]);
  useEffect(() => {
    const h = () => setWantsMember(wantsMemberHash());
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);

  if (ctx === undefined) return <Loading block />;
  if (ctx && appMode(ctx, wantsMember) === "member") {
    return (
      <ErrorBoundary label="the Ledger">
        <Suspense fallback={<Loading block />}>
          <MemberApp ctx={ctx} reload={loadCtx} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  return (
    <AuthGate
      needsLogin={(a) => a.mode === "all" && !a.authenticated}
      loginExtra={
        ctx && (
          <p className="sub" style={{ textAlign: "center", marginTop: 14 }}>
            <a href="#/member">Member sign-in</a>
          </p>
        )
      }
    >
      {({ auth, onUnauthorized, onLogout }) => (
        <Shell auth={auth} onUnauthorized={onUnauthorized} onLogout={onLogout} />
      )}
    </AuthGate>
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
  const [route, goHash] = useHashRoute(parseRoute);
  const go = useCallback((r: Route) => goHash(hashOf(r)), [goHash]);
  const [theme, cycleTheme] = useTheme();
  const dash = useDashboard();
  const status = useStatus();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [help, setHelp] = useState(false);

  const down = dash.data
    ? downCount(
        dash.data.groups.flatMap((g) => g.entries),
        status.map,
      )
    : 0;
  const page = PAGES.find((p) => p.route === route)?.title ?? null;
  useDocumentTitle(page, APP_NAME, down > 0 ? `(${down} down) ` : "");
  useDownIndicator(down);

  // On the Terminal page Ctrl+K belongs to the shell (readline: delete to end of line); the Search button still works.
  usePaletteHotkey(
    useCallback(() => {
      if (route !== "terminal") setPaletteOpen((o) => !o);
    }, [route]),
  );
  useEffect(() => {
    const h = () => setPaletteOpen(true);
    window.addEventListener("hub:open-palette", h);
    return () => window.removeEventListener("hub:open-palette", h);
  }, []);

  const focusFilter = useCallback(() => {
    if (route !== "dashboard") go("dashboard");
    // The dashboard may still be mounting after the route change: ask a moment later.
    window.setTimeout(() => window.dispatchEvent(new Event(FOCUS_FILTER_EVENT)), route === "dashboard" ? 0 : 80);
  }, [route, go]);
  const features = dash.data?.features;
  const refresh = status.refresh;
  const shortcuts: Shortcut[] = useMemo(
    () => [
      { keys: "?", label: "Show these shortcuts", run: () => setHelp(true) },
      { keys: "g d", label: "Go to the dashboard", run: () => go("dashboard") },
      { keys: "g u", label: "Go to Uptime", run: () => go("uptime") },
      { keys: "g c", label: "Go to Config", run: () => go("config") },
      { keys: "g b", label: "Go to Budget", run: () => go("budget") },
      ...(features?.docker ? [{ keys: "g k", label: "Go to Docker", run: () => go("docker") }] : []),
      { keys: "/", label: "Filter services", run: focusFilter },
      { keys: "r", label: "Recheck every service", run: refresh },
    ],
    [go, focusFilter, refresh, features],
  );
  // The terminal owns every key while it is open.
  useShortcuts(shortcuts, route !== "terminal");

  const nav: NavItem[] = [
    ...visiblePages(features).map((p) => ({
      href: hashOf(p.route),
      label: p.title,
      icon: p.icon,
      current: route === p.route,
      badge: p.route === "dashboard" && down > 0 ? down : null,
      title: p.route === "dashboard" && down > 0 ? `${down} service${down === 1 ? "" : "s"} down` : undefined,
    })),
    ...(dash.data?.docsUrl
      ? [
          {
            href: dash.data.docsUrl,
            label: "Docs",
            icon: "docs" as const,
            title: "Docs (its own app, on the Docs LXC)",
          },
        ]
      : []),
  ];
  const signOut = auth.mode !== "none" && auth.authenticated ? onLogout : null;
  const frame = (children: ReactNode, opts?: { body?: string; main?: string }) => (
    <SideShell
      brandName={APP_NAME}
      brandSub={dash.data?.title && dash.data.title !== APP_NAME ? dash.data.title : "Internal"}
      nav={nav}
      railKey="hub-rail"
      bodyClassName={opts?.body}
      mainClassName={opts?.main}
      user={signOut ? { name: "Admin", role: "Signed in", onSignOut: signOut } : null}
      top={
        <>
          <SearchPill label="Search services, actions and pages" onOpen={openPalette} />
          <span className="grow" />
          <LivePill state={status.state} />
          <ThemeButton theme={theme} onCycle={cycleTheme} />
        </>
      }
    >
      {children}
    </SideShell>
  );

  return (
    <ActionRunner onDone={refresh}>
      <Content
        route={route}
        go={go}
        frame={frame}
        dash={dash}
        status={status}
        onUnauthorized={onUnauthorized}
        cycleTheme={cycleTheme}
        onLogout={auth.mode !== "none" && auth.authenticated ? onLogout : null}
        palette={{ open: paletteOpen, setOpen: setPaletteOpen }}
        onHelp={() => setHelp(true)}
      />
      {help && <ShortcutHelp list={shortcuts} onClose={() => setHelp(false)} />}
    </ActionRunner>
  );
}

function Content({
  route,
  go,
  frame,
  dash,
  status,
  onUnauthorized,
  palette,
  cycleTheme,
  onLogout,
  onHelp,
}: {
  route: Route;
  go: (r: Route) => void;
  frame: (children: ReactNode, opts?: { body?: string; main?: string }) => ReactNode;
  dash: ReturnType<typeof useDashboard>;
  status: StatusStream;
  onUnauthorized: () => void;
  palette: { open: boolean; setOpen: (b: boolean) => void };
  cycleTheme: () => void;
  onLogout: (() => void) | null;
  onHelp: () => void;
}) {
  const run = useRunAction();
  const view = dash.data;
  const refresh = status.refresh;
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
    const commands: PaletteItem[] = [
      { group: "Commands", title: "Recheck every service", hint: "r", keywords: "refresh status", run: refresh },
      {
        group: "Commands",
        title: "Change theme",
        hint: "Dark · Light · System",
        keywords: "dark light",
        run: cycleTheme,
      },
      { group: "Commands", title: "Keyboard shortcuts", hint: "?", keywords: "help keys", run: onHelp },
      ...(onLogout ? [{ group: "Commands", title: "Sign out", hint: "", keywords: "logout", run: onLogout }] : []),
    ];
    if (!view) return [...pages, ...commands];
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
    return [...pages, ...services, ...actions, ...commands];
  }, [view, go, run, refresh, cycleTheme, onHelp, onLogout]);

  const paletteEl = <Palette items={items} open={palette.open} onClose={() => palette.setOpen(false)} scope="hub" />;
  /** Each lazy page has its own error boundary: a failed chunk or a render error never blanks the shell. */
  const page = (label: string, fallback: string, el: ReactNode) => (
    <ErrorBoundary key={route} label={label} inline>
      <Suspense fallback={<Loading>{fallback}</Loading>}>{el}</Suspense>
    </ErrorBoundary>
  );

  if (route === "terminal") {
    // Its own layout: the terminal fills the remaining height instead of sitting in the padded page flow.
    return (
      <>
        {frame(page("the Terminal", "Loading the terminal…", <TerminalPage onUnauthorized={onUnauthorized} />), {
          body: "term-body",
        })}
        {paletteEl}
      </>
    );
  }
  return (
    <>
      {frame(
        <div className="page">
          {route === "config" &&
            page(
              "the Config page",
              "Loading the editor…",
              <ConfigPage onUnauthorized={onUnauthorized} onSaved={dash.reload} />,
            )}
          {route === "budget" &&
            page("the Budget page", "Loading the budget…", <BudgetPage onUnauthorized={onUnauthorized} />)}
          {route === "docker" &&
            page("the Docker page", "Loading Docker…", <DockerPage onUnauthorized={onUnauthorized} />)}
          {route === "uptime" &&
            (view ? (
              page(
                "the Uptime page",
                "Loading uptime…",
                <UptimePage view={view} statuses={status.map} onUnauthorized={onUnauthorized} />,
              )
            ) : (
              <Loading />
            ))}
          {route === "dashboard" &&
            (dash.error && !view ? (
              <div className="banner bad" role="alert">
                {dash.error}{" "}
                <button className="btn sm" onClick={dash.reload}>
                  Try again
                </button>
              </div>
            ) : !view ? (
              <Loading>Loading the dashboard…</Loading>
            ) : (
              <ErrorBoundary label="the dashboard" inline>
                <Dashboard
                  view={view}
                  status={status}
                  gotoConfig={() => go("config")}
                  gotoUptime={() => go("uptime")}
                />
              </ErrorBoundary>
            ))}
        </div>,
      )}
      {paletteEl}
    </>
  );
}

/** The live connection in the top bar: Live, or what is wrong with it. */
function LivePill({ state }: { state: StatusStream["state"] }) {
  const ok = state === "live";
  const text =
    state === "live"
      ? "Live · LAN + Tailscale"
      : state === "connecting"
        ? "Connecting…"
        : state === "signed-out"
          ? "Signed out"
          : "Reconnecting…";
  return (
    <span
      className={"scope live-pill" + (ok ? "" : " warn")}
      title="This app is only reachable from your LAN and Tailscale"
    >
      <span className="live-dot" aria-hidden="true" />
      <span className="live-txt">{text}</span>
    </span>
  );
}
