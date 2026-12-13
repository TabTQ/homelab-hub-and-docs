import { useCallback, useEffect, useState } from "react";
import { applyTheme, loadTheme, nextTheme, type ThemeChoice } from "../theme";

/** The saved theme (Stone, Parchment or System), applied to the page and the browser's theme-color, and a cycle step. */
export function useTheme(): [ThemeChoice, () => void] {
  const [theme, setTheme] = useState<ThemeChoice>(loadTheme);
  useEffect(() => applyTheme(theme), [theme]);
  const cycle = useCallback(() => setTheme((t) => nextTheme(t)), []);
  return [theme, cycle];
}
