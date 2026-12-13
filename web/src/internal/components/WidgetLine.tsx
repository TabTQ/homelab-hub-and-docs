import { fmtBytes, fmtRate, fmtUptime } from "../../shared/util";
import type { WidgetResponse } from "../../shared/types";

/** One short line under a service name, e.g. "CPU 3% · RAM 31% · LXC 3/6". Errors are shown, never hidden. */
export function widgetSummary(type: string, d: Record<string, any>): string {
  switch (type) {
    case "proxmox":
      return [
        `CPU ${d.cpuPercent}%`,
        `RAM ${d.memory?.percent}%`,
        `LXC ${d.lxc?.running}/${d.lxc?.total}`,
        `VM ${d.vms?.running}/${d.vms?.total}`,
        d.uptimeSeconds ? `up ${fmtUptime(d.uptimeSeconds)}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    case "proxmoxbackupserver": {
      const stores = (d.datastores ?? []) as { name: string; percent: number }[];
      return stores.length ? stores.map((s) => `${s.name} ${s.percent}%`).join(" · ") : "no datastores";
    }
    case "filebrowser":
      return `${fmtBytes(d.usedBytes)} of ${fmtBytes(d.totalBytes)} (${d.percent}%)`;
    case "prometheus":
      return ((d.values ?? []) as { label: string; text: string; unit?: string }[])
        .map(
          (v) =>
            `${v.label} ${v.text}${v.text !== "–" && v.unit ? (/^[%°]/.test(v.unit) ? v.unit : ` ${v.unit}`) : ""}`,
        )
        .join(" · ");
    case "airquality":
      return [
        `AQI ${d.aqi} ${String(d.category ?? "").toLowerCase()}`,
        `PM2.5 ${d.pm25}`,
        `PM10 ${d.pm10}`,
        d.usAqi != null ? `US AQI ${d.usAqi}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    case "qbittorrent":
      return `↓ ${fmtRate(d.downloadBytesPerSec)} ↑ ${fmtRate(d.uploadBytesPerSec)} · ${d.leech} leech · ${d.seed} seed`;
    default:
      return "";
  }
}

const HINTS: Record<string, string> = {
  secret_missing: "secret missing",
  unauthorized: "credentials refused",
  unreachable: "unreachable",
  timeout: "timed out",
  cert_mismatch: "certificate changed",
  bad_response: "unexpected answer",
  not_configured: "needs configuration",
  request: "cannot load",
};

export function WidgetLine({ w }: { w: WidgetResponse | null }) {
  if (!w) return null;
  if (w.state === "error")
    return (
      <span className="wline err" title={w.error?.message}>
        {HINTS[w.error?.code ?? ""] ?? "error"}
      </span>
    );
  const text = w.data ? widgetSummary(w.type, w.data) : "";
  if (w.state === "stale")
    return (
      <span className="wline stale" title={`${text} · ${w.error?.message ?? "stale"}`}>
        {text} · stale
      </span>
    );
  // Air quality colours its line by band (ok / warn / bad) so a bad day stands out on the dashboard.
  const band = w.type === "airquality" && typeof w.data?.band === "string" ? ` band-${w.data.band}` : "";
  return (
    <span className={`wline${band}`} title={text}>
      {text}
    </span>
  );
}
