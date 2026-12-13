// The one request core of the internal apps: JSON in and out, a timeout, abort signals, the CSRF header on writes (primed
// once when the cookie is missing), errors that carry status, code, body and Retry-After, and one global 401 event.
// The public bundles never import this file (scripts/check-public-bundle.mjs forbids XSRF-TOKEN and /api/auth there).

export class ApiError extends Error {
  /** The server's error code ({error: "..."}), when there is one. */
  readonly code: string | null;
  /** Seconds to wait before trying again (429 and 503), from the Retry-After header or the body. */
  readonly retryAfterSeconds: number | null;
  constructor(
    public status: number,
    public body: any,
    message?: string,
    retryAfter?: number | null,
  ) {
    super(message ?? (body && (body.message || body.error)) ?? `HTTP ${status}`);
    this.name = "ApiError";
    this.code = typeof body?.error === "string" ? body.error : null;
    const fromBody = typeof body?.retryAfterSeconds === "number" ? body.retryAfterSeconds : null;
    this.retryAfterSeconds = retryAfter ?? fromBody;
  }
}

/** Fired on window for a 401 that means "your session is gone" (not a wrong password). The app shell shows the login. */
export const UNAUTHORIZED_EVENT = "hub:unauthorized";

/** 401 codes that only mean "that password was wrong": the session is fine, so they must not log anybody out. */
const NOT_A_LOGOUT = new Set(["invalid_credentials", "wrong_password", "bad_password"]);

export const DEFAULT_TIMEOUT_MS = 20_000;

function cookie(name: string): string | null {
  try {
    const m = document.cookie.split("; ").find((c) => c.startsWith(name + "="));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
  } catch {
    return null;
  }
}

export interface RequestOptions {
  method?: string;
  /** JSON body (serialised here). */
  body?: unknown;
  headers?: Record<string, string>;
  /** Aborts the request (TanStack Query passes one per query). */
  signal?: AbortSignal;
  /** Milliseconds before the request is given up; 0 = no timeout. Default 20 s. */
  timeoutMs?: number;
  /** false: a 401 does not fire the global "logged out" event (the login form, password step-ups). */
  authEvent?: boolean;
}

/** Seconds from a Retry-After header (seconds or an HTTP date). */
export function parseRetryAfter(v: string | null, now = Date.now()): number | null {
  if (!v) return null;
  const n = Number(v.trim());
  if (v.trim() !== "" && Number.isFinite(n)) return Math.max(0, Math.ceil(n));
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - now) / 1000));
}

/** "Too many attempts, try again in 12 s." for 429 answers; null for anything else. */
export function tooManyMessage(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.status !== 429) return null;
  const s = e.retryAfterSeconds;
  if (e.code === "busy")
    return s != null ? `The server is busy, try again in ${s} s.` : "The server is busy, try again shortly.";
  return s != null ? `Too many attempts, try again in ${s} s.` : "Too many attempts, try again in a little while.";
}

let priming: Promise<unknown> | null = null;

/** Makes sure the XSRF-TOKEN cookie exists before the first write (one shared request, however many writers ask). */
export function primeCsrf(): Promise<unknown> {
  if (cookie("XSRF-TOKEN")) return Promise.resolve();
  priming ??= fetch("/api/auth/status", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .catch(() => null)
    .finally(() => {
      priming = null;
    });
  return priming;
}

/** Joins the caller's signal and the timeout into one. */
function withTimeout(
  signal: AbortSignal | undefined,
  ms: number,
): { signal: AbortSignal | undefined; timedOut: () => boolean; done: () => void } {
  if (!ms) return { signal, timedOut: () => false, done: () => {} };
  const ctl = new AbortController();
  let timedOut = false;
  const t = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, ms);
  const onAbort = () => ctl.abort();
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: ctl.signal,
    timedOut: () => timedOut,
    done: () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

interface SendOptions extends RequestOptions {
  /** A body that is sent as it is (FormData). */
  rawBody?: BodyInit;
  /** Accept header; anything but JSON leaves the successful response unread for the caller. */
  accept?: string;
}

/** The one place a request is sent. Returns the parsed body and the headers, or throws ApiError. */
export async function send(
  path: string,
  opts: SendOptions = {},
): Promise<{ body: any; headers: Headers; response: Response }> {
  const method = (opts.method ?? "GET").toUpperCase();
  const h: Record<string, string> = { Accept: opts.accept ?? "application/json", ...opts.headers };
  let body: BodyInit | undefined = opts.rawBody;
  if (opts.body !== undefined) {
    h["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  if (method !== "GET" && method !== "HEAD") {
    if (!cookie("XSRF-TOKEN")) await primeCsrf();
    const t = cookie("XSRF-TOKEN");
    if (t) h["X-XSRF-TOKEN"] = t;
  }
  const to = withTimeout(opts.signal, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(path, { method, headers: h, credentials: "same-origin", body, signal: to.signal });
  } catch (e) {
    to.done();
    if (opts.signal?.aborted) throw e; // the caller cancelled: let them see the AbortError
    if (to.timedOut()) throw new ApiError(0, { error: "timeout" }, "The server took too long to answer. Try again.");
    throw new ApiError(0, { error: "network" }, "Cannot reach the server. Is it running?");
  }
  to.done();
  const wantsRaw = opts.accept !== undefined && !opts.accept.startsWith("application/json");
  if (res.ok && wantsRaw) return { body: null, headers: res.headers, response: res };
  const text = await res.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text.slice(0, 200) };
    }
  }
  if (!res.ok) {
    const err = new ApiError(res.status, parsed, undefined, parseRetryAfter(res.headers?.get("Retry-After") ?? null));
    if (res.status === 401 && opts.authEvent !== false && !NOT_A_LOGOUT.has(err.code ?? "")) {
      window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT, { detail: { path } }));
    }
    throw err;
  }
  return { body: parsed, headers: res.headers, response: res };
}

export async function api<T = any>(path: string, opts: RequestOptions = {}): Promise<T> {
  return (await send(path, opts)).body as T;
}

/** Like api(), but also returns the response headers (the portfolio editor reads X-Public-Site). */
export async function apiWithHeaders<T = any>(
  path: string,
  opts: RequestOptions = {},
): Promise<{ data: T; headers: Headers }> {
  const r = await send(path, opts);
  return { data: r.body as T, headers: r.headers };
}

/** A file download (PDF, CSV): the body as a Blob. Errors are JSON and become ApiError like everywhere else. */
export async function apiBlob(path: string, accept: string, opts: RequestOptions = {}): Promise<Blob> {
  const r = await send(path, { ...opts, accept: `${accept}, application/json`, timeoutMs: opts.timeoutMs ?? 60_000 });
  return r.response.blob();
}

/** multipart/form-data upload with the CSRF header (Docs: images, attachments, webapp bundles). No timeout: files can be big. */
export async function upload<T = any>(
  path: string,
  file: Blob,
  fileName: string,
  fields: Record<string, string> = {},
): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("file", file, fileName);
  return (await send(path, { method: "POST", rawBody: form, timeoutMs: 0 })).body as T;
}
