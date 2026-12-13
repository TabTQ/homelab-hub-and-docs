import { Component, type ErrorInfo, type ReactNode } from "react";
import { isChunkLoadError, reloadOnceForChunkError } from "./chunkReload";

interface Props {
  children: ReactNode;
  /** What failed, for the message ("the Config page"). */
  label?: string;
  /** Smaller box for a page inside the shell instead of a whole-screen message. */
  inline?: boolean;
}
interface State {
  error: Error | null;
  reloading: boolean;
}

/**
 * Catches a render error or a failed lazy import, so one broken page never turns the whole app white. A failed chunk
 * (a deploy renamed the files) reloads the page once; everything else shows the message with Reload and Try again.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, reloading: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (isChunkLoadError(error) && reloadOnceForChunkError()) {
      this.setState({ reloading: true });
      return;
    }
    console.error("UI error", error, info.componentStack);
  }

  render(): ReactNode {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkLoadError(error);
    const what = this.props.label ?? "this page";
    const box = (
      <div className="login error-box" role="alert">
        <h2>{reloading ? "Updating…" : chunk ? "A new version is available" : `Something went wrong in ${what}`}</h2>
        <p className="sub">
          {reloading
            ? "The app was updated while it was open. Loading the new version."
            : chunk
              ? "The app was updated while it was open, so part of it could not be loaded. Reload to get the new version."
              : error.message || String(error)}
        </p>
        {!reloading && (
          <div className="mrow-inline">
            <button className="btn pri" onClick={() => location.reload()}>
              Reload
            </button>
            {!chunk && (
              <button className="btn" onClick={() => this.setState({ error: null })}>
                Try again
              </button>
            )}
          </div>
        )}
      </div>
    );
    return this.props.inline ? box : <div className="wrap">{box}</div>;
  }
}
