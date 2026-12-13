export type ThemeChoice = "system" | "light" | "dark";
const KEY = "hub-theme";
const QUERY = "(prefers-color-scheme: light)";

/** Dark is the default. A stored "system", "light" or "dark" wins. */
export function loadTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "system" ? v : "dark";
  } catch {
    return "dark";
  }
}

/** Browser chrome colour per theme (the page background). The boot script in shared/theme-boot.js uses the same values. */
export const THEME_COLORS = { dark: "#0b1215", light: "#f3f5f4" } as const;

function setThemeColor(light: boolean): void {
  let m = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!m) {
    m = document.createElement("meta");
    m.name = "theme-color";
    document.head.appendChild(m);
  }
  m.content = light ? THEME_COLORS.light : THEME_COLORS.dark;
}

let stopWatching: (() => void) | null = null;

function osPrefersLight(): boolean {
  return !!window.matchMedia?.(QUERY).matches;
}

/**
 * Dark removes the attribute, light sets data-theme="light",
 * and system sets it only while the OS prefers light. In system mode it also follows OS changes.
 */
export function applyTheme(t: ThemeChoice): void {
  const root = document.documentElement;
  stopWatching?.();
  stopWatching = null;
  const set = (light: boolean) => {
    if (light) root.dataset.theme = "light";
    else root.removeAttribute("data-theme");
    setThemeColor(light);
  };
  if (t === "system") {
    set(osPrefersLight());
    const mq = window.matchMedia?.(QUERY);
    if (mq?.addEventListener) {
      const on = () => set(mq.matches);
      mq.addEventListener("change", on);
      stopWatching = () => mq.removeEventListener("change", on);
    }
  } else {
    set(t === "light");
  }
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* private window: the choice just is not remembered */
  }
}

export function nextTheme(t: ThemeChoice): ThemeChoice {
  return t === "dark" ? "light" : t === "light" ? "system" : "dark";
}

/** Text for the theme button: Dark, Light or System. (Older builds called them Stone and Parchment; the stored values were always dark | light | system.) */
export function themeLabel(t: ThemeChoice): string {
  return t === "dark" ? "Dark" : t === "light" ? "Light" : "System";
}
