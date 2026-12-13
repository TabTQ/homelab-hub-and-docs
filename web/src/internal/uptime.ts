// Pure helpers for the Uptime page (kept apart from the component so they can be unit tested).
import type { DashboardView, EntryView } from "../shared/types";

export interface Segment {
  state: "UP" | "DOWN" | "DEGRADED" | "UNKNOWN";
  fromMs: number;
  toMs: number;
}
export interface Summary {
  uptimePercent: number | null;
  upMs: number;
  downMs: number;
  incidents: number;
  segments: Segment[];
}
export interface HistoryResponse {
  hours: number;
  from: string;
  to: string;
  items: Record<string, Summary>;
}
export interface Light {
  id: string;
  name: string;
  group: string;
}

/** Every item and action that has a status light, with the group it sits in, in dashboard order. */
export function lights(view: DashboardView): Light[] {
  const out: Light[] = [];
  const walk = (entries: EntryView[], group: string) =>
    entries.forEach((e) => {
      if (e.kind === "group") walk(e.entries, group ? `${group} › ${e.name}` : e.name);
      else if (e.statusId) out.push({ id: e.statusId, name: e.name, group });
    });
  view.groups.forEach((g) => walk(g.entries, g.name));
  const seen = new Set(out.map((l) => l.id));
  view.actions.forEach((a) => {
    if (a.statusId && !seen.has(a.statusId)) out.push({ id: a.statusId, name: a.label, group: "Actions" });
  });
  return out;
}

/** "99.9 %" style, or a dash when nothing was known in the window. */
export function percent(p: number | null | undefined): string {
  return p == null ? "–" : `${p % 1 === 0 ? p.toFixed(0) : p.toFixed(1)} %`;
}

/** Short duration: 45 s, 12 min, 3 h 5 min, 2 d 4 h. */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60),
    rm = m % 60;
  if (h < 48) return rm ? `${h} h ${rm} min` : `${h} h`;
  const d = Math.floor(h / 24),
    rh = h % 24;
  return rh ? `${d} d ${rh} h` : `${d} d`;
}

/** Worst first (no data last), then by name: what needs a look is at the top. */
export function byWorst(a: { name: string; s?: Summary }, b: { name: string; s?: Summary }): number {
  const pa = a.s?.uptimePercent ?? 101,
    pb = b.s?.uptimePercent ?? 101;
  return pa !== pb ? pa - pb : a.name.localeCompare(b.name);
}
