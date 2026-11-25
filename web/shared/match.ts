// Finds where a search query appears in extracted text, for the "matched passage" line
// and the PDF page to open. Karakeep's search tells us *which* items match, not *where*.

export interface Seg {
  t: string;
  hit: boolean;
}
export interface Passage {
  segs: Seg[];
  page: number | null; // 1-based PDF page, when the text carries page markers
}

// Karakeep's PDF extractor separates pages with this line.
const PAGE_BREAK = /-{6,}Page \((\d+)\) Break-{6,}/g;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function terms(query: string): string[] {
  return query
    .normalize("NFC")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

// One regex per term. Hangul terms allow whitespace between syllables, because Korean
// OCR often splits words ("컵 홀더") and people type them joined ("컵홀더") or not.
export function termRegex(term: string): RegExp {
  const chars = [...term];
  const body = chars.map(escapeRe).join("\\s*");
  return new RegExp(body, "giu");
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function pageAt(text: string, index: number): number | null {
  PAGE_BREAK.lastIndex = 0;
  let seen = false;
  let m: RegExpExecArray | null;
  let page = 1;
  while ((m = PAGE_BREAK.exec(text))) {
    seen = true;
    if (m.index >= index) return page;
    page = Number(m[1]) + 2; // marker "Page (0) Break" ends page 1
  }
  return seen ? page : null;
}

// A joined Korean compound ("브랜드사례") that doesn't occur as is: try it as two parts
// ("브랜드" + "사례"), the way the search engine itself splits it.
function expandTerms(src: string, ts: string[]): string[] {
  const out: string[] = [];
  for (const t of ts) {
    const chars = [...t];
    if (termRegex(t).test(src) || chars.length < 4 || !/^[가-힣]+$/.test(t)) {
      out.push(t);
      continue;
    }
    let split: string[] | null = null;
    for (let i = 2; i <= chars.length - 2 && !split; i++) {
      const a = chars.slice(0, i).join("");
      const b = chars.slice(i).join("");
      if (termRegex(a).test(src) && termRegex(b).test(src)) split = [a, b];
    }
    out.push(...(split || [t]));
  }
  return out;
}

/** Best passage around the first place where the most query terms meet. */
export function findPassage(
  text: string | null | undefined,
  query: string,
  radius = 70,
): Passage | null {
  if (!text) return null;
  const src = text.normalize("NFC");
  const ts = expandTerms(src, terms(query));
  if (!ts.length) return null;
  const hits: { start: number; end: number; term: number }[] = [];
  ts.forEach((t, i) => {
    for (const m of src.matchAll(termRegex(t)))
      hits.push({ start: m.index!, end: m.index! + m[0].length, term: i });
  });
  if (!hits.length) return null;
  // page markers become spaces (same length) so a window cut through one leaves no fragment
  const shown = src.replace(PAGE_BREAK, (m) => " ".repeat(m.length));
  hits.sort((a, b) => a.start - b.start);
  // choose the anchor whose window covers the most distinct terms
  let best = hits[0];
  let bestScore = -1;
  for (const h of hits) {
    const covered = new Set(
      hits
        .filter((x) => x.start >= h.start && x.end <= h.start + radius * 2)
        .map((x) => x.term),
    ).size;
    if (covered > bestScore) {
      best = h;
      bestScore = covered;
    }
  }
  const from = Math.max(0, best.start - radius);
  const to = Math.min(src.length, best.end + radius);
  const inWin = hits.filter((h) => h.start >= from && h.end <= to);
  const segs: Seg[] = [];
  let cur = from;
  for (const h of inWin) {
    if (h.start < cur) continue;
    if (h.start > cur) segs.push({ t: shown.slice(cur, h.start), hit: false });
    segs.push({ t: shown.slice(h.start, h.end), hit: true });
    cur = h.end;
  }
  if (cur < to) segs.push({ t: shown.slice(cur, to), hit: false });
  const clean = segs
    .map((s) => ({ ...s, t: s.t.replace(/\s+/g, " ") }))
    .filter((s) => s.t.length);
  if (from > 0) clean.unshift({ t: "…", hit: false });
  if (to < src.length) clean.push({ t: "…", hit: false });
  return { segs: clean, page: pageAt(src, best.start) };
}

/** Whole text split into plain and matched pieces, for highlighting every occurrence. */
export function highlightAll(text: string, query: string): Seg[] {
  const ts = terms(query);
  if (!ts.length) return [{ t: text, hit: false }];
  const hits: [number, number][] = [];
  for (const t of ts) for (const m of text.matchAll(termRegex(t))) hits.push([m.index!, m.index! + m[0].length]);
  hits.sort((a, b) => a[0] - b[0]);
  const segs: Seg[] = [];
  let cur = 0;
  for (const [s, e] of hits) {
    if (s < cur) continue;
    if (s > cur) segs.push({ t: text.slice(cur, s), hit: false });
    segs.push({ t: text.slice(s, e), hit: true });
    cur = e;
  }
  if (cur < text.length) segs.push({ t: text.slice(cur), hit: false });
  return segs;
}

/** Plain text with page markers removed, for showing extracted text in full. */
export function cleanText(text: string): string {
  return text
    .normalize("NFC")
    .replace(PAGE_BREAK, "\n")
    .replace(/\r\n/g, "\n")
    .trim();
}
