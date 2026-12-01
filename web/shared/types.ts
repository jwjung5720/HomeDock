import type { Passage } from "./match.ts";

export type Kind = "image" | "pdf" | "link" | "text" | "file";

export interface Item {
  id: string; // Karakeep bookmark id
  kind: Kind;
  title: string;
  fileName: string | null;
  url: string | null; // web address for links
  site: string | null;
  createdAt: string;
  tags: { name: string; by: "ai" | "human" }[];
  summary: string | null;
  thumb: string | null; // same-origin URL
  original: string | null; // same-origin URL of the stored file, or the web URL
  passage: Passage | null; // where the query matched, when searching
  processing: boolean;
  where: Where;
  /** other places holding the same file (same content), e.g. "이 PC에서 넣음" for a NAS file also uploaded */
  copies?: string[];
}

/** One row of the library: the item plus what ReFind knows about its use. */
export interface LibraryEntry extends Item {
  cited: number; // memos quoting it
  lastOpened: string | null;
}

/** Where the original lives. NAS originals are read in place; "stored" = a copy kept by Karakeep. */
export interface Where {
  type: "nas" | "stored" | "web";
  label: string; // short, for chips: "NAS · 학교/마케팅원론"
  detail: string; // full path or address
  state: "ok" | "offline" | "missing";
}

export interface ItemDetail extends Item {
  text: string | null; // extracted text (OCR / PDF / page / note)
  textSource: "ocr" | "pdf" | "page" | "note" | null;
}

export type JobState = "running" | "done" | "failed";
export interface Job {
  id: string;
  name: string;
  kind: Kind;
  bookmarkId: string | null;
  duplicate?: "url" | "bytes";
  requestId?: string;
  state: JobState;
  step: string; // shown to the user, Korean
  startedAt: string;
  finishedAt: string | null;
}

export interface Todo {
  id: number;
  title: string;
  date: string; // YYYY-MM-DD
  time: string | null; // HH:MM
  done: boolean;
  itemId: string | null; // the saved file/link this to-do came from or belongs to
  itemTitle: string | null;
  origin: "user" | "file" | "note"; // typed by the user, accepted from a file suggestion, or read from a memo's dated line
}

export interface Suggestion {
  id: number;
  itemId: string;
  itemTitle: string;
  title: string;
  date: string;
  time: string | null;
  snippet: string; // the line in the file it came from
}

export interface OpenedItem {
  itemId: string;
  itemTitle: string;
  lastOpened: string;
  times: number;
}

/** "AI 요약" of one original, cached per text version */
export interface AiSummary {
  bullets: string[];
  terms: string[];
  model: string;
  createdAt: string;
  /** characters of the original that were summarized */
  chars: number;
  /** the original is longer than what was summarized */
  truncated: boolean;
}

export interface Health {
  karakeep: boolean;
  ai: boolean; // AI is configured on the server
}

export interface QueryPlan {
  terms: string[]; // what was actually searched
  kind: Kind | null;
  nas: boolean;
  from: string | null; // YYYY-MM-DD
  to: string | null;
  when: string | null; // "지난주", "11월" … as understood
}
export interface Evidence {
  n: number; // citation number
  item: Item;
  page: number | null;
  line: number | null;
  quote: string;
}
export interface Answer {
  text: string; // contains [n] citations, all pointing at evidence
  cites: number[];
}
export interface AskResult {
  plan: QueryPlan;
  evidence: Evidence[];
  /** every file matched (at most 50), best first; `evidence` is the first 8 of them, numbered for an answer */
  items: Item[];
  /** more files matched than `items` holds */
  more: boolean;
  answer: Answer | null;
  ai: "off" | "ready" | "on" | "error";
  aiError?: string;
  /** search words Gemini suggested because the question's own words found too little */
  rewrites?: string[];
}

