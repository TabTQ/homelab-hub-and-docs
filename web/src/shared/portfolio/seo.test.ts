import { describe, expect, it } from "vitest";
import type { Portfolio } from "../types";
import { applyHead, escapeHtml, jsonLdText, metaFor, personJsonLd, staticHtml } from "./seo";

const data = {
  profile: {
    name: "Ada <Test>",
    title: "Engineer",
    tagline: "Pipelines",
    location: "Example City",
    summary: "Builds data platforms.",
    bio: ["Hi & welcome"],
    socials: { github: "https://github.com/example", bad: "javascript:alert(1)", mail: "mailto:a@example.org" },
    stats: [],
    skills: [],
    t: "",
  },
  experience: [
    {
      id: "e1",
      dbId: 1,
      role: "Data Engineer",
      company: "Example Co",
      client: null,
      duration: "2020 – now",
      location: null,
      summary: "Pipelines",
      highlights: ["Cut costs"],
      skills: [],
      tags: [],
      t: "",
    },
  ],
  projects: [
    {
      id: "p1",
      dbId: 1,
      kind: "flagship",
      title: "Proj </script>",
      description: "d",
      repo: "https://example.org/repo",
      live: "javascript:void(0)",
      type: null,
      skills: [],
      tags: [],
      t: "",
    },
  ],
  education: [],
  homelab: [
    {
      dbId: 1,
      id: "d1",
      key: "k",
      cat: "c",
      name: "box",
      ip: "192.0.2.5",
      summary: null,
      hw: [],
      skills: [],
      t: "",
      containers: [],
      services: [],
      network: [],
    },
  ],
  skills: [{ id: 1, name: "Data", icon: "", skills: [{ id: 1, l: "Spark", n: 3 }] }],
} as unknown as Portfolio;

describe("portfolio SEO", () => {
  it("builds the title and description", () => {
    expect(metaFor(data.profile)).toEqual({ title: "Ada <Test> — Engineer", description: "Builds data platforms." });
    const long = metaFor({ ...data.profile, summary: "x ".repeat(300) });
    expect(long.description.length).toBeLessThanOrEqual(200);
    expect(long.description.endsWith("…")).toBe(true);
  });

  it("makes a Person with only http(s) profile links", () => {
    const p = personJsonLd(data, "https://portfolio.example.org/");
    expect(p).toMatchObject({
      "@type": "Person",
      name: "Ada <Test>",
      jobTitle: "Engineer",
      sameAs: ["https://github.com/example"],
      knowsAbout: ["Spark"],
      url: "https://portfolio.example.org/",
      image: "https://portfolio.example.org/avatar.webp",
    });
    expect(personJsonLd(data)).not.toHaveProperty("url");
  });

  it("escapes JSON-LD so it cannot close its script element", () => {
    expect(jsonLdText({ a: "</script><b>" })).toBe('{"a":"\\u003c/script>\\u003cb>"}');
  });

  it("renders escaped semantic sections without homelab details or unsafe links", () => {
    const html = staticHtml(data);
    expect(html).toContain("<h1>Ada &lt;Test&gt;</h1>");
    expect(html).toContain("<h2>Experience</h2>");
    expect(html).toContain("Proj &lt;/script&gt;");
    expect(html).toContain('href="https://example.org/repo"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("192.0.2.5");
    expect(html).toContain("<li>Spark</li>");
    expect(escapeHtml(`"'`)).toBe("&quot;&#39;");
  });

  it("updates the head at runtime", () => {
    applyHead(data);
    expect(document.title).toBe("Ada <Test> — Engineer");
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute("content")).toBe(document.title);
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      "Builds data platforms.",
    );
    const ld = document.head.querySelector('script[type="application/ld+json"]');
    expect(JSON.parse(ld?.textContent ?? "{}").name).toBe("Ada <Test>");
    applyHead(data);
    expect(document.head.querySelectorAll('script[type="application/ld+json"]').length).toBe(1);
  });
});
