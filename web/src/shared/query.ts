import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

/** Client errors (4xx) do not get better by asking again; network errors, timeouts and 5xx do. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  if (error instanceof DOMException && error.name === "AbortError") return false;
  return failureCount < 3;
}

/** 1 s, 2 s, 4 s … up to 15 s, with a little jitter so many tabs do not retry in step. */
export function retryDelay(attempt: number): number {
  return Math.min(15_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

/** One per app (created in main.tsx). Background refetch on focus is off: SSE and explicit refreshes keep data fresh. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { refetchOnWindowFocus: false, retry: shouldRetry, retryDelay, staleTime: 5_000 },
      mutations: { retry: false },
    },
  });
}

/** Query keys of the internal apps, in one place so invalidation always names the same thing. */
export const qk = {
  authStatus: ["auth", "status"] as const,
  dashboard: ["dashboard"] as const,
  status: ["status"] as const,
  widget: (url: string) => ["widget", url] as const,
  config: ["config"] as const,
  configVersions: ["config", "versions"] as const,
  budgetMonth: (month: string, member: boolean) => ["budget", "month", month, member ? "member" : "admin"] as const,
  dockerConfig: ["docker", "config"] as const,
  dockerContainers: (host: string) => ["docker", "containers", host] as const,
  dockerStacks: (host: string) => ["docker", "stacks", host] as const,
  dockerStats: (host: string) => ["docker", "stats", host] as const,
  dockerJobs: ["docker", "jobs"] as const,
  dockerAudit: ["docker", "audit"] as const,
  uptime: (window: string) => ["uptime", window] as const,
  docsTree: ["docs", "tree"] as const,
  docsConfig: ["docs", "config"] as const,
  docsPublishStatus: ["docs", "publish-status"] as const,
  docsRoutes: ["docs", "routes"] as const,
  docsGithub: ["docs", "github"] as const,
  portfolioPublish: ["portfolio", "publish-status"] as const,
  portfolioConfig: ["portfolio", "config"] as const,
};
