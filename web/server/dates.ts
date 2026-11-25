// Rule-based finder for Korean to-dos in extracted text ("11월 26일 오후 2시 발표", "~까지 제출").
// No AI: a date + a to-do word on the same line becomes a *suggestion* the user accepts or dismisses.

export interface Found {
  date: string; // YYYY-MM-DD
  time: string | null; // HH:MM
  title: string;
  snippet: string;
}

const KEYWORD = /(마감|제출|발표|시험|고사|퀴즈|예약|회의|미팅|면접|출발|도착|체크인|리허설|약속|결제|납부|송금|까지)/;
// 2026년 11월 26일 · 2026.11.26 · 2026-11-26 · 2026/11/26 · 11월 26일
const DATE =
  /(?:(\d{4})\s*(?:년\s*|[.\-/]\s*)(\d{1,2})\s*(?:월\s*|[.\-/]\s*)(\d{1,2})\s*일?|(\d{1,2})\s*월\s*(\d{1,2})\s*일)(?:\s*\(?[월화수목금토일]\)?(?:요일)?)?/;
// 오후 2시 30분 · 오전 10시 반 · 14:00
const TIME = /(?:(오전|오후)\s*)?(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?|(?<![\d.])(\d{1,2}):(\d{2})(?!\d)/;

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAY = 864e5;

function valid(y: number, m: number, d: number) {
  const x = new Date(y, m - 1, d);
  return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d;
}

/** Year for "11월 26일" without a year: the one that lands soonest after `base` (allowing 60 days back). */
function guessYear(m: number, d: number, base: Date): number | null {
  const opts = [base.getFullYear() - 1, base.getFullYear(), base.getFullYear() + 1]
    .filter((y) => valid(y, m, d))
    .map((y) => ({ y, diff: (new Date(y, m - 1, d).getTime() - base.getTime()) / DAY }));
  const fit = opts.filter((o) => o.diff >= -60 && o.diff <= 305);
  return fit.length ? fit.sort((a, b) => a.diff - b.diff)[0].y : null;
}

export function parseTime(s: string): string | null {
  const t = s.match(TIME);
  if (!t) return null;
  if (t[5] != null) {
    const h = +t[5], mi = +t[6];
    return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : null;
  }
  let h = +t[2];
  const mi = t[4] ? 30 : t[3] ? +t[3] : 0;
  if (t[1] === "오후" && h < 12) h += 12;
  if (t[1] === "오전" && h === 12) h = 0;
  return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : null;
}

function cleanTitle(line: string, dateText: string, kw: string): string {
  let t = line
    .replace(dateText, " ")
    .replace(new RegExp(TIME.source, "g"), " ")
    .replace(/^[\s#>*\-·•]+/, "")
    .replace(/^\d{1,2}[.)]\s+/, "") // list numbering "1. " / "2) "
    .replace(/(^|\s)까지(?=\s|$)/g, " ") // left over from "…일까지"
    .replace(/[\s,·:\-–]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) t = kw;
  return [...t].length > 40 ? [...t].slice(0, 39).join("") + "…" : t;
}

/**
 * @param base  when the file was saved; years are guessed relative to it
 * @param now   suggestions older than a week before `now` are dropped (history, not to-dos)
 */
export function findTodos(text: string | null | undefined, base: Date, now: Date = new Date()): Found[] {
  if (!text) return [];
  const out: Found[] = [];
  const seen = new Set<string>();
  const lines = text
    .normalize("NFC")
    .replace(/-{6,}Page \(\d+\) Break-{6,}/g, "\n")
    .split(/\r?\n|(?<=[.!?。])\s+/);
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length > 200) continue; // long prose paragraphs are rarely to-dos
    const dm = line.match(DATE);
    const km = line.match(KEYWORD);
    if (!dm || !km) continue;
    let y: number | null, m: number, d: number;
    if (dm[1]) [y, m, d] = [+dm[1], +dm[2], +dm[3]];
    else {
      [m, d] = [+dm[4], +dm[5]];
      y = guessYear(m, d, base);
    }
    if (y == null || !valid(y, m, d)) continue;
    const when = new Date(y, m - 1, d);
    if (when.getTime() < now.getTime() - 7 * DAY || when.getTime() > now.getTime() + 400 * DAY) continue;
    const title = cleanTitle(line, dm[0], km[1]);
    const date = iso(when);
    const key = date + "|" + title;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date, time: parseTime(line.replace(dm[0], " ")), title, snippet: line.slice(0, 160) });
  }
  return out;
}
