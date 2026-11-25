// Sentence → every exact place, checked in batches so that "0곳" only ever means "checked everything".
// The search engine pages out candidate documents; each is read in full and matched exactly (shared/locate.ts).
// A batch reports which documents it read, which could not be read, and a cursor for the rest.
import { locate } from "../shared/locate.ts";
import type { Item, LocateDoc } from "../shared/types.ts";

export interface Candidate {
  id: string; // document id ("nas:…" for a NAS file, whose text pieces all map to it)
  item: Item;
  read: () => Promise<{ text: string | null; revision: string }>;
}
export interface CandidatePage {
  cands: Candidate[];
  next: string | null; // search engine cursor
}
interface State {
  terms: string[]; // what is searched, in order: the sentence, then (if it finds nothing) its longest words
  t: number;
  c: string | null;
}
export interface LocateBatch {
  docs: LocateDoc[];
  checkedIds: string[];
  failed: { id: string; title: string }[];
  next: string | null; // pass back to continue; null = every candidate has been checked
}

const enc = (s: State) => Buffer.from(JSON.stringify(s)).toString("base64url");
function dec(v: string): State {
  const s = JSON.parse(Buffer.from(v, "base64url").toString());
  if (!Array.isArray(s.terms) || !s.terms.every((x: unknown) => typeof x === "string") || !Number.isInteger(s.t) || (s.c !== null && typeof s.c !== "string")) throw new Error("bad cursor");
  return s;
}
export const sentenceWords = (q: string) => [...new Set(q.split(/\s+/).filter((w) => w.length >= 2))].sort((a, b) => b.length - a.length).slice(0, 3);

export async function locateBatch(
  q: string,
  cursor: string | null,
  page: (term: string, cursor: string | null) => Promise<CandidatePage>,
  budget = 100, // documents read per batch
  maxPages = 5,
): Promise<LocateBatch> {
  const st: State = cursor ? dec(cursor) : { terms: [q.replace(/\s+/g, " ").trim()], t: 0, c: null };
  const out: LocateBatch = { docs: [], checkedIds: [], failed: [], next: null };
  const seen = new Set<string>();
  for (let pages = 0; st.t < st.terms.length && seen.size < budget && pages < maxPages; pages++) {
    const first = !cursor && pages === 0;
    const pg = await page(st.terms[st.t], st.c);
    if (first && !pg.cands.length) {
      // the whole sentence matched nothing in the engine (it ranks by words): look for its longest words instead
      const words = sentenceWords(q);
      if (words.length) Object.assign(st, { terms: words, t: 0, c: null });
      else st.t = st.terms.length;
      continue;
    }
    for (const cd of pg.cands) {
      if (seen.has(cd.id)) continue;
      seen.add(cd.id);
      try {
        const { text, revision } = await cd.read();
        out.checkedIds.push(cd.id);
        if (!text) continue; // a link whose page was never fetched has no places
        const r = locate(text, q);
        if (r.total) out.docs.push({ item: { ...cd.item, passage: null }, revision, total: r.total, hits: r.hits });
      } catch {
        out.failed.push({ id: cd.id, title: cd.item.title });
      }
    }
    if (pg.next) st.c = pg.next;
    else Object.assign(st, { t: st.t + 1, c: null });
  }
  out.next = st.t < st.terms.length ? enc(st) : null;
  return out;
}
