import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../shared/api";
import { useToast } from "../shared/components/Toast";
import { qk } from "../shared/query";
import type { DashboardView, StatusEntry, WidgetResponse } from "../shared/types";

type StatusItems = Record<string, StatusEntry>;

/** How often the layout is read again: slowly while the file is fine, every 10 s while it has errors to fix. */
export function dashboardRefetchMs(view: DashboardView | undefined): number {
  return view && view.config.health !== "ok" ? 10_000 : 120_000;
}

/**
 * The dashboard layout (groups, actions, features). It changes only when dashboard.yaml changes: Config invalidates it
 * on save, and a background read while the tab is visible picks up edits made over SSH (every 2 minutes, or every 10 s
 * while the file has errors, so the warning goes soon after the fix). Live status comes from the event stream.
 */
export function useDashboard() {
  const q = useQuery({
    queryKey: qk.dashboard,
    queryFn: ({ signal }) => api<DashboardView>("/api/dashboard", { signal }),
    refetchInterval: (query) => dashboardRefetchMs(query.state.data),
    staleTime: 30_000,
  });
  const { refetch } = q;
  const reload = useCallback(() => void refetch(), [refetch]);
  return {
    data: q.data ?? null,
    error: q.error ? (q.error as Error).message : null,
    loading: q.isPending,
    reload,
  };
}

/** Where the live connection stands: shown honestly on the dashboard. */
export type LiveState = "connecting" | "live" | "reconnecting" | "signed-out";

/** 1 s, 2 s, 4 s … 30 s between reconnect attempts. */
export function backoffMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
}

/** JSON.parse that never throws: a garbled event is skipped instead of breaking the stream handler. */
export function parseEvent<T>(data: unknown): T | null {
  if (typeof data !== "string") return null;
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

export interface StatusStream {
  map: Map<string, StatusEntry>;
  live: boolean;
  state: LiveState;
  retryAt: number | null;
  refresh: () => void;
}

/**
 * Live status lights. Server-Sent Events push changes straight into the query cache. When the stream closes (a restart
 * answers 502, a proxy drops it), it is recreated with a growing delay, and every attempt first reads /api/status, so
 * the lights stay current while it is down and a 401 sends the app to the sign-in form (the request core's event).
 */
export function useStatus(): StatusStream {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: qk.status,
    queryFn: ({ signal }) => api<{ items: StatusItems }>("/api/status", { signal }).then((r) => r.items),
    staleTime: Infinity,
  });
  const [state, setState] = useState<LiveState>("connecting");
  const [retryAt, setRetryAt] = useState<number | null>(null);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    let timer: number | undefined;
    let attempt = 0;
    let stopped = false;

    const schedule = () => {
      if (stopped) return;
      const wait = backoffMs(attempt++);
      setState("reconnecting");
      setRetryAt(Date.now() + wait);
      timer = window.setTimeout(() => {
        // Read the lights once (fills in what the stream missed; a 401 here shows the sign-in form and stops us).
        api<{ items: StatusItems }>("/api/status")
          .then((r) => {
            qc.setQueryData(qk.status, r.items);
            connect();
          })
          .catch((e: ApiError) => {
            if (e.status === 401) {
              stopped = true;
              setState("signed-out");
              return;
            }
            schedule();
          });
      }, wait);
    };

    const connect = () => {
      if (stopped) return;
      try {
        es = new EventSource("/api/status/stream");
      } catch {
        schedule();
        return;
      }
      es.addEventListener("snapshot", (ev) => {
        const d = parseEvent<{ items?: StatusItems }>((ev as MessageEvent).data);
        if (!d?.items) return;
        qc.setQueryData(qk.status, d.items);
        attempt = 0;
        setRetryAt(null);
        setState("live");
      });
      es.addEventListener("status", (ev) => {
        const e = parseEvent<StatusEntry>((ev as MessageEvent).data);
        if (!e?.id) return;
        qc.setQueryData<StatusItems>(qk.status, (m) => ({ ...m, [e.id]: e }));
      });
      es.addEventListener("error", () => {
        // Close it ourselves: a closed stream (502, 401) is never retried by the browser, and a retrying one should
        // follow our backoff, not its own.
        es?.close();
        es = null;
        schedule();
      });
    };

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      es?.close();
    };
  }, [qc]);

  const refresh = useCallback(() => {
    api("/api/status/refresh", { method: "POST" })
      .then(() => toast.info("Rechecking every service…"))
      .catch((e: ApiError) => toast.error(`Recheck failed: ${e.message}`))
      .finally(() => {
        // The stream brings the new lights; when it is down, read them a moment later.
        window.setTimeout(() => void qc.invalidateQueries({ queryKey: qk.status }), 2500);
      });
  }, [qc, toast]);

  const map = useMemo(() => new Map(Object.entries(q.data ?? {})), [q.data]);
  return { map, live: state === "live", state, retryAt, refresh };
}

/**
 * One widget's data. There is no timer per tile: the dashboard runs one shared tick (useWidgetTick) that refreshes all
 * widgets together, only while the tab is visible.
 */
export function useWidget(url: string | null): WidgetResponse | null {
  const q = useQuery({
    queryKey: qk.widget(url ?? ""),
    queryFn: ({ signal }) => api<WidgetResponse>(url!, { signal }),
    enabled: !!url,
    staleTime: 10_000,
    retry: false,
  });
  if (!url) return null;
  if (q.error)
    return { state: "error", type: "", data: null, error: { code: "request", message: (q.error as Error).message } };
  return q.data ?? null;
}

/** The one widget timer: every `ms` (default 20 s) while the tab is visible, all widget queries are read again. */
export function useWidgetTick(ms = 20_000): void {
  const qc = useQueryClient();
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void qc.invalidateQueries({ queryKey: ["widget"] });
    };
    const t = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [qc, ms]);
}
