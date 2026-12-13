import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../shared/fonts";
import "../shared/styles.css";
import { ToastProvider } from "../shared/components/Toast";
import { PortfolioShell } from "../shared/portfolio/PortfolioShell";
import { applyHead } from "../shared/portfolio/seo";
import { applyTheme, loadTheme } from "../shared/theme";
import { staticDataFile } from "../shared/docs/static";
import type { Portfolio, SnapshotEnvelope } from "../shared/types";

async function load(): Promise<Portfolio> {
  // Static copy (GitHub Pages): the shell names a JSON file next to the page. Otherwise the API, as before.
  const file = staticDataFile();
  const r = await fetch(file ?? "/api/public/portfolio", { headers: { Accept: "application/json" } });
  if (r.status === 503) throw new Error("The portfolio is not published yet. Please check back soon.");
  if (!r.ok) throw new Error(`The portfolio could not be loaded (HTTP ${r.status}).`);
  return ((await r.json()) as SnapshotEnvelope).data;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <ToastProvider>{children}</ToastProvider>
    </StrictMode>
  );
}

// Apply the stored theme right away, so the loading and error screens are themed too. The shell takes over after that.
applyTheme(loadTheme());
const el = document.getElementById("root")!;
const root = createRoot(el);
// A build from a snapshot puts the main sections into #root as plain HTML (vite.public.config.ts). That stays on screen
// until the data has loaded; otherwise a loading line replaces the name-and-description fallback.
if (!el.hasAttribute("data-prerendered"))
  root.render(
    <Frame>
      <div className="wrap">
        <p className="sub" style={{ marginTop: 40 }} role="status">
          Loading…
        </p>
      </div>
    </Frame>,
  );

load().then(
  (data) => {
    applyHead(data);
    el.removeAttribute("data-prerendered");
    root.render(
      <Frame>
        <PortfolioShell data={data} />
      </Frame>,
    );
  },
  (e: Error) => {
    root.render(
      <Frame>
        <div className="wrap">
          <div className="login" role="alert">
            <h2>Portfolio unavailable</h2>
            <p className="sub">{e.message}</p>
          </div>
        </div>
      </Frame>,
    );
  },
);
