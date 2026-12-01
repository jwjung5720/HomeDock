// Notes written in ReFind: ids, limits and what the web, the server and the MCP server exchange.
// A note is the app's own data (title + Markdown body). Project Markdown and NAS files stay read-only;
// only notes are written, and only through /api/notes.
import type { LogView } from "./projects.ts";

/** Note id: "n" + 20 hex chars (random). Same length as a project document id, different first letter. */
export const NOTE_ID_RE = /^n[0-9a-f]{20}$/;
/** Any document MCP can read: project Markdown ("d…") or a note ("n…"). */
export const ANY_DOC_ID_RE = /^[dn][0-9a-f]{20}$/;
export const isNoteId = (id: unknown): id is string => typeof id === "string" && NOTE_ID_RE.test(id);

export const NOTE_TITLE_MAX = 200;
/** Same ceiling as a project Markdown file. */
export const NOTE_BODY_MAX_BYTES = 1024 * 1024;

export interface NoteContent {
  title: string;
  body: string;
  project: string | null;
}
export type NoteFolder = { id: string; name: string };
export const NOTE_FOLDER_NAME_MAX = 48;

export interface Note extends NoteContent {
  folderId?: string;
  id: string;
  createdAt: string;
  updatedAt: string;
  /** +1 on every saved change; a save must name the version it was based on */
  version: number;
  /** sha256(body) first 16 hex chars, the revision MCP reads and logs */
  revision: string;
  /** false when the body looks like it holds a key or token: MCP then neither finds nor reads it */
  mcp: boolean;
}
export interface NoteSummary {
  folderId?: string;
  id: string;
  title: string;
  project: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  revision: string;
  lineCount: number;
  /** first matching body line for a search, else the first non-empty line */
  snippet: { line: number; text: string } | null;
  mcp: boolean;
}
export interface NoteList {
  notes: NoteSummary[];
}
/** PUT /api/notes/:id answers 409 with this when the note changed since `baseVersion`. */
export interface NoteConflict {
  error: string;
  current: Note | null;
}
/** One MCP read of a note, next to what the note holds now. */
export interface NoteRead extends LogView {
  /** ReFind kept the exact body Claude received (only for ok reads) */
  snapshot: boolean;
}
export interface SnapshotLines {
  docId: string;
  revision: string;
  at: string;
  lineCount: number;
  from: number;
  to: number;
  clamped: boolean;
  nextFrom: number | null;
  lines: { n: number; text: string; cut?: true }[];
}

export const noteTitle = (t: string) => t.trim() || "제목 없음";
export const sameContent = (a: NoteContent, b: NoteContent) => a.title === b.title && a.body === b.body && (a.project ?? null) === (b.project ?? null);

/** why an earlier version was kept: a new sitting, a big cut at once, or what a restore replaced */
export type VersionReason = "time" | "cut" | "restore" | "replace";
/** an earlier version of a note kept in notes.db (its own text; the MCP read log never holds text) */
export interface NoteVersionInfo { id: number; at: string; reason: VersionReason; title: string; lines: number; chars: number }

/**
 * A title for a memo that has none when it is made: the first line written, else the name of the source it quotes
 * ("…  메모"), so a quote does not leave a "제목 없음" in the list. Empty when there is nothing to go by.
 */
export function suggestTitle(body: string, quote = ""): string {
  const line = body.split("\n").map((l) => l.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]/g, "").trim()).find(Boolean);
  if (line) return line.length > 40 ? line.slice(0, 39).trimEnd() + "…" : line;
  const source = quote.match(/— \[([^\]]+?)(?: · \d+(?:쪽|줄))?\]\(/)?.[1]?.replace(/\.(md|txt|pdf|docx?|hwpx?|pptx?)$/i, "").trim();
  return source ? `${source} 메모`.slice(0, 200) : "";
}
