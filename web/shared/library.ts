// The library screen's filtering, counting, sorting and date grouping, kept pure so it can be tested.
import type { Kind, LibraryEntry } from "./types.ts";

export type LibrarySort = "added" | "added-old" | "name" | "opened";
export type LibraryUse = "all" | "cited" | "unused" | "opened";
export interface LibraryFilter {
  kinds: Kind[];
  sources: string[];
  tags: string[];
  use: LibraryUse;
  text: string;
}
export const emptyFilter: LibraryFilter = { kinds: [], sources: [], tags: [], use: "all", text: "" };

const fold = (s: string) => s.normalize("NFC").toLocaleLowerCase();
/** words typed in the library's filter box */
export const filterWords = (text: string) => fold(text.trim()).split(/\s+/).filter(Boolean);

/** what the filter box looks in: name, file name, site, place and tags (the body is searched on the server) */
export function haystack(i: LibraryEntry) {
  return fold([i.title, i.fileName ?? "", i.site ?? "", i.where.label, ...i.tags.map((t) => t.name)].join(" "));
}

/** the source a row belongs to, as a short label for the 출처 facet */
export const sourceOf = (i: LibraryEntry) => (i.where.type === "web" ? i.site || "웹" : i.where.label);

function passes(i: LibraryEntry, f: LibraryFilter, words: string[], skip?: "kind" | "source" | "tag" | "use", extra?: Set<string>) {
  if (skip !== "kind" && f.kinds.length && !f.kinds.includes(i.kind)) return false;
  if (skip !== "source" && f.sources.length && !f.sources.includes(sourceOf(i))) return false;
  if (skip !== "tag" && f.tags.length && !f.tags.every((t) => i.tags.some((x) => x.name === t))) return false;
  if (skip !== "use") {
    if (f.use === "cited" && !i.cited) return false;
    if (f.use === "unused" && i.cited) return false;
    if (f.use === "opened" && !i.lastOpened) return false;
  }
  if (words.length) {
    const h = haystack(i);
    if (!words.every((w) => h.includes(w)) && !extra?.has(i.id)) return false;
  }
  return true;
}

/** rows that pass every facet and the words; `bodyHits` are items the server found by their text */
export function applyFilter(items: readonly LibraryEntry[], f: LibraryFilter, bodyHits?: Set<string>) {
  const words = filterWords(f.text);
  return items.filter((i) => passes(i, f, words, undefined, bodyHits));
}

export type Facet = { value: string; count: number };
/**
 * Counts per facet value, each computed with every OTHER facet applied (so a count says how many rows choosing it
 * would show). Values chosen stay listed even at 0, so they can be unchosen.
 */
export function facets(items: readonly LibraryEntry[], f: LibraryFilter, bodyHits?: Set<string>) {
  const words = filterWords(f.text);
  const count = (skip: "kind" | "source" | "tag", key: (i: LibraryEntry) => string[], chosen: string[]) => {
    const m = new Map<string, number>(chosen.map((c) => [c, 0]));
    for (const i of items) if (passes(i, f, words, skip, bodyHits)) for (const k of key(i)) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "ko"));
  };
  const use = { cited: 0, unused: 0, opened: 0, all: 0 };
  for (const i of items) if (passes(i, f, words, "use", bodyHits)) {
    use.all++;
    if (i.cited) use.cited++; else use.unused++;
    if (i.lastOpened) use.opened++;
  }
  return {
    kinds: count("kind", (i) => [i.kind], f.kinds),
    sources: count("source", (i) => [sourceOf(i)], f.sources),
    tags: count("tag", (i) => i.tags.map((t) => t.name), f.tags),
    use,
  };
}

export function sortEntries(items: readonly LibraryEntry[], sort: LibrarySort): LibraryEntry[] {
  const out = [...items];
  const byAdded = (a: LibraryEntry, b: LibraryEntry) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  if (sort === "added") out.sort(byAdded);
  else if (sort === "added-old") out.sort((a, b) => -byAdded(a, b));
  else if (sort === "name") out.sort((a, b) => a.title.localeCompare(b.title, "ko", { numeric: true }) || byAdded(a, b));
  else out.sort((a, b) => (b.lastOpened ?? "").localeCompare(a.lastOpened ?? "") || byAdded(a, b));
  return out;
}

/** Date headings for a list sorted by a date: 오늘, 어제, 이번 주, 이번 달, then one per month ("2026년 10월"). */
export function dateGroup(iso: string | null, now: Date): string {
  if (!iso) return "연 적 없음";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "날짜 모름";
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return "오늘";
  if (diff === 1) return "어제";
  const weekStart = day(now) - ((now.getDay() + 6) % 7) * 86_400_000; // weeks start on Monday
  if (day(d) >= weekStart) return "이번 주";
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return "이번 달";
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
}

/** consecutive rows under one heading; only for date sorts (a name sort has no headings) */
export function groupRows(items: readonly LibraryEntry[], sort: LibrarySort, now: Date): { label: string | null; items: LibraryEntry[] }[] {
  if (sort === "name") return [{ label: null, items: [...items] }];
  const out: { label: string | null; items: LibraryEntry[] }[] = [];
  for (const i of items) {
    const label = dateGroup(sort === "opened" ? i.lastOpened : i.createdAt, now);
    if (out.at(-1)?.label === label) out.at(-1)!.items.push(i);
    else out.push({ label, items: [i] });
  }
  return out;
}
