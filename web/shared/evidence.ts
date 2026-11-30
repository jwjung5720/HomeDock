// Evidence links in notes: a note line points back at a place in a ReFind document with the same
// in-app address the sentence search already uses (#open=<id>&at=<start>-<end>&rev=<revision>),
// plus the quoted words so the place can be checked again after the original changes.
// Nothing here fetches a URL: a link is only parsed, its id checked, and the document read through ReFind.
import { hitAt, locate, type Hit } from "./locate.ts";

/** Same id rule as the server's /api/text/:id route (Karakeep id or nas:<doc id>). */
export const ITEM_ID_RE = /^(nas:)?[\w-]+$/;
/** Longer quotes are not put into the link (it would get unwieldy); such links are checked by position only. */
export const QUOTE_MAX = 1000;
const REV_MAX = 120;

export interface EvidenceRef {
  itemId: string;
  start: number;
  end: number;
  /** revision of the document when the place was picked */
  revision: string;
  /** the exact words at that place, when the link carries them */
  quote: string | null;
}
export interface Evidence extends EvidenceRef {
  /** link text in the note (or the quote for a bare link) */
  label: string;
  /** 1-based line of the note body the link is on */
  line: number;
  href: string;
}

/**
 * One value of the address. Letters and digits outside ASCII (Korean) stay as they are: written as %ED%95%9C
 * each syllable took nine characters, and the link filled the editor. Everything else that could end the link
 * in Markdown or split the address (( ) [ ] < > & = # + % and line breaks) is percent-escaped and a space is "+", so it reads back the same.
 */
const wellFormed = (v: string) => {
  const fn = (v as unknown as { toWellFormed?: () => string }).toWellFormed;
  return typeof fn === "function" ? fn.call(v) : v.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
};

const part = (v: string) =>
  Array.from(wellFormed(v), (c) => (/^[A-Za-z0-9\-_.~]$/.test(c) || (c.charCodeAt(0) > 127 && /^[\p{L}\p{N}]$/u.test(c)) ? c : c === " " ? "+" : encodeURIComponent(c).replace(/\(/g, "%28").replace(/\)/g, "%29"))).join("");

/** In-app address of a place (read back with URLSearchParams). */
export function evidenceHash(r: EvidenceRef): string {
  const h: [string, string][] = [["open", r.itemId], ["at", `${r.start}-${r.end}`], ["rev", r.revision]];
  if (r.quote && r.quote.length <= QUOTE_MAX) h.push(["quote", r.quote]);
  return "#" + h.map(([k, v]) => `${k}=${part(v)}`).join("&");
}

/** Read an evidence address. Anything that is not exactly a valid place gives null. */
export function parseEvidenceHash(hash: string): EvidenceRef | null {
  const s = hash.startsWith("#") ? hash.slice(1) : hash;
  let h: URLSearchParams;
  try {
    h = new URLSearchParams(s);
  } catch {
    return null;
  }
  const itemId = h.get("open") || "";
  const at = (h.get("at") || "").match(/^(\d{1,9})-(\d{1,9})$/);
  const revision = h.get("rev") || "";
  const quote = h.get("quote");
  if (!ITEM_ID_RE.test(itemId) || itemId.length > 100 || !at || !revision || revision.length > REV_MAX) return null;
  const start = Number(at[1]);
  const end = Number(at[2]);
  if (end <= start) return null;
  if (quote !== null && (quote.length > QUOTE_MAX || !quote)) return null;
  return { itemId, start, end, revision, quote };
}

const oneLine = (s: string) => s.replace(/-{6,}Page \(\d+\) Break-{6,}/g, " ").replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Markdown to append to a note: the quote, then a link back to the place. */
export function evidenceMarkdown(p: { itemId: string; title: string; revision: string; hit: Pick<Hit, "start" | "end" | "quote" | "page" | "line"> }): string {
  const where = p.hit.page ? `${p.hit.page}쪽` : `${p.hit.line}줄`;
  const label = cut(oneLine(p.title).replace(/[[\]]/g, ""), 80) || "원문";
  const href = evidenceHash({ itemId: p.itemId, start: p.hit.start, end: p.hit.end, revision: p.revision, quote: p.hit.quote });
  return `> ${cut(oneLine(p.hit.quote), 300)}\n> — [${label} · ${where}](${href})`;
}

