// Data for the 3D map. Without AI (undecided, 2026-11-19) the clusters are where things live
// (NAS folder / this PC / web) and the lines are real relations with their provenance:
//   "같은 파일"  — identical bytes stored twice (uploaded copy ↔ NAS file)
//   "비슷한 글"  — text similarity (character bigrams, tf-idf cosine), with the score
import type { MapData, MapLink, MapNode } from "../shared/types.ts";

export interface Doc {
  node: MapNode;
  text: string;
  hash: string | null;
}

/** Hangul/letters/digits only; bigrams of that. Works for Korean without a tokenizer. */
export function bigrams(text: string): Map<string, number> {
  const s = text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  const m = new Map<string, number>();
  for (const w of s.split(" ")) {
    const cs = [...w];
    for (let i = 0; i + 1 < cs.length; i++) {
      const g = cs[i] + cs[i + 1];
      m.set(g, (m.get(g) || 0) + 1);
    }
  }
  return m;
}

/** "비슷한 글" is scored on the first part of each document only (kept small so the map stays fast). */
export const SIMILAR_CHARS = 6000;

export function similarLinks(docs: Doc[], opts = { min: 0.22, perNode: 3, maxChars: SIMILAR_CHARS }): MapLink[] {
  const vecs = docs.map((d) => bigrams(d.text.slice(0, opts.maxChars)));
  const df = new Map<string, number>();
  for (const v of vecs) for (const g of v.keys()) df.set(g, (df.get(g) || 0) + 1);
  const N = docs.length;
  // tf-idf with sub-linear tf; bigrams in every document carry no information
  const w = vecs.map((v) => {
    const o = new Map<string, number>();
    let norm = 0;
    for (const [g, tf] of v) {
      const idf = Math.log((N + 1) / ((df.get(g) || 0) + 1));
      if (idf <= 0) continue;
      const x = (1 + Math.log(tf)) * idf;
      o.set(g, x);
      norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [g, x] of o) o.set(g, x / norm);
    return o;
  });
  const best: { a: number; b: number; s: number }[][] = docs.map(() => []);
  for (let i = 0; i < N; i++)
    for (let j = i + 1; j < N; j++) {
      const [small, big] = w[i].size < w[j].size ? [w[i], w[j]] : [w[j], w[i]];
      let s = 0;
      for (const [g, x] of small) {
        const y = big.get(g);
        if (y) s += x * y;
      }
      if (s >= opts.min) {
        best[i].push({ a: i, b: j, s });
        best[j].push({ a: i, b: j, s });
      }
    }
  const keep = new Map<string, MapLink>();
  for (const list of best)
    for (const e of list.sort((x, y) => y.s - x.s).slice(0, opts.perNode)) {
      const key = `${e.a}-${e.b}`;
      if (!keep.has(key)) keep.set(key, { a: docs[e.a].node.id, b: docs[e.b].node.id, type: "similar", score: Math.round(e.s * 100) / 100 });
    }
  return [...keep.values()];
}

export function sameFileLinks(docs: Doc[]): MapLink[] {
  const by = new Map<string, string[]>();
  for (const d of docs) if (d.hash) (by.get(d.hash) || by.set(d.hash, []).get(d.hash)!).push(d.node.id);
  const out: MapLink[] = [];
  for (const ids of by.values()) for (let i = 1; i < ids.length; i++) out.push({ a: ids[0], b: ids[i], type: "same", score: 1 });
  return out;
}

export function buildMap(docs: Doc[]): MapData {
  const groups = new Map<string, number>();
  for (const d of docs) groups.set(d.node.group, (groups.get(d.node.group) || 0) + 1);
  const same = sameFileLinks(docs);
  const sameKey = new Set(same.map((l) => [l.a, l.b].sort().join("|")));
  const similar = similarLinks(docs.filter((d) => d.text.trim().length >= 20)).filter((l) => !sameKey.has([l.a, l.b].sort().join("|")));
  return {
    basis: "location",
    groups: [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, count })),
    nodes: docs.map((d) => d.node),
    links: [...same, ...similar],
  };
}
