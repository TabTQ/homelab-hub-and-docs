import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../shared/api";
import type { ConfigIssue } from "../shared/types";

/**
 * Live validation of dashboard.yaml while typing. Each change waits `delay` ms, then asks the server (the source of truth,
 * line numbers included). A newer change aborts the older request, and an answer that arrives after a newer change is
 * dropped, so the marks in the editor always belong to the text on screen.
 */
export function useConfigValidation(
  text: string,
  enabled: boolean,
  onIssues: (issues: ConfigIssue[]) => void,
  delay = 600,
): { error: string | null } {
  const [error, setError] = useState<string | null>(null);
  const cb = useRef(onIssues);
  useEffect(() => {
    cb.current = onIssues;
  });
  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    const h = window.setTimeout(() => {
      api<{ ok: boolean; issues: ConfigIssue[] }>("/api/admin/config/validate", {
        method: "POST",
        body: { text },
        signal: ctl.signal,
      })
        .then((r) => {
          if (ctl.signal.aborted) return;
          setError(null);
          cb.current(r.issues ?? []);
        })
        .catch((e) => {
          if (ctl.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
          // A 401 is handled by the app shell (the login comes back); anything else is worth saying.
          if (e instanceof ApiError && e.status === 401) return;
          setError(`The file could not be checked just now: ${(e as Error).message}`);
        });
    }, delay);
    return () => {
      window.clearTimeout(h);
      ctl.abort();
    };
  }, [text, enabled, delay]);
  return { error };
}