const MD_LINK = /\[([^\]\n]{0,300})\]\(([^)\s]{1,4000})\)/g;
const BARE = /(^|[\s<])((?:https?:\/\/[^\s<>()]+)?#open=[^\s<>()]+)/g;

/** Replace fenced and inline code with spaces of the same length (keeping line breaks) so code examples are never treated as citations. */
function maskCode(body: string): string {
  const out = body.split("");
  let i = 0;
  let fenceChar = "";
  let fenceLen = 0;
  while (i < body.length) {
    const lineStart = i;
    let lineEnd = body.indexOf("\n", i);
    if (lineEnd < 0) lineEnd = body.length;
    const rawLine = body.slice(lineStart, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (fenceChar) {
      for (let k = lineStart; k < lineEnd; k++) if (out[k] !== "\r") out[k] = " ";
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
    } else {
      const open = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"))) {
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        for (let k = lineStart; k < lineEnd; k++) if (out[k] !== "\r") out[k] = " ";
      } else {
        // mask inline code spans within this line
        let j = lineStart;
        while (j < lineEnd) {
          if (body[j] === "`") {
            let ticks = 0;
            while (j + ticks < lineEnd && body[j + ticks] === "`") ticks++;
            const delim = "`".repeat(ticks);
            let closeAt = -1;
            let search = j + ticks;
            while (search < lineEnd) {
              const found = body.indexOf(delim, search);
              if (found < 0 || found >= lineEnd) break;
              const beforeOk = found === 0 || body[found - 1] !== "`";
              const afterOk = found + ticks >= lineEnd || body[found + ticks] !== "`";
              if (beforeOk && afterOk) {
                closeAt = found + ticks;
                break;
              }
              search = found + 1;
            }
            if (closeAt > 0) {
              for (let k = j; k < closeAt; k++) if (out[k] !== "\r") out[k] = " ";
              j = closeAt;
              continue;
            }
            j += ticks;
            continue;
          }
          j++;
        }
      }
    }
    i = lineEnd + 1;
  }
  return out.join("");
}

function scanEvidence(body: string, origin: string | undefined, unique: boolean): Evidence[] {
  const masked = maskCode(body);
  const out: Evidence[] = [];
  const seen = new Set<string>();
  const lineAt = (i: number) => body.slice(0, i).split(/\r\n|\r|\n/).length;
  const add = (href: string, label: string, index: number) => {
    const hashAt = href.indexOf("#");
    if (hashAt < 0) return;
    const before = href.slice(0, hashAt);
    if (before) {
      if (!origin) return;
      let u: URL;
      try {
        u = new URL(href);
      } catch {
        return;
      }
      if (u.origin !== origin || (u.pathname !== "/" && u.pathname !== "")) return;
    }
    const ref = parseEvidenceHash(href.slice(hashAt));
    if (!ref || (unique && seen.has(href))) return;
    if (unique) seen.add(href);
    out.push({ ...ref, label: label || (ref.quote ? cut(oneLine(ref.quote), 80) : "원문 위치"), line: lineAt(index), href });
  };
  for (const m of masked.matchAll(MD_LINK)) add(m[2], m[1].trim(), m.index!);
  for (const m of masked.matchAll(BARE)) {
    // skip the href of a Markdown link (already taken above)
    const at = m.index! + m[1].length;
    if (masked[at - 1] === "(" || masked.slice(Math.max(0, at - 2), at) === "](") continue;
    add(m[2], "", at);
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Evidence links in a note body (deduplicated by href, ignoring code blocks and inline code).
 * A full URL counts only when its origin is `origin` (this ReFind); links to anything else are ignored.
 */
export function findEvidence(body: string, origin?: string): Evidence[] {
  return scanEvidence(body, origin, true);
}

/** Every occurrence of an evidence link in a note body (including repeated hrefs across paragraphs, ignoring code). */
export function findAllEvidence(body: string, origin?: string): Evidence[] {
  return scanEvidence(body, origin, false);
}

export type EvidenceCheck =
  /** same revision, same characters: the place as it was picked */
  | { status: "same"; hit: Hit }
  /** the document changed, but the quoted words are still there (maybe elsewhere) */
  | { status: "found"; hit: Hit; count: number; samePlace: boolean }
  /** the document changed and the quoted words are no longer in it */
  | { status: "gone" }
  /** the document changed and the link has no quote to check against */
  | { status: "unverified" }
  /** the document has no readable text now */
  | { status: "noText" };

/** Check a place against the document as it is now. Never paints an old range onto changed text. */
export function checkEvidence(text: string | null, revision: string, r: EvidenceRef): EvidenceCheck {
  if (!text) return { status: "noText" };
  const inRange = r.end <= text.length;
  if (revision === r.revision && inRange && (r.quote === null || text.slice(r.start, r.end) === r.quote)) return { status: "same", hit: hitAt(text, r.start, r.end) };
  if (!r.quote) return { status: "unverified" };
  const { hits, total } = locate(text, r.quote, 200);
  if (!hits.length) return { status: "gone" };
  const best = hits.reduce((a, h) => (Math.abs(h.start - r.start) < Math.abs(a.start - r.start) ? h : a));
  return { status: "found", hit: best, count: total, samePlace: best.start === r.start && best.end === r.end };
}

/**
 * What the viewer says about a checked place. `from`: opened from a note's evidence list, or from an address (reload, shared link).
 * Returns null when there is nothing to warn about for an address that still points at the same text.
 */
export function evidenceNotice(c: EvidenceCheck, r: EvidenceRef, from: "note" | "link" = "note"): { tone: "ok" | "warn"; text: string; quote: string | null } | null {
  const since = from === "note" ? "메모에 붙인 뒤" : "이 링크를 만든 뒤";
  switch (c.status) {
    case "same":
      return from === "note" ? { tone: "ok", text: "메모에 붙일 때와 같은 원문이에요. 그때 고른 위치를 칠했어요.", quote: null } : null;
    case "found":
      return {
        tone: "warn",
        text:
          (c.samePlace ? `${since} 원문이 바뀌었지만, 인용한 문장은 같은 자리에 그대로 있어요.` : `${since} 원문이 바뀌었어요. 인용한 문장을 지금 원문의 ${c.hit.page ? c.hit.page + "쪽 " : ""}${c.hit.line}줄에서 찾아 칠했어요.`) +
          (c.count > 1 ? ` 같은 문장이 ${c.count}곳에 있어 원래 위치와 가장 가까운 곳을 골랐어요.` : ""),
        quote: null,
      };
    case "gone":
      return { tone: "warn", text: `${since} 원문이 바뀌어, 인용한 문장이 지금 원문에 없어요. 아무 곳도 칠하지 않았어요.`, quote: r.quote };
    case "unverified":
      return { tone: "warn", text: `${since} 원문이 바뀌었어요. 링크에 인용문이 없어 위치를 확인할 수 없으므로 칠하지 않았어요.`, quote: null };
    case "noText":
      return { tone: "warn", text: r.quote ? "지금 원문에서 읽을 수 있는 글자가 없어 인용문을 확인하지 못했어요." : "지금 원문에서 읽을 수 있는 글자가 없어요.", quote: r.quote };
  }
}

/** Item ids a memo body points at with evidence links ("#open=…", bare or on any ReFind address). */
export function evidenceTargets(body: string): Set<string> {
  const origins = new Set([...body.matchAll(/https?:\/\/[^\s/)#\]]+/g)].map((m) => m[0]));
  const refs = [...findEvidence(body), ...[...origins].flatMap((o) => findEvidence(body, o))];
  return new Set(refs.map((r) => r.itemId));
}

/**
 * Point every link in a note body that uses `oldHref` at the place the quoted words are now, and update the
 * "· N쪽/N줄" at the end of the link's label to match. Text outside those links is left exactly as it was.
 */
export function relinkEvidence(body: string, oldHref: string, now: EvidenceRef & { page: number | null; line: number }): string {
  const href = evidenceHash(now);
  const where = now.page ? `${now.page}쪽` : `${now.line}줄`;
  const esc = oldHref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return body.replace(new RegExp(`\\[([^\\]\\n]{0,300})\\]\\(${esc}\\)`, "g"), (_all, label: string) =>
    `[${/ · \d+(쪽|줄)$/.test(label) ? label.replace(/ · \d+(쪽|줄)$/, ` · ${where}`) : label}](${href})`);
}
