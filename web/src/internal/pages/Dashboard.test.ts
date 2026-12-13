import { describe, expect, it } from "vitest";
import type { GroupView, ItemView } from "../../shared/types";
import { groupHasMatch, serviceMatches } from "./Dashboard";

const item = (p: Partial<ItemView>): ItemView => ({
  kind: "item",
  id: "x",
  name: "x",
  href: null,
  icon: null,
  description: null,
  action: null,
  widget: null,
  statusId: null,
  ...p,
});

describe("dashboard filter", () => {
  const jelly = item({ name: "Jellyfin", description: "Films and shows", href: "https://media.example.lan/web" });

  it("matches the name, the description and the host, ignoring case", () => {
    expect(serviceMatches(jelly, "JELLY")).toBe(true);
    expect(serviceMatches(jelly, "films")).toBe(true);
    expect(serviceMatches(jelly, "media.example")).toBe(true);
    expect(serviceMatches(jelly, "  jelly ")).toBe(true);
  });

  it("does not match the scheme, the path or field names", () => {
    expect(serviceMatches(jelly, "https")).toBe(false);
    expect(serviceMatches(jelly, "/web")).toBe(false);
    expect(serviceMatches(jelly, "description")).toBe(false);
    expect(serviceMatches(item({ name: "Notes", href: "/notes" }), "localhost")).toBe(false);
  });

  it("keeps a group when a service deep inside matches", () => {
    const g: GroupView = {
      kind: "group",
      id: "g",
      name: "Media",
      entries: [{ kind: "group", id: "s", name: "Sub", entries: [jelly] }],
    };
    expect(groupHasMatch(g, "jelly")).toBe(true);
    expect(groupHasMatch(g, "paperless")).toBe(false);
  });
});
