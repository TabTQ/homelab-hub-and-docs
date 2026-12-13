import { useCallback, useEffect, useRef, useState } from "react";
import { confirmLeave } from "./unsaved";

/**
 * The app's route from location.hash. A hash change while a page has unsaved changes asks first (useUnsavedGuard); if
 * the person stays, the old hash is put back without a second history entry and the route does not change.
 */
export function useHashRoute<T>(parse: (hash: string) => T): [T, (hash: string) => void] {
  const parseRef = useRef(parse);
  useEffect(() => {
    parseRef.current = parse;
  });
  const [route, setRoute] = useState<T>(() => parse(location.hash));
  const last = useRef(location.hash);
  useEffect(() => {
    const h = () => {
      if (location.hash === last.current) return;
      if (!confirmLeave()) {
        history.replaceState(history.state, "", last.current || location.pathname + location.search);
        return;
      }
      last.current = location.hash;
      setRoute(parseRef.current(location.hash));
    };
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  const go = useCallback((hash: string) => {
    if (location.hash !== hash) location.hash = hash;
  }, []);
  return [route, go];
}
