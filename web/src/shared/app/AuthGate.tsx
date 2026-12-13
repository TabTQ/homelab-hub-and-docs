import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, UNAUTHORIZED_EVENT } from "../api";
import { Login } from "../components/Login";
import { qk } from "../query";
import { Loading, Offline } from "./Status";

export interface AuthStatus {
  authenticated: boolean;
  mode: "all" | "edit" | "none";
  passwordConfigured: boolean;
}

export interface AuthContext {
  auth: AuthStatus;
  /** Show the sign-in form (a request answered 401). Also fired for every 401 by the request core. */
  onUnauthorized: () => void;
  onLogout: () => void;
}

/**
 * Asks /api/auth/status, then shows the sign-in form or the app. Any 401 from the request core (the global
 * "hub:unauthorized" event) brings the form back; signing in again returns to the same page.
 * `needsLogin` decides per app: the hub only asks in mode "all", Docs in every mode but "none".
 */
export function AuthGate({
  brand,
  hashVariable,
  needsLogin,
  loginExtra,
  children,
}: {
  brand?: string;
  hashVariable?: string;
  needsLogin: (a: AuthStatus) => boolean;
  loginExtra?: ReactNode;
  children: (ctx: AuthContext) => ReactNode;
}) {
  const qc = useQueryClient();
  const [forceLogin, setForceLogin] = useState(false);
  const status = useQuery({
    queryKey: qk.authStatus,
    queryFn: ({ signal }) => api<AuthStatus>("/api/auth/status", { signal, authEvent: false }),
    staleTime: Infinity,
    retry: 1,
  });
  const auth = status.data;
  const onUnauthorized = useCallback(() => {
    if (auth && auth.mode === "none") return; // nothing to sign in to
    setForceLogin(true);
  }, [auth]);
  useEffect(() => {
    const h = () => onUnauthorized();
    window.addEventListener(UNAUTHORIZED_EVENT, h);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, h);
  }, [onUnauthorized]);
  const reload = useCallback(() => {
    void qc.invalidateQueries({ queryKey: qk.authStatus });
  }, [qc]);
  const onLogout = useCallback(() => {
    api("/api/auth/logout", { method: "POST" })
      .catch(() => undefined) // signed out either way: the status read below tells the truth
      .finally(() => {
        setForceLogin(false);
        // Drop everything read with the old session, mark it signed out at once (the form shows without waiting), then
        // ask the server. qc.clear() alone also dropped the status query, so nothing was asked again and the app stayed.
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
        qc.setQueryData<AuthStatus>(qk.authStatus, (a) => (a ? { ...a, authenticated: false } : a));
        reload();
      });
  }, [qc, reload]);

  if (status.isError && !auth)
    return <Offline message={(status.error as Error).message} onRetry={() => void status.refetch()} />;
  if (!auth) return <Loading block />;
  if (forceLogin || needsLogin(auth)) {
    return (
      <>
        <Login
          brand={brand}
          hashVariable={hashVariable}
          passwordConfigured={auth.passwordConfigured}
          onLoggedIn={() => {
            setForceLogin(false);
            reload();
            // Everything that failed with 401 meanwhile is read again.
            void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
          }}
        />
        {loginExtra}
      </>
    );
  }
  return <>{children({ auth, onUnauthorized, onLogout })}</>;
}
