import { useEffect } from "react";
import { useToast } from "../components/Toast";

/**
 * Registers the service worker (only where the browser allows one: https or localhost) and, when a deploy brings a new
 * one, shows "New version available" with Reload. Reload tells the waiting worker to take over, then reloads once.
 * It also looks for a new version every 30 minutes and whenever the tab comes back.
 */
const reloadPage = () => location.reload();

export function useServiceWorkerUpdates(url = "/sw.js", reload: () => void = reloadPage): void {
  const toast = useToast();
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !window.isSecureContext) return;
    let reg: ServiceWorkerRegistration | null = null;
    let reloading = false;
    // The very first worker also takes control (clients.claim), which fires "controllerchange" while the page is in use.
    // Only a worker that replaces an earlier one is a new version worth a reload; the first install must not reload
    // the page under someone typing their password.
    let hadController = !!navigator.serviceWorker.controller;
    let shown = false;
    const offer = (w: ServiceWorker) => {
      if (shown) return;
      shown = true;
      toast.info("New version available.", {
        duration: 0,
        action: {
          label: "Reload",
          run: () => {
            hadController = true;
            w.postMessage({ type: "SKIP_WAITING" });
            // If the worker is already active somehow, still reload.
            window.setTimeout(reload, 3000);
          },
        },
      });
    };
    const watch = (r: ServiceWorkerRegistration) => {
      // A worker already waiting from an earlier visit.
      if (r.waiting && navigator.serviceWorker.controller) offer(r.waiting);
      r.addEventListener("updatefound", () => {
        const w = r.installing;
        w?.addEventListener("statechange", () => {
          // "installed" with a controller = an update (without one it is the very first install).
          if (w.state === "installed" && navigator.serviceWorker.controller) offer(w);
        });
      });
    };
    const onController = () => {
      if (reloading || !hadController) {
        hadController = true; // from now on a change of worker is an update
        return;
      }
      reloading = true;
      reload();
    };
    const check = () => {
      if (!document.hidden) reg?.update().catch(() => undefined);
    };
    navigator.serviceWorker.addEventListener("controllerchange", onController);
    const start = () => {
      navigator.serviceWorker
        .register(url)
        .then((r) => {
          reg = r;
          watch(r);
        })
        .catch(() => undefined); // not installable here; the site works anyway
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    const timer = window.setInterval(check, 30 * 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onController);
      window.removeEventListener("load", start);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [toast, url, reload]);
}
