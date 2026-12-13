// Search-engine and link-preview data for the public portfolio. Pure functions over the portfolio data: used at build
// time (vite.public.config.ts pre-renders the page from a snapshot) and at runtime (main.tsx updates the head once the
// data has loaded). No API, theme or React imports, so it is safe in the public bundle and in Node.
import type { Portfolio, Profile } from "../types";

export interface PageMeta {
  title: string;
  description: string;
}

const MAX_DESCRIPTION = 200;

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

function httpUrl(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** Page title and description: "Name — Title", and the summary, tagline or first bio paragraph. */
export function metaFor(p: Profile): PageMeta {
  const title = p.title ? `${p.name} — ${p.title}` : p.name;
  const description = clip(p.summary || p.tagline || p.bio[0] || p.title || p.name, MAX_DESCRIPTION);
  return { title, description };
}

/** schema.org Person. `siteUrl` (absolute, ending in /) adds url and image (the portrait at avatar.webp). */
export function personJsonLd(p: Portfolio, siteUrl?: string | null): Record<string, unknown> {
  const pr = p.profile;
  const out: Record<string, unknown> = { "@context": "https://schema.org", "@type": "Person", name: pr.name };
  if (pr.title) out.jobTitle = pr.title;
  const { description } = metaFor(pr);
  if (description) out.description = description;
  if (pr.location) out.address = { "@type": "PostalAddress", addressLocality: pr.location };
  const sameAs = Object.values(pr.socials ?? {})
    .map(httpUrl)
    .filter((u): u is string => !!u);
  if (sameAs.length) out.sameAs = sameAs;
  const skills = (p.skills ?? []).flatMap((g) => g.skills.map((s) => s.l)).slice(0, 30);
  if (skills.length) out.knowsAbout = skills;
  const site = httpUrl(siteUrl);
  if (site) {
    out.url = site;
    out.image = new URL("avatar.webp", site).href;
  }
  return out;
}

/** JSON for an inline <script type="application/ld+json">: "<" is escaped so the text can never close the element. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function list(items: string[]): string {
  return items.length ? `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>` : "";
}

/**
 * Plain semantic HTML of the main sections (profile, experience, projects, education, skills), for crawlers, link
 * previews and visitors without JavaScript. The app replaces it when it starts. Homelab details are left out on purpose.
 */
export function staticHtml(p: Portfolio): string {
  const pr = p.profile;
  const out: string[] = [];
  out.push(`<header><h1>${escapeHtml(pr.name)}</h1>`);
  if (pr.title) out.push(`<p>${escapeHtml(pr.title)}</p>`);
  if (pr.tagline) out.push(`<p>${escapeHtml(pr.tagline)}</p>`);
  if (pr.location) out.push(`<p>${escapeHtml(pr.location)}</p>`);
  out.push(`</header>`);
  const about = pr.bio.length ? pr.bio : pr.summary ? [pr.summary] : [];
  if (about.length)
    out.push(`<section><h2>About</h2>${about.map((b) => `<p>${escapeHtml(b)}</p>`).join("")}</section>`);
  if (p.experience.length) {
    out.push(`<section><h2>Experience</h2>`);
    for (const e of p.experience) {
      const at = [e.company, e.client].filter(Boolean).join(" · ");
      out.push(`<article><h3>${escapeHtml(e.role)}${at ? ` — ${escapeHtml(at)}` : ""}</h3>`);
      if (e.duration) out.push(`<p>${escapeHtml(e.duration)}</p>`);
      if (e.summary) out.push(`<p>${escapeHtml(e.summary)}</p>`);
      out.push(list(e.highlights), `</article>`);
    }
    out.push(`</section>`);
  }
  if (p.projects.length) {
    out.push(`<section><h2>Projects</h2>`);
    for (const pj of p.projects) {
      out.push(`<article><h3>${escapeHtml(pj.title)}</h3>`);
      if (pj.description) out.push(`<p>${escapeHtml(pj.description)}</p>`);
      const links = [
        ["Source", httpUrl(pj.repo)],
        ["Live", httpUrl(pj.live)],
      ].filter((l): l is [string, string] => !!l[1]);
      if (links.length)
        out.push(`<p>${links.map(([l, u]) => `<a href="${escapeHtml(u)}" rel="noopener">${l}</a>`).join(" · ")}</p>`);
      out.push(`</article>`);
    }
    out.push(`</section>`);
  }
  if (p.education.length) {
    out.push(`<section><h2>Education</h2>`);
    out.push(list(p.education.map((e) => [e.title, e.inst, e.date].filter(Boolean).join(" — "))));
    out.push(`</section>`);
  }
  if (p.skills.length) {
    out.push(`<section><h2>Skills</h2>`);
    for (const g of p.skills) out.push(`<h3>${escapeHtml(g.name)}</h3>`, list(g.skills.map((s) => s.l)));
    out.push(`</section>`);
  }
  const links = Object.entries(pr.socials ?? {})
    .map(([k, v]) => [k, httpUrl(v)] as const)
    .filter((l): l is readonly [string, string] => !!l[1]);
  if (links.length)
    out.push(
      `<footer><ul>${links.map(([k, u]) => `<li><a href="${escapeHtml(u)}" rel="me noopener">${escapeHtml(k)}</a></li>`).join("")}</ul></footer>`,
    );
  return out.join("");
}

function setMeta(doc: Document, attr: "name" | "property", key: string, content: string) {
  let el = doc.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = doc.createElement("meta");
    el.setAttribute(attr, key);
    doc.head.appendChild(el);
  }
  el.content = content;
}

/** Brings the head up to date with the loaded data (title, description, Open Graph, Twitter, JSON-LD). */
export function applyHead(p: Portfolio, doc: Document = document) {
  const { title, description } = metaFor(p.profile);
  doc.title = title;
  setMeta(doc, "name", "description", description);
  setMeta(doc, "property", "og:title", title);
  setMeta(doc, "property", "og:description", description);
  setMeta(doc, "name", "twitter:title", title);
  setMeta(doc, "name", "twitter:description", description);
  const canonical = doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  let ld = doc.head.querySelector<HTMLScriptElement>('script[type="application/ld+json"]');
  if (!ld) {
    ld = doc.createElement("script");
    ld.type = "application/ld+json";
    doc.head.appendChild(ld);
  }
  ld.textContent = jsonLdText(personJsonLd(p, canonical));
}
