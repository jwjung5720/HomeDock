// Lines of a memo that name a day ("12월 9일 발표", "- [ ] 내일 3시 팀플 회의") become calendar to-dos.
// Careful on purpose: a quote, a heading, code, or a day already past is never taken, and plain prose needs an
// explicit date (월/일, M/D, 내일·모레, 다음주 X요일) — only a checkbox line may use any date the to-do parser reads.
import { parseWhen } from "./when.ts";

export interface NoteDate { key: string; title: string; date: string; time: string | null; line: number }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const EXPLICIT = /(\d{1,2}\s?월\s?\d{1,2}\s?일|(?:^|\s)\d{1,2}\/\d{1,2}(?=\s|$|[^\d/])|(?:^|\s)(?:내일|모레|글피)(?=\s|$)|(?:이번|다음|다다음)\s?주\s*[월화수목금토일](?:요일)?)/;

/** the plain words of a markdown line: list / checkbox / heading marks, emphasis and links taken off */
function plain(line: string) {
  return line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_m, a, b) => b || a)
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** a stable key for one line, so the same line is never added twice and a removed to-do is not added back */
export const lineKey = (text: string) => plain(text).replace(/\s+/g, "").toLocaleLowerCase().slice(0, 120);

export function findNoteDates(body: string, today: Date): NoteDate[] {
  const out: NoteDate[] = [];
  const seen = new Set<string>();
  let fence = false;
  body.split("\n").forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; return; }
    if (fence || /^\s*(>|#|\|)/.test(raw)) return; // code, quotes (that is the source's text), headings, tables
    const checkbox = /^\s*[-*+]\s+\[ \]\s+/.test(raw);
    if (/^\s*[-*+]\s+\[[xX]\]/.test(raw)) return; // already done
    const text = plain(raw);
    if (!text || text.length > 100) return;
    if (!checkbox && !EXPLICIT.test(text)) return;
    const w = parseWhen(text, today);
    if (!w.date || w.date < iso(today)) return;
    const title = w.title.replace(/^[\s,.:·-]+|[\s,.:·-]+$/g, "").replace(/\s?(까지|에|에는)$/, "").trim();
    if (title.length < 2) return;
    const key = lineKey(raw);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, title: title.slice(0, 120), date: w.date, time: w.time, line: i + 1 });
  });
  return out.slice(0, 30);
}
