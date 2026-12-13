import { useEffect } from "react";

/**
 * Shows how many services are down outside the page: a red count on the favicon and, in the installed app, the app
 * badge (navigator.setAppBadge). Nothing is shown when everything is up. The title count is set by the page title.
 */
export function useDownIndicator(down: number, iconUrl = "/icons/icon-192.png"): void {
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (down > 0) nav.setAppBadge?.(down).catch(() => undefined);
    else nav.clearAppBadge?.().catch(() => undefined);
  }, [down]);

  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) return;
    const original = link.dataset.original ?? link.href;
    link.dataset.original = original;
    if (down <= 0) {
      link.href = original;
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d");
      if (!g) return;
      g.drawImage(img, 0, 0, 64, 64);
      g.fillStyle = "#d64541";
      g.beginPath();
      g.arc(44, 20, 20, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#fff";
      g.font = "bold 26px sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(down > 9 ? "9+" : String(down), 44, 21);
      link.href = c.toDataURL("image/png");
    };
    img.src = iconUrl;
    return () => {
      cancelled = true;
    };
  }, [down, iconUrl]);
}
