// "문장으로 정확한 위치 열기": find every place a pasted sentence occurs in a text and return
// ranges in the ORIGINAL string (JS string indices, end exclusive). Matching tolerates whitespace
// differences (collapsed, not removed), NFD Hangul and letter case, but never rewrites the text,
// so the highlight lands exactly on the original characters.

export interface Hit {
  start: number; // original index, inclusive
  end: number; // original index, exclusive
  line: number; // 1-based line of start
  lineEnd: number; // 1-based line of the last character
  prefix: string; // up to ~40 chars before, for telling candidates apart (and re-finding later)
  quote: string; // original text of the range
  suffix: string;
  page: number | null; // PDF page, when the text has page markers
}
export interface LocateResult {
  hits: Hit[];
  total: number; // all matches, even past the cap
}

const escapeRe = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function normalizeQuery(q: string): string {
  return q.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The sentence as one regular expression run on the ORIGINAL text, so match indices are original
 * indices by construction: whitespace runs match any whitespace run (incl. CRLF), each character
 * matches its NFC or NFD spelling (macOS/NAS Hangul), letters ignore case.
 */
export function sentenceRegex(q: string): RegExp | null {
  const n = normalizeQuery(q);
  if (!n) return null;
  let src = "";
  for (const ch of n) {
    if (ch === " ") {
      src += "\\s+";
      continue;
    }
    const d = ch.normalize("NFD");
    src += d !== ch ? `(?:${escapeRe(ch)}|${escapeRe(d)})` : escapeRe(ch);
  }
  return new RegExp(src, "giu");
}

const PAGE = /-{6,}Page \((\d+)\) Break-{6,}/g;
function pageOf(text: string, index: number): number | null {
  PAGE.lastIndex = 0;
  let m: RegExpExecArray | null;
  let page = 1;
  let seen = false;
  while ((m = PAGE.exec(text))) {
    seen = true;
    if (m.index >= index) return page;
    page = Number(m[1]) + 2;
  }
  return seen ? page : null;
}

const oneLine = (s: string) => s.replace(PAGE, " ").replace(/\s+/g, " ");
const MARK = 48; // longer than one page marker with its newlines

/** Line lookup for one text: 1-based line of any original index. */
function lineIndex(text: string) {
  // line starts in the original (CRLF, LF and lone CR each end a line)
  const lineStarts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lineStarts.push(i + 1);
  if (text.includes("\r")) {
    lineStarts.length = 1;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) lineStarts.push(i + 1);
    }
  }
  const lineOf = (idx: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= idx) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  return lineOf;
}

/** Describe any range of the original text the same way a search hit is described. */
export function hitAt(text: string, start: number, end: number, ctx = 40, lineOf = lineIndex(text)): Hit {
  return {
    start,
    end,
    line: lineOf(start),
    lineEnd: lineOf(Math.max(start, end - 1)),
    // read a wider window first so a page marker is never cut in half (and then shown as "----Page (3) Break")
    prefix: oneLine(text.slice(Math.max(0, start - ctx - MARK), start)).slice(-ctx).trimStart(),
    quote: text.slice(start, end),
    suffix: oneLine(text.slice(end, end + ctx + MARK)).slice(0, ctx).trimEnd(),
    page: pageOf(text, start),
  };
}

/** All non-overlapping occurrences of `query` in `text`, at most `cap` returned. */
export function locate(text: string, query: string, cap = 50, ctx = 40): LocateResult {
  const re = sentenceRegex(query);
  if (!re) return { hits: [], total: 0 };
  const lineOf = lineIndex(text);
  const hits: Hit[] = [];
  let total = 0;
  for (const m of text.matchAll(re)) {
    // matchAll continues after each match → no overlapping matches
    total++;
    if (hits.length >= cap) continue;
    const start = m.index!;
    hits.push(hitAt(text, start, start + m[0].length, ctx, lineOf));
  }
  return { hits, total };
}

/** A saved place in a document (W3C TextQuoteSelector + TextPositionSelector). */
export interface Mark {
  revision: string;
  start: number;
  end: number;
  quote: string;
  prefix: string;
  suffix: string;
}

export type Resolved =
  | { status: "same"; start: number; end: number } // untouched
  | { status: "moved"; start: number; end: number } // same words, elsewhere in a changed document
  | { status: "changed"; start: number; end: number } // found by its surroundings, but the words were edited
  | { status: "ambiguous"; hits: Hit[] } // several equally good places: the user picks
  | { status: "gone" }; // neither the words nor their surroundings are left

/**
 * Find a saved place again (W3C-style re-anchoring).
 *  1. same revision and same characters → the stored range
 *  2. the exact words elsewhere → the occurrence whose surroundings match best ("moved"; a tie → "ambiguous")
 *  3. the words were edited → the span between the saved surroundings that still looks like them ("changed")
 */
