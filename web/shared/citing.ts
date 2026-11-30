// Where a memo uses one source: for each citation of the source, the writer's paragraph that rests on it.
// A citation from the source pane is "> quote" lines ending in "> — [label](#open=…)"; the writer's own point is
// the paragraph just above that quote. A link inside a sentence is its own paragraph's citation.
// ReFind only knows that this paragraph cites this source, not whether the sentence is still true.
import { findAllEvidence } from "./evidence.ts";

export interface CitingParagraph {
  /** 1-based line to open the memo at: the start of the writer's paragraph (or of the quote if there is none) */
  line: number;
  /** the writer's paragraph (links reduced to their text), "" when the quote stands alone */
  context: string;
  /** what was quoted from the source */
  quote: string;
  label: string;
  href: string;
}

const CLIP = 240;
const clip = (s: string) => (s.length > CLIP ? s.slice(0, CLIP - 1) + "…" : s);
const plain = (s: string) => s.replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, "$1").replace(/\s+/g, " ").trim();
const isQuote = (l: string) => /^\s{0,3}>/.test(l);
const blank = (l: string | undefined) => l === undefined || !l.trim();

export function citingParagraphs(body: string, itemId: string): CitingParagraph[] {
  if (!body.includes("open=")) return [];
  const lines = body.split(/\r\n|\r|\n/);
  const out: CitingParagraph[] = [];
  for (const e of findAllEvidence(body)) {
    if (e.itemId !== itemId) continue;
    const at = e.line - 1;
    if (isQuote(lines[at] ?? "")) {
      let top = at;
      while (top > 0 && isQuote(lines[top - 1])) top--;
      const quote = plain(lines.slice(top, at + 1).map((l) => l.replace(/^\s{0,3}>\s?/, "")).filter((l) => !/^—\s*\[/.test(l.trim())).join(" "));
      // the writer's paragraph above (skipping blank lines; another quote above means there is none)
      let end = top - 1;
      while (end >= 0 && blank(lines[end])) end--;
      let start = end;
      while (start > 0 && !blank(lines[start - 1]) && !isQuote(lines[start - 1])) start--;
      const ctx = end >= 0 && !isQuote(lines[end]) ? plain(lines.slice(start, end + 1).join(" ")) : "";
      out.push({ line: ctx ? start + 1 : top + 1, context: clip(ctx), quote: clip(quote || e.quote || ""), label: e.label, href: e.href });
    } else {
      let start = at, end = at;
      while (start > 0 && !blank(lines[start - 1])) start--;
      while (end < lines.length - 1 && !blank(lines[end + 1])) end++;
      out.push({ line: start + 1, context: clip(plain(lines.slice(start, end + 1).join(" "))), quote: clip(e.quote ?? ""), label: e.label, href: e.href });
    }
  }
  return out;
}
