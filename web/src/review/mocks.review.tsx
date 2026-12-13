// Renders the real Homelab Hub UI (the same components that ship) against sample data and saves each screen as a static
// HTML file that opens straight from disk, with the compiled stylesheet next to it. No server, no browser needed.
import { act, render } from "@testing-library/react";
import { writeFileSync, mkdirSync } from "node:fs";
import { describe, it } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { App } from "../internal/App";
import { Root } from "../shared/app/Root";
import { createQueryClient } from "../shared/query";

const OUT = `${process.cwd()}/../docs/review/`;
const H = 3600_000;
const now = Date.parse("2026-12-12T04:00:00Z");

const item = (id: string, name: string, href: string | null, opts: Partial<Record<string, any>> = {}) => ({
  kind: "item",
  id,
  name,
  href,
  icon: null,
  description: null,
  action: null,
  widget: null,
  statusId: `item:${id}`,
  ...opts,
});

const dashboard = {
  title: "Homelab",
  theme: "dark",
  pinned: ["wake-nas", "pve-guest-100"],
  widgets: [
    { type: "resources", options: { cpu: "true", memory: "true", disk: "/", cputemp: "true", uptime: "true" } },
    { type: "search", options: { provider: "duckduckgo" } },
  ],
  groups: [
    {
      kind: "group",
      id: "g0",
      name: "Proxmox",
      entries: [
        item("g0.0", "Proxmox VE", "https://192.0.2.102:8006", { widget: "proxmox" }),
        item("g0.1", "Backup Server", "https://192.0.2.103:8007", { widget: "proxmoxbackupserver" }),
        item("g0.2", "Prometheus", "http://192.0.2.110:9090", { widget: "prometheus" }),
      ],
    },
    {
      kind: "group",
      id: "g1",
      name: "Home",
      entries: [
        item("g1.0", "Air outside", null, { widget: "airquality", statusId: null, description: "Delhi" }),
        item("g1.1", "Grafana", "http://192.0.2.110:3000"),
        item("g1.2", "qBittorrent", "http://192.0.2.120:8080", { widget: "qbittorrent" }),
        item("g1.3", "Jellyfin", "http://192.0.2.121:8096"),
      ],
    },
    {
      kind: "group",
      id: "g2",
      name: "Network",
      entries: [
        item("g2.0", "Router", "http://192.0.2.1"),
        item("g2.1", "Pi-hole", "http://192.0.2.5/admin"),
        item("g2.2", "Wake NAS", null, { action: "wake-nas", statusId: "action:wake-nas" }),
      ],
    },
  ],
  actions: [
    {
      id: "wake-nas",
      label: "Wake NAS",
      confirm: "click",
      statusId: "action:wake-nas",
      type: "wol",
      mac: "AA:BB:CC:DD:EE:FF",
    },
    {
      id: "pve-guest-100",
      label: "Apps LXC",
      confirm: "click",
      statusId: null,
      type: "proxmox-guest",
      node: "pve",
      kind: "lxc",
      vmid: 100,
    },
  ],
  machines: [],
  config: { health: "ok", errors: 0, warnings: 0, missingSecrets: [], loadedAt: new Date(now).toISOString() },
  features: { terminal: true, docker: true },
  docsUrl: "http://docs.lan",
  portfolioUrl: null,
};

const states: Record<string, string> = {
  "item:g0.0": "up",
  "item:g0.1": "up",
  "item:g0.2": "up",
  "item:g1.1": "up",
  "item:g1.2": "degraded",
  "item:g1.3": "down",
  "item:g2.0": "up",
  "item:g2.1": "up",
  "action:wake-nas": "unknown",
};
const status = Object.fromEntries(
  Object.entries(states).map(([id, state]) => [
    id,
    {
      id,
      state,
      latencyMs: state === "up" ? 4 : null,
      detail: state === "down" ? "connection refused" : null,
      checkedAt: new Date(now).toISOString(),
      since: new Date(now - 3 * H).toISOString(),
    },
  ]),
);

