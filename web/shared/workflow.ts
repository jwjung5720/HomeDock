import type { EvidenceRef } from "./evidence.ts";
import type { DiffLine, BodyDiffLine } from "./lineDiff.ts";
import type { Item, Related } from "./types.ts";

export type WorkspaceState = {
  version: 1;
  activeHash: string;
  tabs: unknown[];
  snaps: unknown[];
  groups: unknown[];
  panelWidth: number;
  sourceWidth: number;
  sideRail: boolean;
  notePanel?: boolean;
  noteTab?: "source" | "links" | "reads" | "context" | "evidence";
  sourceOnly?: boolean;
  scroll?: Record<string, number>;
  mapLayout?: string;
};
export type NamedWorkspace = { id: string; name: string; updatedAt: number; workspace: WorkspaceState };
export type EvidenceBoard = { id: string; name: string };
export type EvidenceCard = { id: string; boardId: string; title: string; anchor: EvidenceRef; page: number | null; attachment: string | null; comment: string; position: number; createdAt: number; status?: "current" | "changed" | "unresolved" | "missing" | "offline" | "unavailable" };
export type ContextEntry = { item: Item; anchor: EvidenceRef; snippet: string; matched: string[] };
export type ContextResponse = { related: ContextEntry[]; older: ContextEntry | null; partial: boolean };
export type HiddenSource = { id: string; until: number | null; title?: string };
export type DuplicateCandidate = Related & { reason: "bytes" | "url" | "similar"; distinct?: boolean; verdict?: "candidate" | "later" | "distinct" | null };
export type WatchStatus = "checking" | "baseline" | "changed" | "unchanged" | "offline" | "missing" | "failed" | "extractor-changed";
export type WatchState = { enabled: boolean; status: WatchStatus | null; checkedAt: number | null };
export type RevisionInfo = { revision: string; extractor: string; recordedAt: number };
export type WatchDiff = { before: string; after: string; lines: (DiffLine | BodyDiffLine)[] | null };

const STOP = new Set(["the", "this", "that", "and", "for", "with", "from", "are", "was", "has", "have", "not", "하는", "대한", "있는", "그리고", "관련", "어제", "내용", "자료", "메모", "합니다", "확인", "정리", "제목"]);
export function contextTerms(text: string): string[] {
  const normalized = text.normalize("NFKC").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return [...new Set(normalized.match(/[\p{L}\p{N}]{2,}/gu) ?? [])].filter(term => !STOP.has(term) && !/^\d+$/.test(term)).slice(0, 12);
}
export function contextPassage(text: string, terms: string[]) {
  let best: { start: number; end: number; quote: string; matched: string[] } | null = null;
  for (const row of text.matchAll(/[^\r\n]{1,500}/g)) {
    const quote = row[0].trim();
    const plain = quote.normalize("NFKC").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    const matched = terms.filter(term => plain.includes(term));
    if (matched.length < Math.min(2, terms.length) || !matched.length || matched.length <= (best?.matched.length ?? 0)) continue;
    const start = row.index + row[0].indexOf(quote);
    best = { start, end: start + quote.length, quote, matched };
    if (matched.length === terms.length) break;
  }
  return best;
}
export function distinctContext<T extends { id: string; key: string | null }>(rows: T[]) {
  const ids = new Set<string>(), keys = new Set<string>();
  return rows.filter(({id, key}) => {
    if (ids.has(id) || (key && keys.has(key))) return false;
    ids.add(id);
    if (key) keys.add(key);
    return true;
  });
}
