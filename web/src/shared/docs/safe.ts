// Link and text helpers shared by the renderer and the editor. Only absolute http, https and mailto links are ever
// clickable: the same rule as docs-internal's DocSchema (stricter than util.safeHref, which allows relative links).

export function safeHref(href: unknown): string | null {
  if (typeof href !== "string" || href.length > 2000) return null;
  const h = href.trim();
  for (let i = 0; i < h.length; i++) if (h.charCodeAt(i) < 0x20) return null; // control characters

  const lower = h.toLowerCase();
  return lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("mailto:") ? h : null;
}

export function isSha(s: unknown): s is string {
  return typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
}

/** Heading text → an id for the "On this page" list. Stable and unique within one page. */
export function slugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const base =
      text
        .toLowerCase()
        .trim()
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "section";
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n + 1}` : base;
  };
}

export function textOf(node: { text?: string; content?: any[] } | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  return (node.content ?? []).map((c) => textOf(c)).join("");
}

/**
 * Alt text for a rendered Mermaid diagram: its title (front matter `title:`, `accTitle:` or a `title` line), otherwise
 * its first line ("flowchart TD"), so a screen reader hears more than "Diagram".
 */
export function diagramAlt(source: unknown): string {
  const text = typeof source === "string" ? source : "";
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));
  const front = /^---$/.test(lines[0] ?? "") ? lines.slice(1, lines.indexOf("---", 1)) : [];
  const fm = front.map((l) => /^title:\s*(.+)$/.exec(l)?.[1]).find(Boolean);
  const acc = lines.map((l) => /^accTitle:\s*(.+)$/.exec(l)?.[1]).find(Boolean);
  const titled = lines.map((l) => /^(?:\w+\s+)?title\s+(.+)$/.exec(l)?.[1]).find(Boolean);
  const title = (fm ?? acc ?? titled)?.replace(/^["']|["']$/g, "");
  const body = front.length ? lines.slice(front.length + 2) : lines;
  const label = title ?? body[0];
  if (!label) return "Diagram";
  const short = label.length > 120 ? label.slice(0, 117) + "…" : label;
  return `Diagram: ${short}`;
}
