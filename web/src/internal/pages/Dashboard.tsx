import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  ActionView,
  DashboardView,
  EntryView,
  GroupView,
  ItemView,
  LightState,
  MachineView,
  StatusEntry,
} from "../../shared/types";
import { api } from "../../shared/api";
import { Icon as Glyph } from "../../shared/app/icons";
import { qk } from "../../shared/query";
import { ago, fmtRate, fmtUptime, safeHref } from "../../shared/util";
import { lights, percent, type HistoryResponse } from "../uptime";
import { Icon } from "../components/Icon";
import { WidgetLine } from "../components/WidgetLine";
import { useRunAction } from "../components/ActionRunner";
import { useWidget, useWidgetTick, type StatusStream } from "../hooks";

/** Fired by the "/" shortcut: the dashboard focuses its filter. */
export const FOCUS_FILTER_EVENT = "hub:focus-filter";

const dotClass = (s: LightState | undefined) => "dot " + (s ?? "unknown");

/** The words in a tile's status pill: the latency when up, else the state. */
function pillText(s: LightState, st: StatusEntry | undefined): string {
  if (s === "up") return st?.latencyMs != null ? `${st.latencyMs} ms` : "Up";
  return s === "down" ? "Down" : s === "degraded" ? "Degraded" : "Unknown";
}

function countItems(entries: EntryView[], statuses: Map<string, StatusEntry>): { up: number; total: number } {
  let up = 0,
    total = 0;
  for (const e of entries) {
    if (e.kind === "group") {
      const c = countItems(e.entries, statuses);
      up += c.up;
      total += c.total;
    } else if (e.statusId) {
      total++;
      if (statuses.get(e.statusId)?.state === "up") up++;
    }
  }
  return { up, total };
}

function hostOf(href: string | null): string {
  if (!href || !/^[a-z][a-z0-9+.-]*:\/\//i.test(href)) return ""; // a relative link has no host of its own
  try {
    return new URL(href).host;
  } catch {
    return "";
  }
}

/**
 * The filter matches what a person sees: the name, the description and the host of the link (not the scheme, the
 * path or any field name). Case does not matter; the typed text itself is kept as typed.
 */
export function serviceMatches(i: ItemView, filter: string): boolean {
  const q = filter.trim().toLowerCase();
  if (!q) return true;
  return [i.name, i.description ?? "", hostOf(i.href)].some((f) => f.toLowerCase().includes(q));
}

/** A sub-group is shown when any service inside it (at any depth) matches. */
export function groupHasMatch(g: GroupView, filter: string): boolean {
  return g.entries.some((e) => (e.kind === "group" ? groupHasMatch(e, filter) : serviceMatches(e, filter)));
}

/** "down · connection refused · 12 ms · checked 2 min ago", for the tooltip, screen readers and the touch line. */
export function statusDetail(st: StatusEntry | undefined): string | undefined {
  if (!st) return undefined;
  return `${st.state}${st.detail ? " · " + st.detail : ""}${st.latencyMs != null ? ` · ${st.latencyMs} ms` : ""} · checked ${ago(st.checkedAt)}`;
}

function Tile({
  item,
  actions,
  statuses,
}: {
  item: ItemView;
  actions: Map<string, ActionView>;
  statuses: Map<string, StatusEntry>;
}) {
  const run = useRunAction();
  const w = useWidget(item.widget ? `/api/widgets/item/${encodeURIComponent(item.id)}` : null);
  const st = item.statusId ? statuses.get(item.statusId) : undefined;
  const action = item.action ? actions.get(item.action) : undefined;
  const lightState: LightState | undefined = item.statusId ? (st?.state ?? "unknown") : undefined;
  const title = statusDetail(st);
  const detailId = useId();
  // A service that is not up says why right on the tile (touch has no tooltips); the full line is read with the tile.
  const showDetail = !!st && st.state !== "up" && st.state !== "unknown" && !!st.detail;
  const inner = (
    <>
      <Icon icon={item.icon} name={item.name} />
      <span className="txt">
        <span className="nm" title={item.name}>
          {item.name}
        </span>
        <span className={"hs" + (action || hostOf(item.href) ? " mono" : "")}>
          {action ? actionHint(action) : hostOf(item.href) || item.description || ""}
        </span>
        <WidgetLine w={w} />
        {showDetail && <span className={"wline st-detail " + st!.state}>{st!.detail}</span>}
      </span>
      {lightState && (
        <>
          <span className={"pill st " + lightState} title={title} aria-hidden="true">
            <span className={dotClass(lightState)} />
            <span className="pill-txt">{pillText(lightState, st)}</span>
          </span>
          <span className="sr" id={detailId}>
            {title ?? lightState}
          </span>
        </>
      )}
    </>
  );
  const describedBy = lightState ? detailId : undefined;
  const off = (lightState === "down" ? " off" : "") + (item.widget ? " hasw" : "");
  if (item.action) {
    return (
      <li className={"item" + off}>
        <button
          className="tile"
          data-action={item.action}
          onClick={() => run(item.action!)}
          aria-describedby={describedBy}
        >
          {inner}
        </button>
      </li>
    );
  }
  const href = safeHref(item.href);
  return (
    <li className={"item" + off}>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={item.description ?? undefined}
          aria-describedby={describedBy}
        >
          {inner}
        </a>
      ) : (
        // No link: the status text is inside the tile, so a screen reader reads it with the name; the visible
        // detail line shows on touch screens when the service is not up.
        <span className="tile">{inner}</span>
      )}
    </li>
  );
}

