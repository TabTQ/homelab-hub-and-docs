import { describe, expect, it } from "vitest";
import { byWorst, duration, lights, percent } from "./uptime";
import type { DashboardView } from "../shared/types";

const view = {
  groups: [
    {
      kind: "group",
      id: "g0",
      name: "Proxmox",
      entries: [
        { kind: "item", id: "g0.0", name: "PVE", statusId: "item:g0.0" },
        { kind: "item", id: "g0.1", name: "No light", statusId: null },
        {
          kind: "group",
          id: "g0.2",
          name: "Pi",
          entries: [{ kind: "item", id: "g0.2.0", name: "Grafana", statusId: "item:g0.2.0" }],
        },
      ],
    },
  ],
  actions: [
    { id: "wake", label: "Wake NAS", statusId: "action:wake" },
    { id: "off", label: "Off", statusId: null },
  ],
} as unknown as DashboardView;

describe("uptime helpers", () => {
  it("lists every light with its group path, items first, then actions", () => {
    expect(lights(view)).toEqual([
      { id: "item:g0.0", name: "PVE", group: "Proxmox" },
      { id: "item:g0.2.0", name: "Grafana", group: "Proxmox › Pi" },
      { id: "action:wake", name: "Wake NAS", group: "Actions" },
    ]);
  });
  it("formats percentages and durations", () => {
    expect(percent(null)).toBe("–");
    expect(percent(100)).toBe("100 %");
    expect(percent(99.94)).toBe("99.9 %");
    expect(duration(45_000)).toBe("45 s");
    expect(duration(12 * 60_000)).toBe("12 min");
    expect(duration(185 * 60_000)).toBe("3 h 5 min");
    expect(duration(52 * 3600_000)).toBe("2 d 4 h");
  });
  it("sorts the worst first and lights without data last", () => {
    const rows = [
      { name: "b" },
      { name: "a", s: { uptimePercent: 99 } },
      { name: "c", s: { uptimePercent: 50 } },
    ] as any[];
    expect(rows.sort(byWorst).map((r) => r.name)).toEqual(["c", "a", "b"]);
  });
});
