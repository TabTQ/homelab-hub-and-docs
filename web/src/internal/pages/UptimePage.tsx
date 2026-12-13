import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "../../shared/api";
import { qk } from "../../shared/query";
import type { DashboardView, StatusEntry } from "../../shared/types";
import { byWorst, duration, lights, percent, type HistoryResponse, type Summary } from "../uptime";

const WINDOWS = [
  [24, "24 hours"],
  [24 * 7, "7 days"],
  [24 * 30, "30 days"],
] as const;

/** One bar per light: each state change is a band, its width the time it lasted. */
function Timeline({ s, from, to }: { s: Summary; from: number; to: number }) {
  const span = Math.max(1, to - from);
  return (
    <div
      className="up-bar"
      role="img"
      aria-label={`${percent(s.uptimePercent)} up, ${s.incidents} outage${s.incidents === 1 ? "" : "s"}`}
    >
      {s.segments.map((g, i) => (
        <span
          key={i}
          className={`up-seg ${g.state.toLowerCase()}`}
          style={{ width: `${(100 * (g.toMs - g.fromMs)) / span}%` }}
          title={`${g.state.toLowerCase()} · ${new Date(g.fromMs).toLocaleString()} for ${duration(g.toMs - g.fromMs)}`}
        />
      ))}
    </div>
  );
}

export default function UptimePage({
  view,
  statuses,
}: {
  view: DashboardView;
  statuses: Map<string, StatusEntry>;
  /** Not used any more: a 401 is handled by the shell through the request core's event. */
  onUnauthorized?: () => void;
}) {
  const [hours, setHours] = useState<number>(24);
  // Read every minute while the page is open and the tab visible; switching windows keeps the old bars until the new arrive.
  const q = useQuery({
    queryKey: qk.uptime(String(hours)),
    queryFn: ({ signal }) => api<HistoryResponse>(`/api/status/history?hours=${hours}`, { signal }),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const data = q.data ?? null;
  const error = q.error ? (q.error as Error).message : null;

  const rows = useMemo(
    () =>
      lights(view)
        .map((l) => ({ ...l, s: data?.items[l.id] }))
        .sort(byWorst),
    [view, data],
  );
  const from = data ? Date.parse(data.from) : 0,
    to = data ? Date.parse(data.to) : 1;
  const known = rows.filter((r) => r.s?.uptimePercent != null);
  const overall = known.length ? known.reduce((a, r) => a + r.s!.uptimePercent!, 0) / known.length : null;
  const outages = rows.reduce((a, r) => a + (r.s?.incidents ?? 0), 0);

  return (
    <>
      <div className="screen-title">
        <div>
          <div className="eyebrow">
            Last {WINDOWS.find(([h]) => h === hours)?.[1]} · {rows.length} monitored
          </div>
          <h1 className="display">Uptime</h1>
        </div>
        <div className="power" aria-hidden="true">
          <div className="eyebrow">Average up</div>
          <div className="num">{percent(overall == null ? null : Math.round(overall * 10) / 10)}</div>
        </div>
      </div>
      <p className="sub">
        Every status light, worst first. Only changes are stored (a few rows a day), kept for 30 days. Unknown time,
        such as a restart of the hub, counts as neither up nor down.
      </p>
      <div className="dash-bar">
        <div className="pillseg" role="group" aria-label="Time window">
          {WINDOWS.map(([h, label]) => (
            <button key={h} type="button" aria-pressed={hours === h} onClick={() => setHours(h)}>
              {label}
            </button>
          ))}
        </div>
        <span className="eyebrow">
          {outages} outage{outages === 1 ? "" : "s"} in this window
        </span>
      </div>
      {error && (
        <div className="banner bad" role="alert">
          {error}
        </div>
      )}
      {rows.length === 0 && (
        <div className="none">
          No status checks yet. Add <span className="mono">status:</span> to items in Config.
        </div>
      )}
      <div className="up-list">
        {rows.map((r) => {
          const now = statuses.get(r.id)?.state ?? "unknown";
          return (
            <div key={r.id} className="up-row" data-testid="uptime-row">
              <span className={`dot ${now}`} title={`Now: ${now}`} aria-hidden="true" />
              <span className="sr">Now: {now}.</span>
              <div className="up-name">
                <b>{r.name}</b>
                <span className="muted">{r.group}</span>
              </div>
              {r.s ? <Timeline s={r.s} from={from} to={to} /> : <div className="up-bar empty" />}
              <div className="up-num">
                <b>{percent(r.s?.uptimePercent)}</b>
                <span className="muted">
                  {r.s
                    ? `${r.s.incidents} outage${r.s.incidents === 1 ? "" : "s"} · down ${duration(r.s.downMs)}`
                    : "no data yet"}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