const widgets: Record<string, any> = {
  "g0.0": {
    cpuPercent: 7,
    memory: { percent: 41 },
    lxc: { running: 5, total: 6 },
    vms: { running: 1, total: 2 },
    uptimeSeconds: 1_270_000,
  },
  "g0.1": { datastores: [{ name: "backups", percent: 63 }] },
  "g0.2": {
    values: [
      { label: "CPU", text: "12.4", unit: "%" },
      { label: "Temp", text: "48", unit: "°C" },
      { label: "Targets", text: "11", unit: "" },
    ],
  },
  "g1.0": { aqi: 346, category: "Very poor", band: "bad", pm25: 180.4, pm10: 262, usAqi: 231 },
  "g1.2": { downloadBytesPerSec: 3_400_000, uploadBytesPerSec: 410_000, leech: 2, seed: 14 },
};

/** A believable timeline: mostly up, with the given outages as [startHoursAgo, lengthMinutes]. */
function summary(hours: number, outages: [number, number][], degraded: [number, number][] = []) {
  const from = now - hours * H;
  const marks = [
    ...outages.map(([a, m]) => ["DOWN", a, m] as const),
    ...degraded.map(([a, m]) => ["DEGRADED", a, m] as const),
  ]
    .filter(([, a]) => a <= hours)
    .sort((x, y) => y[1] - x[1]);
  const segments: { state: string; fromMs: number; toMs: number }[] = [];
  let t = from;
  let downMs = 0;
  for (const [state, a, m] of marks) {
    const s = now - a * H,
      e = Math.min(now, s + m * 60_000);
    if (s > t) segments.push({ state: "UP", fromMs: t, toMs: s });
    segments.push({ state, fromMs: Math.max(s, from), toMs: e });
    if (state === "DOWN") downMs += e - Math.max(s, from);
    t = e;
  }
  if (t < now) segments.push({ state: "UP", fromMs: t, toMs: now });
  const total = now - from;
  return {
    uptimePercent: Math.round((1000 * (total - downMs)) / total) / 10,
    upMs: total - downMs,
    downMs,
    incidents: marks.filter(([s]) => s === "DOWN").length,
    segments,
  };
}
const history = (hours: number) => ({
  hours,
  from: new Date(now - hours * H).toISOString(),
  to: new Date(now).toISOString(),
  items: {
    "item:g0.0": summary(hours, [[150, 22]]),
    "item:g0.1": summary(hours, []),
    "item:g0.2": summary(hours, [[40, 8]]),
    "item:g1.1": summary(hours, [
      [40, 8],
      [500, 95],
    ]),
    "item:g1.2": summary(
      hours,
      [[300, 30]],
      [
        [6, 50],
        [70, 120],
      ],
    ),
    "item:g1.3": summary(hours, [
      [3, 180],
      [20, 45],
      [160, 60],
    ]),
    "item:g2.0": summary(hours, []),
    "item:g2.1": summary(hours, [[610, 15]]),
  },
});

