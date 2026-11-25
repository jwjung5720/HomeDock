// "비슷한 글 근거 보기": why two documents were linked on the map.
// The map scores whole documents (first SIMILAR_CHARS characters, character bigrams). Here the same range is
// cut into paragraphs, paragraphs are paired by similarity, and each pair says how much of what the two
// documents share it holds — so a pair of documents that only share a header shows that header as the reason.
import { bigrams, SIMILAR_CHARS } from "./mapdata.ts";

export interface Span {
  start: number;
  end: number;
  index: number; // paragraph number in its document, 0 = first
}
export interface Pair {
  a: Span;
  b: Span;
  score: number; // paragraph similarity, 0..1
  share: number; // part of the expressions both documents share that appear in this pair, 0..1
}
export interface Evidence {
  pairs: Pair[];
  used: { a: number; b: number }; // characters compared in each document
  total: { a: number; b: number };
  shared: number; // distinct bigrams both documents have in the compared range
}

const PAGE = /-{6,}Page \(\d+\) Break-{6,}/g;
const MAX_PARA = 600;

/** Paragraph spans (original offsets) within the first `limit` characters. Long paragraphs are cut at lines / sentences. */
export function paragraphs(text: string, limit = SIMILAR_CHARS): Span[] {
  const end = Math.min(text.length, limit);
  const out: Span[] = [];
  const push = (s: number, e: number) => {
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e <= s) return;
    // too short to say anything (a page number, a bullet)
    if ((text.slice(s, e).match(/[\p{L}\p{N}]/gu) || []).length < 8) return;
    out.push({ start: s, end: e, index: out.length });
  };
  const cut = (s: number, e: number) => {
    if (e - s <= MAX_PARA) return push(s, e);
    // split at line ends, then at sentence ends, packing pieces up to MAX_PARA
    const breaks: number[] = [];
    const re = /\n|[.!?。]\s|다\.\s?|요\.\s?/g;
    re.lastIndex = s;
    for (let m = re.exec(text); m && m.index < e; m = re.exec(text)) breaks.push(m.index + m[0].length);
    let from = s;
    let last = s;
    for (const b of breaks) {
      if (b - from > MAX_PARA && last > from) (push(from, last), (from = last));
      last = b;
    }
    if (e - from > MAX_PARA && last > from) (push(from, last), (from = last));
    for (; e - from > MAX_PARA; from += MAX_PARA) push(from, from + MAX_PARA); // no break at all
    push(from, e);
  };
  // blank lines and PDF page breaks separate paragraphs
  const sep = /\n[ \t]*(?:\r?\n)+|\r\n[ \t]*\r\n|-{6,}Page \(\d+\) Break-{6,}/g;
  let from = 0;
  for (let m = sep.exec(text); m && m.index < end; m = sep.exec(text)) {
    cut(from, m.index);
    from = m.index + m[0].length;
  }
  if (from < end) cut(from, end);
  return out;
}

const gramsOf = (text: string) => bigrams(text.replace(PAGE, " "));

/**
 * Paragraph pairs that explain the link, best first. A pair is ranked by how much of what the two documents
 * share it holds (that is what made the map link them); paragraph similarity breaks ties and filters noise.
 */
export function evidence(a: string, b: string, top = 6, min = 0.05, minShare = 0.1): Evidence {
  const pa = paragraphs(a);
  const pb = paragraphs(b);
  const ga = pa.map((p) => gramsOf(a.slice(p.start, p.end)));
  const gb = pb.map((p) => gramsOf(b.slice(p.start, p.end)));
  // idf over all paragraphs of both documents: words in every paragraph say little
  const df = new Map<string, number>();
  for (const g of [...ga, ...gb]) for (const k of g.keys()) df.set(k, (df.get(k) || 0) + 1);
  const N = ga.length + gb.length;
  const vec = (g: Map<string, number>) => {
    const o = new Map<string, number>();
    let n = 0;
    for (const [k, tf] of g) {
      const x = (1 + Math.log(tf)) * Math.log(1 + N / (df.get(k) || 1));
      o.set(k, x);
      n += x * x;
    }
    n = Math.sqrt(n) || 1;
    for (const [k, x] of o) o.set(k, x / n);
    return o;
  };
  const va = ga.map(vec);
  const vb = gb.map(vec);
  const cands: { i: number; j: number; s: number; sh: number }[] = [];
  for (let i = 0; i < va.length; i++)
    for (let j = 0; j < vb.length; j++) {
      let s = 0;
      const [small, big] = va[i].size < vb[j].size ? [va[i], vb[j]] : [vb[j], va[i]];
      for (const [k, x] of small) s += x * (big.get(k) || 0);
      if (s >= min) cands.push({ i, j, s, sh: 0 });
    }
  // what both documents share in the compared range
  const usedA = Math.min(a.length, SIMILAR_CHARS);
  const usedB = Math.min(b.length, SIMILAR_CHARS);
  const allA = gramsOf(a.slice(0, usedA));
  const allB = gramsOf(b.slice(0, usedB));
  const shared = new Set([...allA.keys()].filter((k) => allB.has(k)));
  for (const c of cands) {
    let both = 0;
    for (const k of ga[c.i].keys()) if (gb[c.j].has(k) && shared.has(k)) both++;
    c.sh = shared.size ? both / shared.size : 0;
  }
  cands.sort((x, y) => y.sh - x.sh || y.s - x.s);
  const ui = new Set<number>();
  const uj = new Set<number>();
  const pairs: Pair[] = [];
  for (const c of cands) {
    if (pairs.length >= top) break;
    if (ui.has(c.i) || uj.has(c.j)) continue; // each paragraph in one pair
    if (c.sh < minShare && c.s < 0.2) continue; // neither explains the link nor reads alike
    ui.add(c.i);
    uj.add(c.j);
    pairs.push({ a: pa[c.i], b: pb[c.j], score: round(c.s), share: round(c.sh) });
  }
  return { pairs, used: { a: usedA, b: usedB }, total: { a: a.length, b: b.length }, shared: shared.size };
}
const round = (x: number) => Math.round(x * 100) / 100;
