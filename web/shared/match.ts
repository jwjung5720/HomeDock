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
  // a number is a whole number ("3" is not the 3 in "23:59"); Latin words don't match inside longer words
  if (/^\d+$/.test(term)) return new RegExp(`(?<!\\d)${body}(?!\\d)`, "giu");
  if (/^[A-Za-z]{1,2}$/.test(term)) return new RegExp(`(?<![A-Za-z])${body}(?![A-Za-z])`, "giu");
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

function* passagePages(text: string) {
  let start = 0;
  let lastPage: number | null = null;
  for (const marker of text.matchAll(PAGE_BREAK)) {
    lastPage = Number(marker[1]) + 1; // Page (0) Break ends page 1
    yield { text: text.slice(start, marker.index), page: lastPage };
    start = marker.index! + marker[0].length;
  }
  yield { text: text.slice(start), page: lastPage === null ? null : lastPage + 1 };
}

/** Count known PDF pages from the extraction markers, including blank marked pages. */
export function pdfPageCount(text: string | null | undefined): number | null {
  if (!text) return null;
  let page: number | null = null;
  let end = 0;
  for (const marker of text.matchAll(PAGE_BREAK)) {
    page = Number(marker[1]) + 1;
    end = marker.index! + marker[0].length;
  }
  return page === null ? null : page + (text.slice(end).trim() ? 1 : 0);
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
  const patterns = ts.map(termRegex);
  let best: { start: number; end: number; score: number; hits: { start: number; end: number; term: number }[]; text: string; page: number | null } | null = null;

  // Score each page separately. Otherwise a window can include terms on the next
  // page, jump to the previous page, and show a snippet from both.
  for (const section of passagePages(src)) {
    const hits = patterns.flatMap((pattern, term) =>
      [...section.text.matchAll(pattern)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, term })),
    ).sort((a, b) => a.start - b.start);
    for (const h of hits) {
      const score = new Set(
        hits.filter((x) => x.start >= h.start && x.end <= h.start + radius * 2).map((x) => x.term),
      ).size;
      if (!best || score > best.score) best = { ...h, score, hits, ...section };
    }
  }
  if (!best) return null;
  const shown = best.text;
  const from = Math.max(0, best.start - radius);
  const to = Math.min(shown.length, best.end + radius);
  const inWin = best.hits.filter((h) => h.start >= from && h.end <= to);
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
  if (to < shown.length) clean.push({ t: "…", hit: false });
  return { segs: clean, page: best.page };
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

/**
 * The words to show for a result. The keyword preview (passage) is chosen by the search words; an AI citation
 * can point somewhere else — a line, or another PDF page. Then the cited quote is shown instead, so the words
 * on screen belong to the place the "open" button goes to. null: show the keyword preview.
 */
export function quoteForPlace(passage: { page: number | null } | null | undefined, page?: number | null, line?: number | null, quote?: string): string | null {
  return quote && (line != null || (page != null && page !== passage?.page)) ? quote : null;
}

/**
 * Turn a search passage (whitespace collapsed, maybe cut with "…") back into a place in the original text that can be
 * quoted: the sentence(s) around it, at most `max` characters. Null when the passage is not in this text.
 */
export function passagePlace(text: string | null | undefined, passage: Passage | null | undefined, max = 300): { start: number; end: number; quote: string; line: number } | null {
  if (!text || !passage) return null;
  const shown = passage.segs.map((s) => s.t).join("").replace(/^…|…$/g, "").trim();
  if (!shown) return null;
  const pattern = new RegExp(shown.split(/\s+/).map(escapeRe).join("\\s+"));
  const m = pattern.exec(text);
  if (!m) return null;
  // widen to whole sentences (a sentence ends at . ! ? 。 or a blank line), but not past `max`
  const stop = /[.!?。](?=\s)|\n\s*\n/g;
  let start = 0;
  for (const s of text.slice(0, m.index).matchAll(stop)) start = s.index! + s[0].length;
  stop.lastIndex = m.index + m[0].length;
  const after = stop.exec(text);
  let end = after ? after.index + (after[0].startsWith("\n") ? 0 : 1) : text.length;
  while (start < m.index && /\s/.test(text[start])) start++;
  if (m.index - start > max / 2) start = m.index;
  if (end - start > max) end = Math.max(m.index + m[0].length, start + max);
  return { start, end, quote: text.slice(start, end), line: text.slice(0, start).split("\n").length };
}
