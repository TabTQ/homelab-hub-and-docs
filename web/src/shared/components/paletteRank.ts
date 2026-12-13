// Ranking for the Ctrl+K palette: every word typed must match the title, hint or group; a match at the start of the
// title beats one at the start of a word, which beats one inside a word, which beats letters spread out (fuzzy).

export interface Rankable {
  group: string;
  title: string;
  hint?: string;
  keywords?: string;
}

/** Score of one word against one text: 0 = no match. */
export function wordScore(word: string, text: string): number {
  const t = text.toLowerCase();
  if (!word) return 1;
  if (t === word) return 120;
  if (t.startsWith(word)) return 100;
  const at = t.indexOf(word);
  if (at > 0) return /[\s\-_./:·(]/.test(t[at - 1]) ? 80 : 60;
  // Letters in order with gaps ("dkr" in "docker"); the tighter, the better.
  let i = 0;
  let gaps = 0;
  let last = -1;
  for (let k = 0; k < t.length && i < word.length; k++) {
    if (t[k] === word[i]) {
      if (last >= 0) gaps += k - last - 1;
      last = k;
      i++;
    }
  }
  if (i < word.length || word.length < 2) return 0;
  return Math.max(5, 40 - gaps * 3);
}

/** Total score of an item for a query (0 = hidden). The title counts double compared with the hint and group. */
export function itemScore(item: Rankable, query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  let total = 0;
  for (const w of words) {
    const s = Math.max(
      wordScore(w, item.title) * 2,
      wordScore(w, item.hint ?? ""),
      wordScore(w, item.keywords ?? ""),
      wordScore(w, item.group) / 2,
    );
    if (s === 0) return 0;
    total += s;
  }
  return total;
}

export const itemKey = (i: Rankable) => `${i.group}\u0000${i.title}`;

/**
 * What the palette shows. Empty query: up to five recent picks first (as the group "Recent"), then the first items in
 * their own order. With a query: matches ranked best first; items stay together under their group, and the groups are
 * ordered by their best match, so a header never repeats.
 */
export function rankItems<T extends Rankable>(items: T[], query: string, recent: string[] = [], limit = 30): T[] {
  if (!query.trim()) {
    const byKey = new Map(items.map((i) => [itemKey(i), i]));
    const rec = recent.flatMap((k) => byKey.get(k) ?? []).slice(0, 5);
    const recSet = new Set(rec.map(itemKey));
    return [
      ...rec.map((i) => ({ ...i, group: "Recent" })),
      ...items.filter((i) => !recSet.has(itemKey(i))).slice(0, 12),
    ];
  }
  const ranked = items
    .map((i, idx) => ({ i, idx, s: itemScore(i, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.idx - b.idx)
    .slice(0, limit)
    .map((x) => x.i);
  const order: string[] = [];
  for (const i of ranked) if (!order.includes(i.group)) order.push(i.group);
  return order.flatMap((g) => ranked.filter((i) => i.group === g));
}
