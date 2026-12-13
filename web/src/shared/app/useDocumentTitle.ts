import { useEffect } from "react";

/** "Config · Homelab Hub": the page first, so a row of tabs stays readable. A prefix ("(2) ") can carry a count. */
export function useDocumentTitle(page: string | null | undefined, app: string, prefix = ""): void {
  useEffect(() => {
    document.title = prefix + (page ? `${page} · ${app}` : app);
  }, [page, app, prefix]);
}