export function resolveMark(text: string, revision: string, m: Mark): Resolved {
  if (text.slice(m.start, m.end) === m.quote && (revision === m.revision || contextScore(text, m.start, m.end, m) >= Math.min(8, m.prefix.length + m.suffix.length)))
    return { status: "same", start: m.start, end: m.end };
  const { hits } = locate(text, m.quote, 200);
  if (hits.length === 1) return { status: "moved", start: hits[0].start, end: hits[0].end };
  if (hits.length > 1) {
    const score = (h: Hit) => common(normalizeQuery(h.prefix), normalizeQuery(m.prefix), true) + common(normalizeQuery(h.suffix), normalizeQuery(m.suffix), false);
    const ranked = hits.map((h) => ({ h, s: score(h) })).sort((a, b) => b.s - a.s);
    if (ranked[0].s > 0 && ranked[0].s > ranked[1].s) return { status: "moved", start: ranked[0].h.start, end: ranked[0].h.end };
    return { status: "ambiguous", hits };
  }
  const edited = findEdited(text, m);
  if (!edited.length) return { status: "gone" };
  if (edited.length === 1 || edited[0].score > edited[1].score + 0.15) return { status: "changed", start: edited[0].start, end: edited[0].end };
  return { status: "ambiguous", hits: edited.slice(0, 10).map((c) => hitAt(text, c.start, c.end)) };
}

function contextScore(text: string, start: number, end: number, m: Mark) {
  const h = hitAt(text, start, end);
  return common(normalizeQuery(h.prefix), normalizeQuery(m.prefix), true) + common(normalizeQuery(h.suffix), normalizeQuery(m.suffix), false);
}

const ANCHOR = 16; // characters of saved context used as an anchor
const tail = (s: string) => s.replace(/\s+/g, " ").trim().slice(-ANCHOR).trim();
const head = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, ANCHOR).trim();
function allAt(text: string, q: string): { start: number; end: number }[] {
  const re = sentenceRegex(q);
  if (!re) return [];
  const out = [];
  for (const x of text.matchAll(re)) {
    out.push({ start: x.index!, end: x.index! + x[0].length });
    if (out.length > 200) break;
  }
  return out;
}

/** Candidate new versions of an edited quote, best first (score = similarity to the old words, 0..1). */
function findEdited(text: string, m: Mark): { start: number; end: number; score: number }[] {
  const old = m.quote;
  if (!old.trim() || old.length > 5000) return [];
  const maxLen = Math.max(old.length * 3, old.length + 300);
  const pre = tail(m.prefix);
  const suf = head(m.suffix);
  // where the surroundings are now (an empty context means the start / end of the document)
  const lefts = pre.length >= 4 ? allAt(text, pre).map((x) => x.end) : m.prefix.trim() ? [] : [0];
  const rights = suf.length >= 4 ? allAt(text, suf).map((x) => x.start) : m.suffix.trim() ? [] : [text.length];
  const out: { start: number; end: number; score: number; both: boolean }[] = [];
  // both sides found: the span between them is the edited quote
  for (const l of lefts) {
    const r = rights.find((r) => r >= l && r - l <= maxLen);
    if (r === undefined) continue;
    const a = trimSpan(text, l, r);
    if (a.end > a.start) out.push({ ...a, score: similarity(old, text.slice(a.start, a.end)), both: true });
  }
  // one side survived: grow a span from it and keep it only if it still looks like the quote
  if (!out.length) {
    for (const l of lefts.slice(0, 20)) out.push({ ...bestFrom(text, old, l, +1), both: false });
    for (const r of rights.slice(0, 20)) out.push({ ...bestFrom(text, old, r, -1), both: false });
  }
  return out
    .filter((c) => c.end > c.start && c.score >= (c.both ? 0.2 : 0.5))
    .sort((a, b) => b.score - a.score)
    .filter((c, i, all) => all.findIndex((o) => o.start === c.start && o.end === c.end) === i);
}
function trimSpan(text: string, start: number, end: number) {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return { start, end };
}
/** from an anchor, the span (0.5×–2× the old length) most similar to the old quote */
function bestFrom(text: string, old: string, at: number, dir: 1 | -1) {
  let best = { start: at, end: at, score: 0 };
  const lo = Math.max(1, Math.floor(old.length * 0.5));
  const hi = Math.ceil(old.length * 2);
  const step = Math.max(1, Math.floor(old.length / 40));
  for (let len = lo; len <= hi; len += step) {
    const a = dir > 0 ? trimSpan(text, at, Math.min(text.length, at + len)) : trimSpan(text, Math.max(0, at - len), at);
    const sc = similarity(old, text.slice(a.start, a.end));
    if (sc > best.score) best = { ...a, score: sc };
  }
  return best;
}
/** Dice coefficient of character bigrams, ignoring whitespace and case (Hangul compared composed). */
export function similarity(a: string, b: string): number {
  const grams = (s: string) => {
    const t = s.normalize("NFC").toLowerCase().replace(/\s+/g, "");
    const m = new Map<string, number>();
    for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) || 0) + 1);
    return { m, n: Math.max(0, t.length - 1) };
  };
  const A = grams(a);
  const B = grams(b);
  if (!A.n || !B.n) return a.trim() && a.trim() === b.trim() ? 1 : 0;
  let both = 0;
  for (const [g, n] of A.m) both += Math.min(n, B.m.get(g) || 0);
  return (2 * both) / (A.n + B.n);
}
/** characters in common at the end (prefix) or start (suffix) */
function common(a: string, b: string, fromEnd: boolean) {
  let k = 0;
  while (k < a.length && k < b.length && (fromEnd ? a[a.length - 1 - k] === b[b.length - 1 - k] : a[k] === b[k])) k++;
  return k;
}
