// "그날 필요한 자료": for each calendar day, the documents worth having at hand.
//   linked  — the file a to-do was made from / attached to
//   related — found by searching the to-do's own words (must match the to-do, not one stray word)
//   saved   — what was put in that day
import type { DayItem, Item, Todo } from "../shared/types.ts";
import { plan } from "./ask.ts";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Documents that match a to-do's words; with several words, at least two must match. */
export async function relatedTo(title: string, search: (q: string) => Promise<Item[]>, limit = 3): Promise<Item[]> {
  const terms = plan(title).terms;
  if (!terms.length) return [];
  const all = await search(terms.join(" "));
  if (all.length || terms.length < 2) return all.slice(0, limit);
  const score = new Map<string, { it: Item; n: number }>();
  for (const t of terms) for (const it of await search(t)) score.set(it.id, { it, n: (score.get(it.id)?.n || 0) + 1 });
  return [...score.values()].filter((s) => s.n >= 2).sort((a, b) => b.n - a.n).map((s) => s.it).slice(0, limit);
}

export async function dayItems(
  dates: string[],
  todos: Todo[],
  deps: {
    search: (q: string) => Promise<Item[]>;
    item: (id: string) => Promise<Item | null>;
    recent: () => Promise<Item[]>;
    /** content fingerprint, when known: the NAS copy and the uploaded copy of one file share it */
    hash?: (id: string) => string | null;
  },
  perDay = 8,
): Promise<Record<string, DayItem[]>> {
  const out: Record<string, DayItem[]> = {};
  const recent = await deps.recent();
  const relCache = new Map<string, Item[]>();
  for (const date of dates) {
    const list: DayItem[] = [];
    const seen = new Set<string>();
    const sameBytes = new Set<string>();
    let saved = 0;
    const add = (item: Item, reason: DayItem["reason"], why: string, todoId: number | null) => {
      // one entry per document, and one per content (the NAS copy and the uploaded copy are the same file).
      // Same name alone is not the same file: 수학/과제안내.pdf and 물리/과제안내.pdf both stay.
      const h = deps.hash?.(item.id) ?? null;
      if (seen.has(item.id) || (h && sameBytes.has(h)) || list.length >= perDay) return;
      if (reason === "saved" && ++saved > 3) return; // what was added that day shouldn't crowd out the to-do files
      seen.add(item.id);
      if (h) sameBytes.add(h);
      list.push({ item: { ...item, passage: null }, reason, why, todoId });
    };
    const dayTodos = todos.filter((t) => t.date === date && !t.done);
    for (const t of dayTodos)
      if (t.itemId) {
        const it = await deps.item(t.itemId).catch(() => null);
        if (it) add(it, "linked", `‘${t.title}’에 연결`, t.id);
      }
    for (const t of dayTodos) {
      if (!relCache.has(t.title)) relCache.set(t.title, await relatedTo(t.title, deps.search).catch(() => []));
      for (const it of relCache.get(t.title)!) add(it, "related", `‘${t.title}’ 관련`, t.id);
    }
    for (const it of recent) if (it.where.type !== "nas" && iso(new Date(it.createdAt)) === date) add(it, "saved", "이날 넣음", null);
    if (list.length) out[date] = list;
  }
  return out;
}
