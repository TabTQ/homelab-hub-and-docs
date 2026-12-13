import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { ToastProvider } from "../components/Toast";
import { installChunkReload } from "./chunkReload";
import { ErrorBoundary } from "./ErrorBoundary";

/** What every internal app's main.tsx renders: one QueryClient, toasts, and an error boundary around everything. */
export function Root({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <StrictMode>
      <ErrorBoundary label="the app">
        <QueryClientProvider client={client}>
          <ToastProvider>{children}</ToastProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>
  );
}

export { installChunkReload };
