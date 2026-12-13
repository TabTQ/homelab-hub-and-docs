import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../shared/api";
import { AppHeader, ThemeButton } from "../shared/app/AppShell";
import { AuthGate, type AuthStatus } from "../shared/app/AuthGate";
import { ErrorBoundary } from "../shared/app/ErrorBoundary";
import { Loading } from "../shared/app/Status";
import { useDocumentTitle } from "../shared/app/useDocumentTitle";
import { useHashRoute } from "../shared/app/useHashRoute";
import { useTheme } from "../shared/app/useTheme";
import { Palette, openPalette, usePaletteHotkey, type PaletteItem } from "../shared/components/Palette";
import { useToast } from "../shared/components/Toast";
import { Crest } from "../shared/components/Crest";
import { qk } from "../shared/query";
import { A, go, loadTree, when, type DocsConfig } from "./docsApi";
import { githubGate, isBusyState, statusText, type GithubStatus } from "./githubUi";
import { DeleteDialog, MoveDialog, NewPageDialog, RenameDialog } from "./Dialogs";
import { PageView } from "./PageView";
import { Trash } from "./Trash";
import { Tree, type TreeAction } from "./Tree";
import type { TreeItem } from "./treeModel";

// The editor (TipTap, and Mermaid on demand) and the history view are lazy chunks: reading a page never loads them.
const Editor = lazy(() => import("./Editor"));
const History = lazy(() => import("./History"));
// The portfolio editor (moved here from the hub) is only fetched when #/portfolio is opened.
const PortfolioAdmin = lazy(() =>
  import("../shared/portfolio/PortfolioAdmin").then((m) => ({ default: m.PortfolioAdmin })),
);

type Route =
  | { name: "home" }
  | { name: "portfolio" }
  | { name: "page" | "edit" | "history" | "publish"; id: number }
  | { name: "trash" };

interface RouteInfo {
  enabled: boolean;
  dryRun: boolean;
  configError: string | null;
  hosts: { host: string; state: "pending" | "live" | "error" | "planned"; message: string }[];
}
interface PublishInfo {
  upToDate: boolean;
  lastError: string | null;
}

export function parseRoute(hash: string): Route {
  const m = /^#\/p\/(\d+)(?:\/(edit|history|publish))?$/.exec(hash);
  if (m) return { name: (m[2] as "edit" | "history" | "publish" | undefined) ?? "page", id: Number(m[1]) };
  if (hash.startsWith("#/trash")) return { name: "trash" };
  if (hash.startsWith("#/portfolio")) return { name: "portfolio" };
  return { name: "home" };
}

export function App() {
  return (
    <AuthGate brand="Docs" hashVariable="DOCS_PASSWORD_HASH" needsLogin={(a) => a.mode !== "none" && !a.authenticated}>
      {({ auth, onUnauthorized, onLogout }) => (
        <Shell auth={auth} onUnauthorized={onUnauthorized} onLogout={onLogout} />
      )}
    </AuthGate>
  );
}

export type Pending =
  | { kind: "new"; parentId: number | null; afterId: number | null; pageKind: "rich" | "webapp" }
  | { kind: "move" | "delete" | "rename"; item: TreeItem };

const nothing = () => null;

