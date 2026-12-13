// After a deploy, an open tab still points at the old build's chunk names, which no longer exist. The first failed lazy
// import reloads the page once to fetch the new build; a second failure inside a minute shows the error instead, so a
// broken build can never put the browser in a reload loop.

const KEY = "hub:chunk-reload-at";
const WINDOW_MS = 60_000;

const CHUNK_PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
  /ChunkLoadError/i,
  /Loading chunk [\w-]+ failed/i,
];

export function isChunkLoadError(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e ?? "");
  return CHUNK_PATTERNS.some((p) => p.test(msg));
}

/** Reloads once per minute at most. Returns true when a reload was started. */
export function reloadOnceForChunkError(
  storage: Pick<Storage, "getItem" | "setItem"> | null = safeSession(),
  reload: () => void = () => location.reload(),
  now = Date.now(),
): boolean {
  try {
    const last = Number(storage?.getItem(KEY) ?? 0);
    if (last && now - last < WINDOW_MS) return false;
    storage?.setItem(KEY, String(now));
  } catch {
    return false; // no sessionStorage: never reload automatically, show the error
  }
  reload();
  return true;
}

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Vite fires this when a preload of a lazy chunk fails; one reload fetches the new build. */
export function installChunkReload(): void {
  window.addEventListener("vite:preloadError", (e) => {
    if (reloadOnceForChunkError()) e.preventDefault();
  });
}
