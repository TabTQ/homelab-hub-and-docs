import react from "@vitejs/plugin-react";
import { copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { escapeHtml, jsonLdText, metaFor, personJsonLd, staticHtml } from "./src/shared/portfolio/seo";
import type { SnapshotEnvelope } from "./src/shared/types";
import { themeBoot } from "./vite.shared";

// The owner's real portrait is git-ignored. If it exists, it is served (dev) or emitted (build) as /avatar.webp
// in place of the committed placeholder, and the private file itself never lands in dist.
function privateAvatar(): Plugin {
  const priv = resolve(__dirname, "src/public/public/avatar.private.webp");
  let outDir = "";
  return {
    name: "private-avatar",
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] === "/avatar.webp" && existsSync(priv)) {
          res.setHeader("Content-Type", "image/webp");
          res.end(readFileSync(priv));
        } else next();
      });
    },
    closeBundle() {
      if (!existsSync(priv) || !outDir) return;
      copyFileSync(priv, resolve(outDir, "avatar.webp"));
      rmSync(resolve(outDir, "avatar.private.webp"), { force: true });
    },
  };
}

/** PORTFOLIO_SITE_URL as an absolute http(s) URL ending in "/", or null. */
function siteUrl(): string | null {
  const v = process.env.PORTFOLIO_SITE_URL?.trim();
  if (!v) return null;
  const u = new URL(v);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("PORTFOLIO_SITE_URL must be an http(s) URL");
  return u.href.endsWith("/") ? u.href : u.href + "/";
}

/**
 * Search engines, link previews and visitors without JavaScript (suggestion 19). At build time:
 * - Open Graph and Twitter tags, the SVG favicon and a <noscript> note always;
 * - with PORTFOLIO_SNAPSHOT (a file holding the /api/public/portfolio answer), the title, description, Person JSON-LD
 *   and the main sections as plain semantic HTML inside #root, which the app keeps on screen until its data has loaded
 *   and then replaces (a client render, not hydration). Without it, #root holds the name and description only;
 * - with PORTFOLIO_SITE_URL (the public address), a canonical link, og:url and og:image, sitemap.xml and robots.txt.
 */
function portfolioSeo(): Plugin {
  const site = siteUrl();
  const snapshotFile = process.env.PORTFOLIO_SNAPSHOT?.trim();
  let base = "./";
  return {
    name: "portfolio-seo",
    configResolved(c) {
      base = c.base;
    },
    transformIndexHtml(html) {
      const snapshot = snapshotFile
        ? (JSON.parse(readFileSync(resolve(snapshotFile), "utf8")) as SnapshotEnvelope).data
        : null;
      const htmlTitle = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
      const htmlDescription = /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? "";
      const meta = snapshot
        ? {
            title: escapeHtml(metaFor(snapshot.profile).title),
            description: escapeHtml(metaFor(snapshot.profile).description),
          }
        : { title: htmlTitle, description: htmlDescription };
      const body = snapshot
        ? `<main class="wrap seo-static">${staticHtml(snapshot)}</main>`
        : `<main class="wrap seo-static"><h1>${meta.title}</h1><p>${meta.description}</p></main>`;
      const out = html
        .replace(/<title>[^<]*<\/title>/, () => `<title>${meta.title}</title>`)
        .replace(
          /(<meta name="description" content=")[^"]*(">)/,
          (_m, a: string, b: string) => `${a}${meta.description}${b}`,
        )
        .replace(
          '<div id="root"></div>',
          () =>
            `<div id="root"${snapshot ? " data-prerendered" : ""}>${body}</div>\n` +
            `<noscript><p class="wrap">This portfolio's interactive view needs JavaScript.${snapshot ? " The main sections are shown above." : ""}</p></noscript>`,
        );
      const tags: { tag: string; attrs?: Record<string, string>; children?: string; injectTo: "head" }[] = [];
      const metaTag = (attr: "name" | "property", key: string, content: string) =>
        tags.push({ tag: "meta", attrs: { [attr]: key, content }, injectTo: "head" });
      const plain = (s: string) =>
        s
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/&amp;/g, "&");
      tags.push({
        tag: "link",
        attrs: { rel: "icon", href: `${base === "./" ? "./" : base}favicon.svg`, type: "image/svg+xml" },
        injectTo: "head",
      });
      metaTag("property", "og:type", "profile");
      metaTag("property", "og:title", plain(meta.title));
      metaTag("property", "og:description", plain(meta.description));
      metaTag("name", "twitter:card", "summary");
      metaTag("name", "twitter:title", plain(meta.title));
      metaTag("name", "twitter:description", plain(meta.description));
      if (site) {
        tags.push({ tag: "link", attrs: { rel: "canonical", href: site }, injectTo: "head" });
        metaTag("property", "og:url", site);
        metaTag("property", "og:image", site + "avatar.webp");
        metaTag("name", "twitter:image", site + "avatar.webp");
      }
      if (snapshot)
        tags.push({
          tag: "script",
          attrs: { type: "application/ld+json" },
          children: jsonLdText(personJsonLd(snapshot, site)),
          injectTo: "head",
        });
      return { html: out, tags };
    },
    generateBundle() {
      if (!site) return;
      const today = new Date().toISOString().slice(0, 10);
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source:
          `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
          `  <url><loc>${escapeHtml(site)}</loc><lastmod>${today}</lastmod></url>\n</urlset>\n`,
      });
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: `User-agent: *\nAllow: /\nSitemap: ${site}sitemap.xml\n`,
      });
    },
  };
}

// The public bundle: read-only portfolio. It must never contain admin, dashboard or action code, so it has its own
// entry and imports nothing from src/internal (checked by scripts/check-public-bundle.mjs after the build).
export default defineConfig({
  root: "src/public",
  // Relative base: the built folder works at the site root and from a sub-folder (the GitHub Pages copy).
  base: "./",
  plugins: [react(), themeBoot(), privateAvatar(), portfolioSeo()],
  build: { outDir: "../../dist/public", emptyOutDir: true, sourcemap: false, target: "es2022" },
});
