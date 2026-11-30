// What the memo editor shows in the margin beside a paragraph that cites an original ("여백 출처 표시"):
// the source's short name and where in it ("수업노트 · 3쪽"), and, when the original changed since, a word for it.
// Pure: the editor extension (src/citeMargin.ts) fetches and checks; this only reads and words.
import { findAllEvidence, type Evidence, type EvidenceCheck } from "./evidence.ts";

/** file endings that only make a short name longer */
const EXT = /\.(pdf|hwpx?|docx?|pptx?|xlsx?|txt|md|markdown|csv|rtf|html?|png|jpe?g|webp|gif|heic)$/i;
const WHERE = / · (\d+(?:쪽|줄))$/;

export interface SourceName {
  /** what fits in the margin: no file ending, cut with "…" */
  short: string;
  /** the name as the link has it (for the full name in title/aria-label) */
  full: string;
  /** "3쪽" / "12줄", or "" when the link's words do not say */
  where: string;
}

/** Read a citation link's words ("열환경 조사 보고서_2024_최종.pdf · 3쪽") into a short name and a place. */
export function sourceName(label: string, max = 10): SourceName {
  const text = label.replace(/\s+/g, " ").trim();
  const m = text.match(WHERE);
  const full = (m ? text.slice(0, m.index) : text).trim() || "원문";
  const bare = full.replace(EXT, "").trim() || full;
  const chars = Array.from(bare);
  const short = chars.length > max ? chars.slice(0, max - 1).join("").trimEnd() + "…" : bare;
  return { short, full, where: m ? m[1] : "" };
}

/** "3쪽" or "12줄" for a found place, when the link's own words did not say */
export const placeWords = (hit: { page?: number | null; line: number }) => (hit.page ? `${hit.page}쪽` : `${hit.line}줄`);

export interface MarginState {
  /** a word shown beside the name (not colour alone), or null when the place is as it was */
  tag: string | null;
  /** a sentence for the full label */
  note: string;
}

/** What the margin says about a citation, from checkEvidence or from a failed read of the original. */
export function marginState(c: EvidenceCheck | { status: "missing" } | { status: "error" } | null): MarginState {
  if (!c) return { tag: null, note: "" };
  switch (c.status) {
    case "same":
      return { tag: null, note: "" };
    case "found":
      return c.samePlace
        ? { tag: null, note: "원문이 바뀌었지만 인용한 문장은 그 자리에 그대로 있어요." }
        : { tag: "옮겨짐", note: `원문이 바뀌어 인용한 문장이 ${placeWords(c.hit)}로 옮겨졌어요.` };
    case "gone":
      return { tag: "바뀜", note: "원문이 바뀌어 인용한 문장이 지금 원문에 없어요." };
    case "unverified":
      return { tag: "바뀜", note: "원문이 바뀌었어요. 링크에 인용문이 없어 위치는 확인하지 못했어요." };
    case "noText":
      return { tag: "글자 없음", note: "지금 원문에서 읽을 수 있는 글자가 없어요." };
    case "missing":
      return { tag: "사라짐", note: "원문을 찾을 수 없어요. 지워졌거나 다른 곳으로 옮겨졌어요." };
    case "error":
      return { tag: "확인 못 함", note: "원문을 읽지 못해 인용한 문장을 확인하지 못했어요." };
  }
}

/** A failed read of the original that means it is not there any more (vs. a network or server hiccup). */
export const isMissing = (message: string) => /없는 파일|없는 자료|not found|404/i.test(message);

export interface CiteBlock {
  /** 1-based line of the body where the cited paragraph (or quote) starts: the margin mark sits beside it */
  line: number;
  items: Evidence[];
}

const isQuote = (s: string) => /^\s{0,3}>/.test(s);
/** a line that starts its own block even without a blank line before it */
const startsBlock = (s: string) => /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|```|~~~)/.test(s.replace(/^\s{0,3}>\s?/, ""));

/**
 * The citations of a memo grouped by the paragraph they are in. A quote block ("> …" lines, as the app writes
 * citations) is one paragraph; a list item or heading is its own. The same link twice in one paragraph counts once.
 */
export function citeBlocks(body: string): CiteBlock[] {
  if (!body.includes("open=")) return [];
  const lines = body.split(/\r\n|\r|\n/);
  const blocks = new Map<number, CiteBlock>();
  for (const e of findAllEvidence(body)) {
    let l = e.line - 1;
    while (l > 0 && lines[l - 1].trim() && !startsBlock(lines[l]) && isQuote(lines[l - 1]) === isQuote(lines[l]) && (!isQuote(lines[l]) || lines[l - 1].replace(/^\s*>\s?/, "").trim())) l--;
    const b = blocks.get(l + 1) ?? { line: l + 1, items: [] };
    if (!b.items.some((x) => x.href === e.href)) b.items.push(e);
    blocks.set(l + 1, b);
  }
  return [...blocks.values()].sort((a, b) => a.line - b.line);
}
