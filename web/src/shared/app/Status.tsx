import type { ReactNode } from "react";

/** The one "Loading…" line every page uses (role=status, so screen readers hear it once). */
export function Loading({ children = "Loading…", block }: { children?: ReactNode; block?: boolean }) {
  const line = (
    <p className="sub" role="status" style={block ? { marginTop: 40 } : undefined}>
      {children}
    </p>
  );
  return block ? <div className="wrap">{line}</div> : line;
}

/** An error banner with an optional Try again. */
export function ErrorBanner({ message, onRetry }: { message: ReactNode; onRetry?: () => void }) {
  return (
    <div className="banner bad" role="alert">
      {message}{" "}
      {onRetry && (
        <button className="btn sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** Full-screen "cannot reach the server" with Try again (before the shell can show). */
export function Offline({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="wrap">
      <div className="login" role="alert">
        <h2>Cannot reach the server</h2>
        <p className="sub">{message}</p>
        <button className="btn" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  );
}