function Shell({
  auth,
  onUnauthorized,
  onLogout,
}: {
  auth: AuthStatus;
  onUnauthorized: () => void;
  onLogout: () => void;
}) {
  const [route] = useHashRoute(parseRoute);
  const toast = useToast();
  const qc = useQueryClient();
  const [theme, cycleTheme] = useTheme();
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);

  const fail = useCallback(
    (e: any) => {
      if (e?.status === 401) onUnauthorized();
      else toast.error(e?.message ?? String(e));
    },
    [onUnauthorized, toast],
  );

  // ---- data: the page tree and the status lines of the header. A failed status read hides its line (it says nothing
  // about the page you are on); a failed tree read is shown. ----
  const treeQ = useQuery({ queryKey: qk.docsTree, queryFn: () => loadTree() });
  const items: TreeItem[] | null = treeQ.data ?? null;
  const treeError = treeQ.error;
  useEffect(() => {
    if (treeError) fail(treeError);
  }, [treeError, fail]);
  const configQ = useQuery({
    queryKey: qk.docsConfig,
    queryFn: ({ signal }) => api<DocsConfig>(`${A}/config`, { signal }),
    staleTime: 60_000,
  });
  const config = configQ.data ?? null;
  const configError = configQ.error;
  useEffect(() => {
    if (configError) fail(configError);
  }, [configError, fail]);
  const publishInfo =
    useQuery({
      queryKey: qk.docsPublishStatus,
      queryFn: ({ signal }) => api<PublishInfo>(`${A}/publish-status`, { signal }).catch(nothing),
    }).data ?? null;
  const portfolioInfo =
    useQuery({
      queryKey: qk.portfolioPublish,
      queryFn: ({ signal }) => api<PublishInfo>("/api/admin/portfolio/publish-status", { signal }).catch(nothing),
    }).data ?? null;
  const portfolioUrl =
    useQuery({
      queryKey: qk.portfolioConfig,
      queryFn: ({ signal }) =>
        api<{ publicUrl: string }>("/api/admin/portfolio/config", { signal }).then(
          (c) => c.publicUrl,
          () => "",
        ),
      staleTime: 60_000,
    }).data ?? "";
  // Cloudflare routes settle a few seconds after a publish: keep looking while one is pending or failed.
  const routeInfo =
    useQuery({
      queryKey: qk.docsRoutes,
      queryFn: ({ signal }) => api<RouteInfo>(`${A}/routes`, { signal }).catch(nothing),
      refetchInterval: (q) => {
        const r = q.state.data;
        return r?.enabled && r.hosts.some((h) => h.state !== "live") ? 5000 : false;
      },
    }).data ?? null;
  const retryRoutes = () =>
    api<RouteInfo>(`${A}/routes/retry`, { method: "POST" })
      .then((r) => qc.setQueryData(qk.docsRoutes, r))
      .catch(fail);
  // GitHub Pages state: read on load and after every action, and every 5 s while an update is under way.
  const ghEnabled = githubGate(config);
  const ghStatus =
    useQuery({
      queryKey: qk.docsGithub,
      queryFn: ({ signal }) => api<GithubStatus>(`${A}/github/status`, { signal }).catch(nothing),
      enabled: ghEnabled,
      refetchInterval: (q) => (isBusyState(q.state.data?.state) ? 5000 : false),
    }).data ?? null;
  const retryGh = () =>
    api<GithubStatus>(`${A}/github/retry`, { method: "POST" })
      .then((g) => qc.setQueryData(qk.docsGithub, g))
      .catch(fail);
  const ghText = ghEnabled ? statusText(ghStatus, (iso) => when(iso)) : null;
  /** After any change: the tree and every status line are read again. */
  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["docs"] });
    void qc.invalidateQueries({ queryKey: qk.portfolioPublish });
  }, [qc]);
  useEffect(() => setDrawer(false), [route]);

  const currentId = "id" in route ? route.id : null;
  const pageTitle =
    route.name === "portfolio"
      ? "Portfolio"
      : route.name === "trash"
        ? "Trash"
        : currentId != null
          ? (items?.find((i) => i.id === currentId)?.title ?? null)
          : null;
  const titleSuffix =
    route.name === "edit"
      ? " (editing)"
      : route.name === "history"
        ? " (history)"
        : route.name === "publish"
          ? " (publishing)"
          : "";
  useDocumentTitle(pageTitle ? pageTitle + titleSuffix : null, "Docs");

  // On the Portfolio page Ctrl+K belongs to the portfolio's own palette (it has its own search), so this one stays closed.
  usePaletteHotkey(
    useCallback(() => {
      if (route.name !== "portfolio") setPalette((o) => !o);
    }, [route.name]),
  );
  const paletteItems: PaletteItem[] = useMemo(
    () => [
      {
        group: "Actions",
        title: "New page",
        hint: "top level",
        run: () => setPending({ kind: "new", parentId: null, afterId: null, pageKind: "rich" }),
      },
      {
        group: "Actions",
        title: "New webapp page",
        hint: "top level",
        run: () => setPending({ kind: "new", parentId: null, afterId: null, pageKind: "webapp" }),
      },
      { group: "Actions", title: "Trash", hint: "deleted pages", run: () => go("#/trash") },
      { group: "Commands", title: "Change theme", keywords: "dark light colour", run: cycleTheme },
      ...(auth.mode !== "none" && auth.authenticated ? [{ group: "Commands", title: "Sign out", run: onLogout }] : []),
      { group: "Pages", title: "Portfolio", hint: "edit the public portfolio", run: () => go("#/portfolio") },
      ...(items ?? []).map((i) => ({
        group: "Pages",
        title: i.title,
        hint: i.publicHost ?? (i.kind === "webapp" ? "webapp" : ""),
        run: () => go(`#/p/${i.id}`),
      })),
    ],
    [items, cycleTheme, onLogout, auth.mode, auth.authenticated],
  );

  const signOut = auth.mode !== "none" && auth.authenticated;
  const hubLink = config?.hubUrl ? [{ href: config.hubUrl, label: "← Hub", title: "Back to the Homelab Hub" }] : [];

  if (route.name === "portfolio") {
    // Its own full-width page (the portfolio has its own section nav and search), with a small Docs header.
    const header = (
      <div className="wrap">
        <AppHeader
          brand={
            <div className="brand">
              <Crest className="crest" />
              Docs
            </div>
          }
          nav={[{ href: "#/", label: "Pages" }, { href: "#/portfolio", label: "Portfolio", current: true }, ...hubLink]}
          actions={
            <>
              <span className="grow" />
              {portfolioUrl && (
                <a className="btn" href={portfolioUrl} target="_blank" rel="noopener noreferrer">
                  Open public site
                </a>
              )}
              <ThemeButton theme={theme} onCycle={cycleTheme} />
              {signOut && (
                <button className="btn" onClick={onLogout}>
                  Sign out
                </button>
              )}
              <button className="kbd-search" onClick={openPalette} aria-keyshortcuts="Control+K">
                <span>Search portfolio</span>
                <kbd>Ctrl K</kbd>
              </button>
            </>
          }
        />
      </div>
    );
    const extra: PaletteItem[] = [
      { group: "Docs", title: "Docs pages", hint: "Go to", run: () => go("#/") },
      ...(items ?? []).map((i) => ({
        group: "Docs",
        title: i.title,
        hint: i.publicHost ?? "",
        run: () => go(`#/p/${i.id}`),
      })),
    ];
    return (
      <ErrorBoundary label="the portfolio editor">
        <Suspense fallback={<Loading block>Loading the portfolio…</Loading>}>
          <PortfolioAdmin header={header} onUnauthorized={onUnauthorized} extraPalette={extra} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  const onAction = (a: TreeAction, item: TreeItem | null) => {
    if (a === "new" || a === "newChild" || a === "newWebapp") {
      setPending({
        kind: "new",
        parentId: a === "new" ? null : (item?.id ?? null),
        afterId: null,
        pageKind: a === "newWebapp" ? "webapp" : "rich",
      });
    } else if (item && (a === "move" || a === "delete" || a === "rename")) setPending({ kind: a, item });
    else if (item && a === "duplicate") {
      api(`${A}/pages/${item.id}/duplicate`, { method: "POST" })
        .then((p) => {
          refresh();
          go(`#/p/${p.id}`);
          toast.success("Duplicated.");
        })
        .catch(fail);
    } else if (item && a === "copyLink" && item.publicHost) {
      navigator.clipboard
        ?.writeText(`https://${item.publicHost}/`)
        .then(() => toast.success("Public link copied."))
        .catch(() => toast.info(`Copying was blocked. The public link is https://${item.publicHost}/`));
    } else if (item && a === "settings") go(`#/p/${item.id}/publish`);
  };

  const onMove = (id: number, parentId: number | null, afterId: number | null) => {
    api(`${A}/pages/${id}`)
      .then((p) => api(`${A}/pages/${id}/move`, { method: "POST", body: { parentId, afterId, version: p.version } }))
      .then(refresh)
      .catch((e) => {
        fail(e);
        refresh();
      });
  };

  const side = (
    <aside className={`dx-side${drawer ? " open" : ""}`} aria-label="Pages">
      {items ? (
        <Tree items={items} currentId={currentId} onAction={onAction} onMove={onMove} />
      ) : (
        <p className="hint">Loading pages…</p>
      )}
      <div className="dx-legend">
        <span>
          <i className="dx-dot pub" />
          public
        </span>
        <span>
          <i className="dx-dot draft" />
          unpublished changes
        </span>
        <span>
          <i className="dx-dot" />
          internal
        </span>
      </div>
      <a className="dx-trashlink" href="#/trash">
        Trash
      </a>
    </aside>
  );

  return (
    <div className="dx-app">
      <a className="skip-link" href="#main" onClick={skipToMain}>
        Skip to content
      </a>
      <AppHeader
        className="vh-top dx-bar"
        navClassName="vh-tabs"
        brand={
          <div className="dx-brandrow">
            <button
              className="btn sm dx-menu"
              onClick={() => setDrawer((d) => !d)}
              aria-label="Pages"
              aria-expanded={drawer}
            >
              ☰
            </button>
            <a className="vh-brand" href="#/">
              <Crest className="crest" />
              Docs
            </a>
          </div>
        }
        nav={[
          { href: "#/", label: "Pages", current: route.name !== "trash" },
          { href: "#/portfolio", label: "Portfolio", title: "Edit the public portfolio" },
          { href: "#/trash", label: "Trash", current: route.name === "trash" },
          ...hubLink,
        ]}
        actions={
          <div className="vh-actions">
            {portfolioInfo && !portfolioInfo.upToDate && (
              <a className="dx-warn" href="#/portfolio" title={portfolioInfo.lastError ?? ""}>
                Portfolio out of date
              </a>
            )}
            {routeInfo?.enabled && routeInfo.configError && (
              <span className="dx-warn" title={routeInfo.configError}>
                Cloudflare not configured
              </span>
            )}
            {routeInfo?.enabled && routeInfo.hosts.some((h) => h.state === "error") && (
              <span
                className="dx-warn"
                title={routeInfo.hosts
                  .filter((h) => h.state === "error")
                  .map((h) => `${h.host}: ${h.message}`)
                  .join("\n")}
              >
                Address not reachable yet: {routeInfo.hosts.filter((h) => h.state === "error").length}{" "}
                <button className="btn sm" onClick={retryRoutes}>
                  Retry
                </button>
              </span>
            )}
            {routeInfo?.enabled &&
              routeInfo.hosts.some((h) => h.state === "pending") &&
              !routeInfo.hosts.some((h) => h.state === "error") && (
                <span className="dx-warn" title="Cloudflare is being updated">
                  Connecting addresses…
                </span>
              )}
            {ghText && ghStatus && (
              <span className={`dx-ghstate ${ghText.tone}`} role="status" title={ghText.detail}>
                <i className={`gem ${ghText.tone}`} />
                {ghText.title}
                {ghStatus.state === "error" && (
                  <button className="btn sm" onClick={retryGh}>
                    Retry
                  </button>
                )}
              </span>
            )}
            {publishInfo && !publishInfo.upToDate && (
              <span className="dx-warn" title={publishInfo.lastError ?? ""}>
                Public site out of date
              </span>
            )}
            <button className="kbd-search dx-search" onClick={() => setPalette(true)} aria-keyshortcuts="Control+K">
              <span>Search pages</span>
              <kbd>Ctrl K</kbd>
            </button>
            <ThemeButton theme={theme} onCycle={cycleTheme} small />
            {signOut && (
              <button className="btn sm" onClick={onLogout}>
                Sign out
              </button>
            )}
          </div>
        }
      />
      <div className="dx-layout">
        {/* The page list on phones: a tap beside it closes it (the ☰ button does the same for the keyboard). */}
        {drawer && <div className="dx-scrim" role="presentation" onClick={() => setDrawer(false)} />}
        {side}
        <main className="dx-main" id="main" tabIndex={-1}>
          {route.name === "home" && (
            <Home
              items={items}
              onNew={() => setPending({ kind: "new", parentId: null, afterId: null, pageKind: "rich" })}
            />
          )}
          {route.name === "trash" && <Trash onChanged={refresh} fail={fail} />}
          {(route.name === "page" || route.name === "publish") && (
            <PageView
              key={route.id}
              id={route.id}
              publish={route.name === "publish"}
              items={items ?? []}
              config={config}
              onChanged={refresh}
              fail={fail}
            />
          )}
          {route.name === "edit" && (
            <ErrorBoundary key={`e${route.id}`} label="the editor" inline>
              <Suspense fallback={<Loading>Loading the editor…</Loading>}>
                <Editor
                  key={route.id}
                  id={route.id}
                  items={items ?? []}
                  config={config}
                  onChanged={refresh}
                  fail={fail}
                />
              </Suspense>
            </ErrorBoundary>
          )}
          {route.name === "history" && (
            <ErrorBoundary key={`h${route.id}`} label="the history" inline>
              <Suspense fallback={<Loading>Loading the history…</Loading>}>
                <History key={route.id} id={route.id} items={items ?? []} onChanged={refresh} fail={fail} />
              </Suspense>
            </ErrorBoundary>
          )}
        </main>
      </div>
      <Palette
        items={paletteItems}
        open={palette}
        onClose={() => setPalette(false)}
        scope="docs"
        placeholder="Jump to a page or run a command"
      />
      {pending?.kind === "new" && items && (
        <NewPageDialog
          pending={pending}
          items={items}
          onClose={() => setPending(null)}
          onDone={(id) => {
            setPending(null);
            refresh();
            go(`#/p/${id}${pending.pageKind === "rich" ? "/edit" : ""}`);
          }}
          fail={fail}
        />
      )}
      {pending?.kind === "move" && items && (
        <MoveDialog
          item={pending.item}
          items={items}
          onClose={() => setPending(null)}
          onMove={(p, a) => {
            setPending(null);
            onMove(pending.item.id, p, a);
          }}
        />
      )}
      {pending?.kind === "rename" && (
        <RenameDialog
          item={pending.item}
          onClose={() => setPending(null)}
          onDone={() => {
            setPending(null);
            refresh();
          }}
          fail={fail}
        />
      )}
      {pending?.kind === "delete" && items && (
        <DeleteDialog
          item={pending.item}
          items={items}
          onClose={() => setPending(null)}
          onDone={() => {
            setPending(null);
            refresh();
            if (currentId === pending.item.id) go("#/");
            toast.success("Moved to the Trash.", { action: { label: "Open Trash", run: () => go("#/trash") } });
          }}
          fail={fail}
        />
      )}
    </div>
  );
}

function Home({ items, onNew }: { items: TreeItem[] | null; onNew: () => void }) {
  return (
    <div className="dx-home">
      <h1>Docs</h1>
      <p className="sub">
        Pages are internal until you give one a public address and publish it. Each public address shows exactly one
        page.
      </p>
      {items && items.length === 0 ? (
        <button className="btn pri" onClick={onNew}>
          Create the first page
        </button>
      ) : (
        <p className="hint">Pick a page on the left, or press Ctrl K to search.</p>
      )}
    </div>
  );
}

/** The skip link must not change the hash: the hash is the router. */
function skipToMain(e: React.MouseEvent) {
  e.preventDefault();
  document.getElementById("main")?.focus();
}