function route(url: string): any {
  const u = new URL(url, "http://hub.lan");
  if (u.pathname === "/api/member/context") return [404, { error: "not_found" }];
  if (u.pathname === "/api/auth/status") return [200, { authenticated: true, mode: "all", passwordConfigured: true }];
  if (u.pathname === "/api/dashboard") return [200, dashboard];
  if (u.pathname === "/api/status") return [200, { items: status }];
  if (u.pathname === "/api/status/history") return [200, history(Number(u.searchParams.get("hours") ?? 24))];
  if (u.pathname === "/api/widgets/info/resources")
    return [
      200,
      {
        state: "ok",
        type: "resources",
        data: {
          cpu: { percent: 18 },
          memory: { percent: 46 },
          disk: { path: "/", percent: 52 },
          cputemp: { value: 51, unit: "C" },
          uptime: { seconds: 864_000 },
        },
      },
    ];
  const m = u.pathname.match(/^\/api\/widgets\/item\/(.+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    return [
      200,
      {
        state: "ok",
        type: dashboard.groups.flatMap((g) => g.entries).find((e: any) => e.id === id)?.widget,
        data: widgets[id],
        fetchedAt: new Date(now).toISOString(),
      },
    ];
  }
  return [404, { error: "not_found" }];
}

function installFakes() {
  (globalThis as any).fetch = async (input: string) => {
    const [code, body] = route(String(input));
    return new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
  };
  (globalThis as any).EventSource = class {
    onerror: any;
    private l: Record<string, (e: any) => void> = {};
    constructor() {
      setTimeout(() => this.l.snapshot?.({ data: JSON.stringify({ items: status }) }), 0);
    }
    addEventListener(name: string, fn: (e: any) => void) {
      this.l[name] = fn;
    }
    close() {}
  };
  Object.defineProperty(document, "cookie", { configurable: true, get: () => "XSRF-TOKEN=mock" });
  window.matchMedia =
    window.matchMedia ??
    ((q: string) =>
      ({
        matches: q.includes("dark"),
        media: q,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        onchange: null,
        dispatchEvent: () => false,
      }) as any);
}

const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

function save(file: string, title: string, note: string) {
  mkdirSync(OUT, { recursive: true });
  const theme = document.documentElement.getAttribute("data-theme") ?? "dark";
  const html = `<!doctype html>
<html lang="en" data-theme="${theme}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Homelab Hub v2 mock</title>
<link rel="stylesheet" href="assets/hub.css"><link rel="stylesheet" href="assets/mock.css"></head>
<body><div class="mock-note">Static mock of the real v2 UI rendered with sample data · ${note} · <a href="index.html">Back to the summary</a></div>
<div id="root">${document.getElementById("root")!.innerHTML}</div></body></html>
`;
  writeFileSync(OUT + file, html);
}

describe("review mocks", () => {
  it("renders the dashboard and the uptime page", async () => {
    installFakes();
    document.body.innerHTML = '<div id="root"></div>';
    location.hash = "#/";
    const root = document.getElementById("root")!;
    render(
      <Root client={createQueryClient()}>
        <App />
      </Root>,
      { container: root },
    );
    await wait(400);
    save("mock-dashboard.html", "Dashboard", "new: Prometheus and air quality widgets, Uptime in the menu");
    await act(async () => {
      location.hash = "#/uptime";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await wait(600);
    save("mock-uptime.html", "Uptime", "new page: worst first, 24 h window");
    const week = Array.from(document.querySelectorAll<HTMLButtonElement>(".pillseg button")).find(
      (b) => b.textContent === "7 days",
    );
    await act(async () => {
      week?.click();
    });
    await wait(400);
    save("mock-uptime-7d.html", "Uptime, 7 days", "the same page with the 7 day window");
  });
});

describe("review mocks: budget export", () => {
  it("renders the export dialog with the new CSV button", async () => {
    const { ExportDialog } = await import("../internal/budget/Panels");
    const { ToastProvider } = await import("../shared/components/Toast");
    const people = [
      { id: 1, name: "Tabish", archived: false },
      { id: 2, name: "Flatmate", archived: false },
    ];
    const statement = {
      from: "2026-12-01",
      to: "2026-12-31",
      people,
      expenses: [],
      settlements: [{}],
      statement: {
        rows: [],
        totals: {},
        expenseCount: 14,
        expenseTotalPaise: 4_812_350,
        hasSettlements: true,
        openingTransfers: [{ fromId: 2, toId: 1, paise: 120_000 }],
        transfers: [{ fromId: 2, toId: 1, paise: 1_045_500 }],
      },
    };
    (globalThis as any).fetch = async () =>
      new Response(JSON.stringify(statement), { status: 200, headers: { "Content-Type": "application/json" } });
    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById("root")!;
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <ExportDialog
            month="2026-12"
            today="2026-12-12"
            people={people}
            onClose={() => {}}
            onUnauthorized={() => {}}
          />
        </ToastProvider>
      </QueryClientProvider>,
      { container: root },
    );
    await wait(600);
    save("mock-budget-export.html", "Budget export", "new: CSV next to the PDF");
  });
});