function actionHint(a: ActionView): string {
  if (a.type === "wol") return `WOL ${a.mac}`;
  if (a.type === "proxmox-node") return `${a.command} · node ${a.node}`;
  return `${a.kind} ${a.vmid}`;
}

function Group({
  g,
  actions,
  statuses,
  filter,
  nested,
  collapsed,
  onToggle,
}: {
  g: GroupView;
  actions: Map<string, ActionView>;
  statuses: Map<string, StatusEntry>;
  filter: string;
  nested?: boolean;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const items = g.entries.filter((e): e is ItemView => e.kind === "item").filter((i) => serviceMatches(i, filter));
  const subs = g.entries.filter((e): e is GroupView => e.kind === "group");
  const c = countItems(g.entries, statuses);
  const visibleSubs = subs.filter((s) => !filter || groupHasMatch(s, filter));
  if (filter && items.length === 0 && visibleSubs.length === 0) return null;
  const bodyId = `grp-${g.id}`;
  // A collapsed group stays collapsed while filtering only if nothing in it matches; a match opens it.
  const open = !collapsed || !!filter;
  const body = (
    <ul className="items" id={bodyId} hidden={!open}>
      {items.map((i) => (
        <Tile key={i.id} item={i} actions={actions} statuses={statuses} />
      ))}
      {visibleSubs.map((s) => (
        <li className="sub-grp" key={s.id}>
          <span className="eyebrow">{s.name}</span>
          <Group g={s} actions={actions} statuses={statuses} filter={filter} nested />
        </li>
      ))}
    </ul>
  );
  if (nested) return body;
  return (
    <section className={"panel hp grp" + (open ? "" : " collapsed")} aria-label={g.name}>
      <header>
        <h3>
          {onToggle ? (
            <button type="button" className="grp-toggle" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
              <span className="grp-chev" aria-hidden="true">
                ▾
              </span>
              {g.name}
            </button>
          ) : (
            g.name
          )}
        </h3>
        {c.total > 0 && (
          <span className="count">
            {c.up} of {c.total} up
          </span>
        )}
      </header>
      {body}
    </section>
  );
}

// ---- by machine ----
const flatItems = (entries: EntryView[]): ItemView[] =>
  entries.flatMap((e) => (e.kind === "group" ? flatItems(e.entries) : [e]));
const hit = serviceMatches;
const STATE_TEXT: Record<LightState, string> = {
  up: "Online",
  down: "Offline",
  degraded: "Partly up",
  unknown: "No checks",
};

/** One state for a set of status ids: all up is up, all down is down, a mix is degraded, nothing known is unknown. */
function combine(ids: (string | null | undefined)[], statuses: Map<string, StatusEntry>): LightState {
  const s = ids.flatMap((id) => {
    const v = id ? statuses.get(id)?.state : undefined;
    return v ? [v] : [];
  });
  if (s.length === 0) return "unknown";
  if (s.every((x) => x === "up")) return "up";
  return s.every((x) => x === "down") ? "down" : "degraded";
}

/** Boxes and panels show their own power state when an action has a check, else what their services say. */
function machineState(
  m: MachineView,
  svc: ItemView[],
  actions: Map<string, ActionView>,
  statuses: Map<string, StatusEntry>,
): LightState {
  const own = combine(
    [...m.power, ...(m.toggle ? [m.toggle] : [])].map((id) => actions.get(id)?.statusId),
    statuses,
  );
  return own !== "unknown"
    ? own
    : combine(
        svc.map((i) => i.statusId),
        statuses,
      );
}

function PowerButton({ a, statuses, toggle }: { a: ActionView; statuses: Map<string, StatusEntry>; toggle?: boolean }) {
  const run = useRunAction();
  const st = a.statusId ? statuses.get(a.statusId)?.state : undefined;
  const label = toggle && st === "up" ? "Stop" : toggle && st === "down" ? "Start" : a.label;
  const danger = a.type === "proxmox-node" && (a.command === "shutdown" || a.command === "reboot");
  return (
    <button
      className={"btn" + (toggle ? " sm" : "") + (danger ? " danger" : "")}
      data-action={a.id}
      title={a.label}
      onClick={() => run(a.id)}
    >
      {!toggle && a.statusId && <span className={dotClass(st)} />}
      {label}
    </button>
  );
}

function ItemList({
  items,
  actions,
  statuses,
}: {
  items: ItemView[];
  actions: Map<string, ActionView>;
  statuses: Map<string, StatusEntry>;
}) {
  return (
    <ul className="items">
      {items.map((i) => (
        <Tile key={i.id} item={i} actions={actions} statuses={statuses} />
      ))}
    </ul>
  );
}

function Machines({
  machines,
  groups,
  actions,
  statuses,
  filter,
}: {
  machines: MachineView[];
  groups: GroupView[];
  actions: Map<string, ActionView>;
  statuses: Map<string, StatusEntry>;
  filter: string;
}) {
  const all = flatItems(groups.flatMap((g) => g.entries)).filter((i) => hit(i, filter));
  const on = (id: string | null) => all.filter((i) => !i.action && (i.machine ?? null) === id);
  const kids = (id: string) => machines.filter((m) => m.parent === id);
  const tops = machines.filter((m) => m.parent === null);
  const known = new Set(machines.map((m) => m.id));
  const unplaced = all.filter((i) => !i.action && !(i.machine && known.has(i.machine)));
  const loose = all.filter((i) => i.action && !(i.machine && known.has(i.machine)));
  const act = (id: string) => actions.get(id);
  const up = (items: ItemView[]) => items.filter((i) => i.statusId && statuses.get(i.statusId)?.state === "up").length;
  const checked = (items: ItemView[]) => items.filter((i) => i.statusId).length;

  const box = (m: MachineView) => {
    const svc = on(m.id);
    if (filter && svc.length === 0) return null;
    const tg = m.toggle ? act(m.toggle) : undefined;
    const st = machineState(m, svc, actions, statuses);
    const tst = tg?.statusId ? statuses.get(tg.statusId)?.state : undefined;
    const dim = tst === "down" && !svc.some((i) => i.statusId && statuses.get(i.statusId)?.state === "up");
    return (
      <div className={"mp-box" + (dim ? " off" : "")} key={m.id}>
        <div className="mp-boxh">
          <h4 title={m.name}>
            <span className={dotClass(st)} />
            <span className="sr">{STATE_TEXT[st]}</span>
            <span className="nm">{m.name}</span>
          </h4>
          {tg && <PowerButton a={tg} statuses={statuses} toggle />}
        </div>
        {svc.length > 0 ? (
          <ItemList items={svc} actions={actions} statuses={statuses} />
        ) : (
          <span className="state">no services listed</span>
        )}
      </div>
    );
  };

  const panel = (m: MachineView, wide: boolean) => {
    const svc = on(m.id),
      cs = kids(m.id)
        .map((c) => ({ c, b: box(c) }))
        .filter((x) => x.b);
    if (filter && svc.length === 0 && cs.length === 0) return null;
    const st = machineState(m, svc, actions, statuses);
    const pw = m.power.flatMap((id) => {
      const a = act(id);
      return a ? [a] : [];
    });
    const all2 = [...svc, ...cs.flatMap(({ c }) => on(c.id))];
    return (
      <section className={"panel hp mp" + (wide ? " wide" : "")} key={m.id} aria-label={m.name}>
        <header>
          <h3 title={m.name}>{m.name}</h3>
          <span className={"pill " + st}>
            <span className={dotClass(st)} /> {STATE_TEXT[st]}
            {checked(all2) > 0 ? ` · ${up(all2)}/${checked(all2)} up` : ""}
          </span>
        </header>
        {pw.length > 0 && (
          <div className="mp-power">
            <span className="eyebrow">Power</span>
            {pw.map((a) => (
              <PowerButton key={a.id} a={a} statuses={statuses} />
            ))}
          </div>
        )}
        {svc.length > 0 && <ItemList items={svc} actions={actions} statuses={statuses} />}
        {wide && cs.length > 0 && (
          <>
            <h4 className="mp-sub">Containers · {cs.length}</h4>
            <div className="mp-boxes">{cs.map((x) => x.b)}</div>
          </>
        )}
        {!wide && svc.length === 0 && <span className="state">no services listed</span>}
      </section>
    );
  };

  const wide = tops
    .filter((m) => kids(m.id).length > 0)
    .map((m) => panel(m, true))
    .filter(Boolean);
  const side = tops
    .filter((m) => kids(m.id).length === 0)
    .map((m) => panel(m, false))
    .filter(Boolean);
  return (
    <div className="mview">
      {(wide.length > 0 || side.length > 0) && (
        <div className={"mv" + (wide.length === 0 ? " solo" : "") + (side.length === 0 ? " nside" : "")}>
          {side.length > 0 && <div className="mv-side">{side}</div>}
          {wide.length > 0 && <div className="mv-main">{wide}</div>}
        </div>
      )}
      {(unplaced.length > 0 || loose.length > 0) && (
        <div className="mv-rest">
          {unplaced.length > 0 && (
            <section className="panel hp mp" aria-label="Unplaced">
              <header>
                <h3>Unplaced</h3>
                <span className="count">{unplaced.length}</span>
              </header>
              <p className="mp-hint">
                Add <span className="mono">on:</span> to a service, or an address to a machine, to place it.
              </p>
              <ItemList items={unplaced} actions={actions} statuses={statuses} />
            </section>
          )}
          {loose.length > 0 && (
            <section className="panel hp mp" aria-label="Other actions">
              <header>
                <h3>Other actions</h3>
                <span className="count">{loose.length}</span>
              </header>
              <ItemList items={loose} actions={actions} statuses={statuses} />
            </section>
          )}
        </div>
      )}
    </div>
  );
}

const VIEW_KEY = "hub-dash-view";
const COLLAPSED_KEY = "hub-dash-collapsed";
const DENSITY_KEY = "hub-density";

function readCollapsed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export type Density = "comfortable" | "compact";
function readDensity(): Density {
  try {
    return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}
/** The density is a data attribute on <html>, so any page (and the restyle) can follow it. */
function applyDensity(d: Density) {
  if (d === "compact") document.documentElement.dataset.density = "compact";
  else delete document.documentElement.dataset.density;
}
function readView(): "machine" | "group" {
  try {
    return localStorage.getItem(VIEW_KEY) === "group" ? "group" : "machine";
  } catch {
    return "machine";
  }
}

/** A rounded meter. Warn from 75 percent, bad from 90 percent. */
function Meter({ pct }: { pct: number }) {
  const v = Math.max(0, Math.min(100, pct));
  const tone = pct >= 90 ? " bad" : pct >= 75 ? " warn" : "";
  return (
    <div className={"meter" + tone} aria-hidden="true">
      <i style={{ width: `${v}%` }} />
    </div>
  );
}

/** A small line of the values read while this page has been open (the hub keeps no metric history). */
function Spark({ values }: { values: number[] | undefined }) {
  if (!values || values.length < 2) return null;
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values
    .map((v, i) => `${((i / (values.length - 1)) * 70 + 1).toFixed(1)},${(21 - ((v - lo) / span) * 18).toFixed(1)}`)
    .join(" ");
  return (
    <svg className="spark" viewBox="0 0 72 24" width="72" height="24" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

const SPARK_POINTS = 24;

function Resources({ options }: { options: Record<string, string> }) {
  // Refreshed by the dashboard's one widget tick, like the tiles.
  const w = useWidget("/api/widgets/info/resources");
  const d = w?.data ?? {};
  const cells: { k: string; v: string; small?: string; pct?: number }[] = [];
  if (d.cpu) cells.push({ k: "CPU", v: `${d.cpu.percent}`, small: "%", pct: d.cpu.percent });
  if (d.memory) cells.push({ k: "Memory", v: `${d.memory.percent}`, small: "%", pct: d.memory.percent });
  if (d.disk) cells.push({ k: `Disk ${d.disk.path}`, v: `${d.disk.percent}`, small: "%", pct: d.disk.percent });
  if (d.cputemp) cells.push({ k: "CPU temp", v: `${d.cputemp.value}`, small: "°" + d.cputemp.unit });
  if (d.uptime) cells.push({ k: "Uptime", v: fmtUptime(d.uptime.seconds) });
  if (d.network)
    cells.push({
      k: "Network",
      v: `↓ ${fmtRate(d.network.rxBytesPerSec)}`,
      small: `↑ ${fmtRate(d.network.txBytesPerSec)}`,
    });
  void options;
  // Keep the last readings of each number for the sparkline (adjusting state while rendering, guarded by the source).
  const [hist, setHist] = useState<{ src: unknown; v: Record<string, number[]> }>({ src: null, v: {} });
  if (w?.data && hist.src !== w.data) {
    const next: Record<string, number[]> = {};
    for (const c of cells) {
      const n = parseFloat(c.v);
      if (c.pct != null || c.k === "CPU temp") {
        next[c.k] = [...(hist.v[c.k] ?? []), Number.isFinite(n) ? n : 0].slice(-SPARK_POINTS);
      }
    }
    setHist({ src: w.data, v: next });
  }
  if (w?.state === "error")
    return (
      <div className="banner warn" role="status">
        Host metrics are unavailable ({w.error?.message}).
      </div>
    );
  return (
    <section className="widgets" aria-label="Host resources">
      {cells.map((c) => (
        <div className="panel hp w" key={c.k}>
          <div className="w-top">
            <span className="k">{c.k}</span>
            <Spark values={hist.v[c.k]} />
          </div>
          <div className="v">
            <span className="num">{c.v}</span>
            <small>{c.small}</small>
          </div>
          {c.pct != null && <Meter pct={c.pct} />}
        </div>
      ))}
    </section>
  );
}

/** The portfolio is edited and served from the Docs LXC now. These are plain links: the hub never calls the Docs host. */
function PortfolioCard({ docsUrl, portfolioUrl }: { docsUrl: string | null; portfolioUrl: string | null }) {
  const editUrl = docsUrl ? `${docsUrl.replace(/\/+$/, "")}/#/portfolio` : null;
  return (
    <section className="panel hp dash-card portfolio-card" aria-label="Portfolio">
      <div>
        <h2>Portfolio</h2>
        <p>
          {editUrl ? (
            "Edited in Docs and served from the Docs LXC."
          ) : (
            <>
              Moved to Docs. Add <span className="mono">docs: {"{url: …}"}</span> in Config to get the link here.
            </>
          )}
        </p>
      </div>
      <div className="dash-card-acts">
        {editUrl && (
          <a className="btn pri" href={editUrl}>
            Edit in Docs
          </a>
        )}
        {portfolioUrl && (
          <a className="btn" href={portfolioUrl} target="_blank" rel="noopener noreferrer">
            Open public site
          </a>
        )}
      </div>
    </section>
  );
}

/** The honest state of the live connection, in words. */
function LiveLine({ status }: { status: StatusStream }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status.state !== "reconnecting") return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [status.state]);
  const wait = status.retryAt ? Math.max(0, Math.ceil((status.retryAt - now) / 1000)) : null;
  const text =
    status.state === "live"
      ? "live"
      : status.state === "connecting"
        ? "connecting…"
        : status.state === "signed-out"
          ? "signed out: live updates stopped"
          : wait
            ? `reconnecting in ${wait} s · showing the last known state`
            : "reconnecting…";
  return (
    <span className={"live-state " + status.state} role="status">
      {text}
    </span>
  );
}

/** Services that are down or partly up right now, from the live status (the hub keeps no separate alert log). */
function AlertsCard({ view, statuses }: { view: DashboardView; statuses: Map<string, StatusEntry> }) {
  const bad = flatItems(view.groups.flatMap((g) => g.entries)).flatMap((i) => {
    const st = i.statusId ? statuses.get(i.statusId) : undefined;
    return st && (st.state === "down" || st.state === "degraded") ? [{ i, st }] : [];
  });
  return (
    <section className="panel hp dash-card alerts-card" aria-label="Alerts">
      <header>
        <h2>Alerts</h2>
        {bad.length > 0 && <span className="pill bad">{bad.length} open</span>}
      </header>
      {bad.length === 0 ? (
        <p className="dash-quiet">
          <Glyph name="check" /> Nothing is down right now.
        </p>
      ) : (
        <ul className="alert-list">
          {bad.slice(0, 5).map(({ i, st }) => (
            <li key={i.id}>
              <span className={dotClass(st.state)} aria-hidden="true" />
              <span className="al-txt">
                <b>{i.name}</b>
                <span>{st.detail ?? STATE_TEXT[st.state]}</span>
              </span>
              {st.since && (
                <span className="al-since" title={new Date(st.since).toLocaleString()}>
                  {ago(st.since)}
                </span>
              )}
            </li>
          ))}
          {bad.length > 5 && <li className="al-more">and {bad.length - 5} more</li>}
        </ul>
      )}
    </section>
  );
}

/** Average uptime over the last 7 days, read from the same history the Uptime page uses. */
function UptimeCard({ view, gotoUptime }: { view: DashboardView; gotoUptime?: () => void }) {
  const q = useQuery({
    queryKey: qk.uptime("168"),
    queryFn: ({ signal }) => api<HistoryResponse>("/api/status/history?hours=168", { signal }),
    refetchInterval: 300_000,
    retry: false,
  });
  const rows = lights(view)
    .map((l) => q.data?.items[l.id])
    .filter((s) => s?.uptimePercent != null);
  const avg = rows.length ? rows.reduce((a, s) => a + s!.uptimePercent!, 0) / rows.length : null;
  const outages = rows.reduce((a, s) => a + (s?.incidents ?? 0), 0);
  return (
    <section className="panel hp dash-card uptime-card" aria-label="Uptime, last 7 days">
      <header>
        <h2>Uptime</h2>
        <span className="eyebrow">Last 7 days</span>
      </header>
      {q.error ? (
        <p className="dash-quiet">History is not available right now.</p>
      ) : (
        <>
          <div className="v">
            <span className="num">{percent(avg == null ? null : Math.round(avg * 10) / 10)}</span>
            <small>
              {rows.length} monitored · {outages} outage{outages === 1 ? "" : "s"}
            </small>
          </div>
          <Meter pct={avg ?? 0} />
        </>
      )}
      {gotoUptime && (
        <button type="button" className="linkbtn" onClick={gotoUptime}>
          Open uptime
        </button>
      )}
    </section>
  );
}

function greeting(d = new Date()): string {
  const h = d.getHours();
  return h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 18 ? "Good afternoon" : "Good evening";
}

/** Every service the filter can find, flat (for the "nothing matches" check in both views). */
function anyMatch(view: DashboardView, filter: string): boolean {
  return !filter.trim() || view.groups.some((g) => groupHasMatch(g, filter));
}

export function Dashboard({
  view,
  status,
  gotoConfig,
  gotoUptime,
}: {
  view: DashboardView;
  status: StatusStream;
  gotoConfig: () => void;
  gotoUptime?: () => void;
}) {
  const statuses = status.map;
  const run = useRunAction();
  const [filter, setFilter] = useState("");
  const [pick, setPick] = useState<"machine" | "group">(readView);
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsed);
  const [density, setDensity] = useState<Density>(readDensity);
  const filterRef = useRef<HTMLInputElement>(null);
  useWidgetTick();
  useEffect(() => applyDensity(density), [density]);
  useEffect(() => {
    const h = () => filterRef.current?.focus();
    window.addEventListener(FOCUS_FILTER_EVENT, h);
    return () => window.removeEventListener(FOCUS_FILTER_EVENT, h);
  }, []);
  const machines = view.machines ?? [];
  const mode = machines.length > 0 ? pick : "group";
  const remember = (key: string, v: string) => {
    try {
      localStorage.setItem(key, v);
    } catch {
      /* private mode */
    }
  };
  const choose = (v: "machine" | "group") => {
    setPick(v);
    remember(VIEW_KEY, v);
  };
  const toggleGroup = useCallback((id: string) => {
    setCollapsed((c) => {
      const next = c.includes(id) ? c.filter((x) => x !== id) : [...c, id];
      remember(COLLAPSED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const flipDensity = () => {
    const next: Density = density === "compact" ? "comfortable" : "compact";
    setDensity(next);
    remember(DENSITY_KEY, next);
  };
  const actions = useMemo(() => new Map(view.actions.map((a) => [a.id, a])), [view.actions]);
  const totals = countItems(
    view.groups.flatMap((g) => g.entries),
    statuses,
  );
  const searchOpts = view.widgets.find((w) => w.type === "search")?.options;
  const resources = view.widgets.find((w) => w.type === "resources");
  const c = view.config;
  const q = filter.trim();
  const nothing = q !== "" && !anyMatch(view, q);

  function webSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!searchOpts || !filter.trim()) return;
    const base =
      searchOpts.provider === "duckduckgo"
        ? "https://duckduckgo.com/?q="
        : searchOpts.provider === "bing"
          ? "https://www.bing.com/search?q="
          : "https://www.google.com/search?q=";
    window.open(
      base + encodeURIComponent(filter.trim()),
      searchOpts.target === "_self" ? "_self" : "_blank",
      "noopener,noreferrer",
    );
  }

  return (
    <>
      <header className="dash-head">
        <div>
          <h1 className="display">{greeting()}</h1>
          <p className="dash-sub">
            {new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
            {" · "}
            {totals.total > 0
              ? `${totals.up} of ${totals.total} monitored services up`
              : "No status checks configured yet"}
          </p>
        </div>
        <div className="dash-live">
          <LiveLine status={status} />
          <button className="btn sm" onClick={status.refresh} aria-keyshortcuts="R">
            <Glyph name="restart" size={16} />
            Recheck now
          </button>
        </div>
      </header>
      {c.health !== "ok" && (
        <div className="banner bad" role="alert">
          <b>
            dashboard.yaml has {c.errors} error{c.errors === 1 ? "" : "s"}.
          </b>{" "}
          {c.health === "using_default" ? "Showing the starter dashboard." : "Still showing the last working version."}{" "}
          <button className="linkbtn" onClick={gotoConfig}>
            Fix it in Config
          </button>
        </div>
      )}
      {c.missingSecrets.length > 0 && (
        <div className="banner warn" role="status">
          Widgets need {c.missingSecrets.length === 1 ? "a secret" : "secrets"}:{" "}
          <span className="mono">{c.missingSecrets.join(", ")}</span>. Add{" "}
          {c.missingSecrets.length === 1 ? "it" : "them"} to secrets.env.
        </div>
      )}
      {resources && <Resources options={resources.options} />}
      <div className="dash-bento">
        <AlertsCard view={view} statuses={statuses} />
        {totals.total > 0 && <UptimeCard view={view} gotoUptime={gotoUptime} />}
        {view.pinned.length > 0 && (
          <section className="panel hp dash-card pinned" aria-label="Quick actions">
            <header>
              <h2>Quick actions</h2>
            </header>
            <div className="chip-acts">
              {view.pinned.map((id) => {
                const a = actions.get(id);
                if (!a) return null;
                const st = a.statusId ? statuses.get(a.statusId)?.state : undefined;
                return (
                  <button key={id} className="chip-act" onClick={() => run(id)}>
                    {a.statusId ? <span className={dotClass(st)} /> : <Glyph name="play" size={16} />}
                    {a.label}
                  </button>
                );
              })}
            </div>
          </section>
        )}
        <PortfolioCard docsUrl={view.docsUrl ?? null} portfolioUrl={view.portfolioUrl ?? null} />
      </div>
      <div className="dash-bar">
        <h2 className="dash-h">Services</h2>
        <form className="search-row" onSubmit={webSearch} role="search">
          <input
            ref={filterRef}
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && filter) {
                e.preventDefault();
                setFilter("");
              }
            }}
            placeholder={searchOpts ? "Filter services, or press Enter to search the web" : "Filter services"}
            aria-label="Filter services"
            aria-keyshortcuts="/"
          />
        </form>
        {machines.length > 0 && (
          <div className="viewsw" role="group" aria-label="Dashboard view">
            <button type="button" aria-pressed={mode === "machine"} onClick={() => choose("machine")}>
              By machine
            </button>
            <button type="button" aria-pressed={mode === "group"} onClick={() => choose("group")}>
              By group
            </button>
          </div>
        )}
        <div className="viewsw" role="group" aria-label="Density">
          <button type="button" aria-pressed={density === "compact"} onClick={flipDensity}>
            Compact
          </button>
        </div>
      </div>
      {nothing ? (
        <div className="none empty-state" role="status">
          No services match “{q}”.{" "}
          <button
            className="btn sm"
            onClick={() => {
              setFilter("");
              filterRef.current?.focus();
            }}
          >
            Clear
          </button>
        </div>
      ) : mode === "machine" ? (
        <Machines machines={machines} groups={view.groups} actions={actions} statuses={statuses} filter={q} />
      ) : (
        <div className="groups">
          {view.groups.map((g) => (
            <Group
              key={g.id}
              g={g}
              actions={actions}
              statuses={statuses}
              filter={q}
              collapsed={collapsed.includes(g.id)}
              onToggle={() => toggleGroup(g.id)}
            />
          ))}
        </div>
      )}
      {view.groups.length === 0 && <div className="none">No groups yet. Add some in Config.</div>}
    </>
  );
}
