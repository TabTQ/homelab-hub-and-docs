// Small fetch wrapper: JSON in and out, CSRF header from the XSRF-TOKEN cookie, errors that carry status and body.

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: any,
    message?: string,
  ) {
    super(message ?? (body && (body.message || body.error)) ?? `HTTP ${status}`);
  }
}

function cookie(name: string): string | null {
  try {
    const m = document.cookie.split("; ").find((c) => c.startsWith(name + "="));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
  } catch {
    return null;
  }
}

interface Opts {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/** The one place a request is sent: CSRF header on writes, JSON parsing, and errors that carry status and body. */
async function send(
  path: string,
  method: string,
  headers: Record<string, string>,
  body?: BodyInit,
): Promise<{ body: any; headers: Headers }> {
  const h: Record<string, string> = { Accept: "application/json", ...headers };
  if (method !== "GET") {
    const t = cookie("XSRF-TOKEN");
    if (t) h["X-XSRF-TOKEN"] = t;
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers: h, credentials: "same-origin", body });
  } catch {
    throw new ApiError(0, null, "Cannot reach the server. Is it running?");
  }
  const text = await res.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text.slice(0, 200) };
    }
  }
  if (!res.ok) throw new ApiError(res.status, parsed);
  return { body: parsed, headers: res.headers };
}

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const headers = {
    ...(opts.headers ?? {}),
    ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
  };
  return (
    await send(path, opts.method ?? "GET", headers, opts.body === undefined ? undefined : JSON.stringify(opts.body))
  ).body as T;
}

/** Makes sure the XSRF-TOKEN cookie exists before the first write. */
export function primeCsrf(): Promise<unknown> {
  return api("/api/auth/status").catch(() => null);
}

/** Like api(), but also returns the response headers (the portfolio editor reads X-Public-Site). */
export async function apiWithHeaders<T = any>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<{ data: T; headers: Headers }> {
  const headers: Record<string, string> = opts.body !== undefined ? { "Content-Type": "application/json" } : {};
  const r = await send(
    path,
    opts.method ?? "GET",
    headers,
    opts.body === undefined ? undefined : JSON.stringify(opts.body),
  );
  return { data: r.body as T, headers: r.headers };
}

/** multipart/form-data upload with the CSRF header (Docs: images, attachments, webapp bundles). */
export async function upload<T = any>(
  path: string,
  file: Blob,
  fileName: string,
  fields: Record<string, string> = {},
): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("file", file, fileName);
  return (await send(path, "POST", {}, form)).body as T;
}
