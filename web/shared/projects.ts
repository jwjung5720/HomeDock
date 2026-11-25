// Project Markdown: ids, line ranges, document summaries and how a logged read is shown.
// Shared by the web server, the stdio MCP server and the browser.

/** Opaque document id: "d" + 20 hex chars of sha256(project \0 relative path). Never a path. */
export const DOC_ID_RE = /^d[0-9a-f]{20}$/;
/** Revision: first 16 hex chars of sha256(file bytes). */
export const REVISION_RE = /^[0-9a-f]{16}$/;
/** Project names are chosen at registration and appear in URLs and tool arguments. */
export const PROJECT_NAME_RE = /^[A-Za-z0-9가-힣][A-Za-z0-9가-힣_-]{0,39}$/;

/** Most lines one read returns, and a character budget for the whole answer. */
export const MAX_SPAN = 200;
export const MAX_CHARS = 40_000;
/** Longer lines are cut in the answer (and flagged); the file itself is never touched. */
export const MAX_LINE_CHARS = 2_000;

export interface Line {
  n: number;
  text: string;
  /** true when `text` is only the start of a longer line */
  cut?: true;
}
export interface LineRange {
  from: number;
  to: number;
  /** the requested end was beyond the document or the span limit, and was lowered */
  clamped: boolean;
}

/**
 * Split text into lines without changing any of them. Line terminators (\r\n, \n, \r) are not part of a line.
 * A final terminator does not start an extra empty line, so "a\nb\n" has 2 lines and "" has 0.
 */
export function splitLines(text: string): string[] {
  if (!text) return [];
  const out = text.split(/\r\n|\r|\n/);
  if (out.length > 1 && out[out.length - 1] === "" && /[\r\n]$/.test(text)) out.pop();
  return out;
}

/** Validate a requested 1-based inclusive range against a document. Returns an error message or the range to serve. */
export function checkRange(from: unknown, to: unknown, lineCount: number): LineRange | string {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return "from and to must be whole numbers";
  const f = from as number;
  const t = to as number;
  if (f < 1) return "from starts at 1";
  if (t < f) return "to must be at least from";
  if (lineCount === 0) return "the document is empty";
  if (f > lineCount) return `the document has ${lineCount} lines`;
  const end = Math.min(t, lineCount, f + MAX_SPAN - 1);
  return { from: f, to: end, clamped: end !== t };
}

/** Lines from..to (already checked), within the character budget. `nextFrom` continues a cut-short read. */
export function sliceLines(lines: string[], r: { from: number; to: number }): { lines: Line[]; to: number; nextFrom: number | null } {
  const out: Line[] = [];
  let chars = 0;
  for (let n = r.from; n <= r.to; n++) {
    const raw = lines[n - 1];
    const text = raw.length > MAX_LINE_CHARS ? raw.slice(0, MAX_LINE_CHARS) : raw;
    if (out.length && chars + text.length > MAX_CHARS) return { lines: out, to: n - 1, nextFrom: n };
    chars += text.length;
    out.push(text === raw ? { n, text } : { n, text, cut: true });
  }
  return { lines: out, to: r.to, nextFrom: null };
}

// ---- summaries for the project cards

export interface Heading {
  line: number;
  level: number;
  text: string;
}
export interface Todo {
  line: number;
  text: string;
}
export interface DocSummary {
  title: string;
  /** first plain paragraph, inline Markdown removed */
  description: { line: number; text: string } | null;
  toc: Heading[];
  todos: Todo[];
  /** checked task items ("- [x]") */
  done: number;
}

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*\S)\s*$/;
const TODO_RE = /\b(TODO|FIXME)\b[:：]?\s*(.*)$/;

