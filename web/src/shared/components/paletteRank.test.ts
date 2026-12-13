import { describe, expect, it } from "vitest";
import { itemKey, itemScore, rankItems, wordScore } from "./paletteRank";

const items = [
  { group: "Pages", title: "Dashboard" },
  { group: "Pages", title: "Docker" },
  { group: "Services", title: "Jellyfin", hint: "media.example.lan" },
  { group: "Services", title: "Paperless docs", keywords: "documents scanner" },
  { group: "Commands", title: "Recheck services" },
];

describe("palette ranking", () => {
  it("prefers a prefix over a word start over an inside match over letters in order", () => {
    expect(wordScore("doc", "docker")).toBeGreaterThan(wordScore("doc", "paperless docs"));
    expect(wordScore("doc", "paperless docs")).toBeGreaterThan(wordScore("doc", "undocked"));
    expect(wordScore("dkr", "docker")).toBeGreaterThan(0);
    expect(wordScore("dkr", "dashboard")).toBe(0);
  });

  it("needs every word to match somewhere", () => {
    expect(itemScore(items[3], "paper scan")).toBeGreaterThan(0);
    expect(itemScore(items[3], "paper jelly")).toBe(0);
  });

  it("ranks best first and keeps each group together", () => {
    const r = rankItems(items, "doc");
    expect(r[0].title).toBe("Docker");
    const groups = r.map((i) => i.group);
    expect(groups).toEqual([...groups].sort((a, b) => groups.indexOf(a) - groups.indexOf(b)));
  });

  it("finds a service by its hint", () => {
    expect(rankItems(items, "media").map((i) => i.title)).toEqual(["Jellyfin"]);
  });

  it("shows recent picks first when nothing is typed", () => {
    const r = rankItems(items, "", [itemKey(items[2]), "gone\u0000item"]);
    expect(r[0]).toMatchObject({ group: "Recent", title: "Jellyfin" });
    expect(r.filter((i) => i.title === "Jellyfin")).toHaveLength(1);
    expect(r).toHaveLength(items.length);
  });
});