export interface LocateDoc {
  item: Item;
  revision: string;
  total: number; // all places in this document (hits are capped at 50)
  hits: import("./locate.ts").Hit[];
}
export interface LocateResponse {
  query: string;
  docs: LocateDoc[];
  places: number;
  checkedIds: string[]; // documents read in full in this batch
  failed: { id: string; title: string }[]; // candidates whose text could not be read
  next: string | null; // more candidates remain: send back as ?cursor=
}
export interface SavedMark {
  id: number;
  quote: string; // the words as saved (or as last confirmed)
  prefix: string;
  suffix: string;
  createdAt: string;
  // where it is now: untouched, same words elsewhere, words edited, several possible places, or gone
  status: "same" | "moved" | "changed" | "ambiguous" | "gone";
  start: number | null;
  end: number | null;
  now: string | null; // the current words at start..end ("changed": the new version)
  line: number | null;
  page: number | null;
  candidates: import("./locate.ts").Hit[]; // "ambiguous": places to choose from
  prevQuote: string | null; // what it said before the last confirmed change
  prevAt: string | null;
  revision: string; // document revision these positions belong to
}
/** A saved passage whose document changed under it (for the home screen). */
export interface MarkChange {
  itemId: string;
  itemTitle: string;
  mark: SavedMark;
}

export interface DayItem {
  item: Item;
  reason: "linked" | "related" | "saved";
  why: string; // shown to the user: "‘팀발표 리허설’ 관련"
  todoId: number | null;
}

export interface MapNode {
  id: string; // same document id as the list ("nas:…" or Karakeep id), or "note:…" for a memo
  title: string;
  kind: Kind | "note";
  group: string; // shelf: where it lives in the base map; the memo project using it in /api/map
  where: Where;
  date: string;
  /** tag names (for filtering linked items with the same tag filter as direct search results) */
  tags?: string[];
  /** short summary or first paragraph so linked items can be judged before opening */
  preview?: string;
}
export interface MapLink {
  a: string;
  b: string;
  type: "same" | "similar" | "evidence"; // same bytes stored twice · text similarity · a memo links to it as evidence
  score: number;
}
export interface MapData {
  basis: "location" | "project"; // shelves by where it lives (the cached base map), or by the project of the memos using it (what /api/map sends)
  groups: { id: string; count: number }[];
  nodes: MapNode[];
  links: MapLink[];
}

export interface NasRootStatus {
  name: string;
  online: boolean;
  lastScan: string | null;
  error: string | null;
  files: number;
  indexed: number;
  pending: number;
  unsupported: number;
  /** read and searchable in ReFind; only the copy in Karakeep is missing (sent again on the next scan) */
  waiting: number;
  failed: number;
  missing: number;
}
export interface NasStatus {
  configured: boolean;
  roots: NasRootStatus[];
  working: { done: number; total: number; current: string | null } | null;
}
export interface FolderFile {
  id: string; // "nas:<doc id>"
  name: string;
  kind: "pdf" | "image" | "text" | "other";
  size: number;
  mtime: string;
  state: "pending" | "indexed" | "unsupported" | "failed" | "missing";
  textLen: number | null;
}
export interface FolderView {
  root: string;
  dir: string;
  online: boolean;
  dirs: { name: string; path: string; count?: number }[];
  files: FolderFile[];
  noteCopies?: string[];
}

/** "비슷한 글 근거 보기": the paragraphs behind a map link. */
export interface SimilarEvidence {
  a: { item: Item; revision: string; used: number; total: number };
  b: { item: Item; revision: string; used: number; total: number };
  link: MapLink | null; // the map's own score for this pair (null if the map does not link them)
  rangeChars: number; // the map scores the first N characters of each document
  shared: number;
  pairs: { a: import("./locate.ts").Hit; b: import("./locate.ts").Hit; aIndex: number; bIndex: number; score: number; share: number }[];
}
export interface Related {
  node: MapNode;
  type: MapLink["type"];
  score: number;
}