/** Remove the inline Markdown that gets in the way of reading a line as text. */
export function plain(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,!?]|$)/g, "$1$2")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function summarize(text: string, fallbackTitle: string): DocSummary {
  const lines = splitLines(text);
  let i = 0;
  // YAML front matter
  if (lines[0]?.replace(/^﻿/, "") === "---") {
    const end = lines.findIndex((l, k) => k > 0 && k < 60 && (l === "---" || l === "..."));
    if (end > 0) i = end + 1;
  }
  const toc: Heading[] = [];
  const todos: Todo[] = [];
  let done = 0;
  let title: string | null = null;
  let description: DocSummary["description"] = null;
  let para: { line: number; parts: string[] } | null = null;
  let fence: string | null = null;
  let inComment = false;
  const endPara = () => {
    if (para && !description) {
      const t = plain(para.parts.join(" "));
      if (t) description = { line: para.line, text: t.length > 240 ? t.slice(0, 239) + "…" : t };
    }
    para = null;
  };
  for (; i < lines.length; i++) {
    const raw = lines[i].replace(/^﻿/, "");
    const n = i + 1;
    const f = raw.match(FENCE_RE);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      endPara();
      fence = f[1];
      continue;
    }
    if (inComment) {
      if (raw.includes("-->")) inComment = false;
      continue;
    }
    if (/^\s*<!--/.test(raw)) {
      endPara();
      if (!raw.includes("-->")) inComment = true;
      continue;
    }
    const h = raw.match(HEADING_RE);
    if (h) {
      endPara();
      const t = plain(h[2]);
      if (!t) continue;
      if (title === null && h[1].length === 1) title = t;
      if (h[1].length <= 3 && toc.length < 40) toc.push({ line: n, level: h[1].length, text: t });
      continue;
    }
    const task = raw.match(TASK_RE);
    if (task) {
      endPara();
      if (task[1] === " ") {
        if (todos.length < 30) todos.push({ line: n, text: plain(task[2]) });
      } else done++;
      continue;
    }
    const todo = raw.match(TODO_RE);
    if (todo && todos.length < 30) todos.push({ line: n, text: plain(todo[2]) || todo[1] });
    if (!raw.trim()) {
      endPara();
      continue;
    }
    // a paragraph for the description: ordinary text, not lists, tables, quotes-of-code, html or images
    if (!description && !/^\s*([-*+>|<!]|\d+[.)]\s|={3,}|-{3,})/.test(raw)) {
      if (!para) para = { line: n, parts: [] };
      para.parts.push(raw.trim());
    } else endPara();
  }
  endPara();
  return { title: title ?? fallbackTitle, description, toc, todos, done };
}

// ---- what the web and MCP exchange

export interface DocCard extends DocSummary {
  docId: string;
  project: string;
  path: string;
  revision: string;
  lineCount: number;
  bytes: number;
  modifiedAt: string;
}
export type ExcludeReason = "hidden" | "symlink" | "sensitiveName" | "secretLike" | "badName" | "tooLarge" | "notUtf8" | "unreadable" | "limit";
export interface ProjectInfo {
  name: string;
  available: boolean;
  /** why the folder can't be used right now (moved, became a symlink, …) */
  problem: string | null;
}
export interface ProjectsResponse {
  /** the private config has at least one project */
  configured: boolean;
  projects: ProjectInfo[];
  /** config file could not be read */
  error: string | null;
}
export interface ProjectDocs {
  project: string;
  docs: DocCard[];
  excluded: Partial<Record<ExcludeReason, number>>;
}
export interface LinesResponse {
  docId: string;
  project: string;
  path: string;
  revision: string;
  lineCount: number;
  from: number;
  to: number;
  clamped: boolean;
  nextFrom: number | null;
  lines: Line[];
}
/** One MCP read_lines call. No document text, query or prompt is ever stored. */
export interface LogEntry {
  id: number;
  at: string;
  project: string;
  docId: string;
  /** the revision Claude read (ok) or asked for (stale) */
  revision: string;
  /** for stale reads: the revision the file had at that moment */
  staleAgainst: string | null;
  from: number;
  to: number;
  status: "ok" | "stale";
}
export interface LogView extends LogEntry {
  /** set for notes written in ReFind ("n…" ids); absent for project files */
  kind?: "note";
  /** current file (for a note "메모 · title"), or null when the document is no longer in the project / the note was deleted */
  path: string | null;
  currentRevision: string | null;
}

/** How the web must present a logged read next to today's file. */
export type LogState = "same" | "changed" | "stale" | "gone";
export function logState(e: Pick<LogView, "status" | "revision" | "currentRevision">): LogState {
  if (e.status === "stale") return "stale";
  if (!e.currentRevision) return "gone";
  return e.currentRevision === e.revision ? "same" : "changed";
}
/** Only "same" lets the viewer call the current lines "what Claude read". */
export const LOG_STATE_TEXT: Record<LogState, { badge: string; banner: string; linesAreRead: boolean }> = {
  same: { badge: "읽은 그대로", banner: "Claude가 읽은 줄이에요. 조회 때와 지금 파일의 리비전이 같아요.", linesAreRead: true },
  changed: {
    badge: "이후 바뀜",
    banner: "조회한 뒤 문서가 바뀌었어요. 아래는 지금 파일의 같은 줄 번호이고, Claude가 읽은 당시 줄과 다를 수 있어요.",
    linesAreRead: false,
  },
  stale: {
    badge: "줄 안 받음",
    banner: "이 조회 때 문서가 이미 바뀌어 있어서 Claude는 줄을 받지 못하고 다시 검색하라는 응답을 받았어요. 아래는 지금 파일의 줄이에요.",
    linesAreRead: false,
  },
  gone: { badge: "문서 없음", banner: "이 문서는 지금 프로젝트에 없어요.", linesAreRead: false },
};
