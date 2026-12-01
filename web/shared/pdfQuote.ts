// Text selected in the PDF viewer (pdf.js text layer) → the exact range of the server's extracted text, so a quote
// made by dragging in the PDF is the same kind of exact citation as one made from the text. Spacing and line breaks
// differ between pdf.js and pdftotext, so the match ignores whitespace; a sentence that occurs on several pages is
// taken from the page the selection was made on.

const PAGE = /-{6,}Page \((\d+)\) Break-{6,}/g;

/** where each page's text lies ("Page (0) Break" ends page 1) */
export function pageRanges(text: string): { page: number; start: number; end: number }[] {
  const out: { page: number; start: number; end: number }[] = [];
  let start = 0, page = 1;
  for (const m of text.matchAll(PAGE)) {
    out.push({ page, start, end: m.index! });
    start = m.index! + m[0].length;
    page = Number(m[1]) + 2;
  }
  out.push({ page, start, end: text.length });
  return out;
}

/** the text without whitespace and page markers, with the original position of every kept character */
function squeeze(text: string) {
  const keep: number[] = [];
  let s = "";
  const markers = [...text.matchAll(PAGE)].map((m) => [m.index!, m.index! + m[0].length] as const);
  let mi = 0;
  for (let i = 0; i < text.length; i++) {
    while (mi < markers.length && i >= markers[mi][1]) mi++;
    if (mi < markers.length && i >= markers[mi][0]) continue;
    if (/\s/.test(text[i])) continue;
    keep.push(i);
    s += text[i];
  }
  return { s, keep };
}

/**
 * The range of `text` that `selected` (as the PDF viewer gives it) stands for, or null when it is not there or is
 * ambiguous (several places on the chosen page).
 */
export function findPdfSelection(text: string, selected: string, page?: number | null): { start: number; end: number; page: number } | null {
  const want = selected.normalize("NFC").replace(/\s+/g, "");
  if (want.length < 2) return null;
  const { s, keep } = squeeze(text);
  const hits: number[] = [];
  for (let at = s.indexOf(want); at >= 0; at = s.indexOf(want, at + 1)) hits.push(at);
  if (!hits.length) return null;
  const ranges = pageRanges(text);
  const pageOf = (pos: number) => ranges.find((r) => pos >= r.start && pos <= r.end)?.page ?? 1;
  const located = hits.map((h) => ({ start: keep[h], end: keep[h + want.length - 1] + 1 })).map((r) => ({ ...r, page: pageOf(r.start) }));
  const onPage = page ? located.filter((r) => r.page === page) : located;
  const pool = onPage.length ? onPage : located;
  return pool.length === 1 ? pool[0] : null;
}
