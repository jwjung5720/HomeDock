// Notes written in ReFind, kept in their own SQLite file (data/notes.db, 600) next to the project list and the MCP log.
// - Only rows of this table are ever written; project Markdown, NAS files and Karakeep items are not touched.
// - Every save names the version it was based on, so an older save can't overwrite a newer one.
// - For MCP a note is a document with an id ("n…"), a revision (sha256 of the body) and body lines.
//   Notes whose text looks like a key or token are left out of MCP, like project files.
// - When Claude reads a note revision, the body of that revision is kept here (not in the read log),
//   so the web can later show exactly the lines Claude received even after the note was edited.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isNoteId, NOTE_BODY_MAX_BYTES, NOTE_TITLE_MAX, NOTE_FOLDER_NAME_MAX, sameContent, type NoteFolder, type Note, type NoteContent, type NoteSummary, type NoteVersionInfo, type VersionReason, type SnapshotLines } from "../shared/notes.ts";
import { checkRange, PROJECT_NAME_RE, REVISION_RE, sliceLines, splitLines, type LinesResponse } from "../shared/projects.ts";
import { ProjectError, secretLike } from "./projects.ts";
import { citingParagraphs, type CitingParagraph } from "../shared/citing.ts";

/** revisions of one note kept for "what Claude read" (oldest dropped first) */
const KEEP_READS = 50;
/** earlier versions of one note kept to go back to (oldest dropped first) */
export const KEEP_VERSIONS = 30;
/** a save after this long since the last kept version keeps the note as it was before it */
export const VERSION_GAP_MS = 10 * 60_000;


export const noteRevision = (body: string) => createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);

interface Row {
  id: string;
  title: string;
  body: string;
  project: string | null;
  folder_id: string | null;
  created_at: string;
  updated_at: string;
  version: number;
  revision: string;
}
const toNote = (r: Row): Note => ({
  id: r.id,
  title: r.title,
  body: r.body,
  project: r.project ?? null,
  ...(r.folder_id ? {folderId:r.folder_id} : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  version: Number(r.version),
  revision: r.revision,
  mcp: !secretLike(r.title + "\n" + r.body),
});
const fold = (s: string) => s.normalize("NFC").toLowerCase();
function snippet(raw: string, at: number): string {
  // a line's Markdown marks ("## ", "- [ ] ", "> ") are not what the writer wrote: the list shows the words
  const mark = raw.match(/^\s*(?:#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/)?.[0] ?? "";
  const line = raw.slice(mark.length) || raw;
  at = Math.max(0, at - mark.length);
  if (line.length <= 160) return line;
  const s = Math.max(0, Math.min(at - 40, line.length - 160));
  return (s > 0 ? "…" : "") + line.slice(s, s + 160) + (s + 160 < line.length ? "…" : "");
}

/** Check what a client sends as note content. Throws a 400 with a Korean message. */
export function checkContent(x: any, partial = false): Partial<NoteContent> {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw new ProjectError(400, "요청 형식이 잘못됐어요");
  const out: Partial<NoteContent> = {};
  if (x.title !== undefined || !partial) {
    const t = x.title ?? "";
    if (typeof t !== "string" || t.length > NOTE_TITLE_MAX || /[\x00-\x08\x0b-\x1f\x7f]/.test(t)) throw new ProjectError(400, `제목은 ${NOTE_TITLE_MAX}자까지, 한 줄로 써 주세요`);
    out.title = t.replace(/[\r\n\t]+/g, " ");
  }
  if (x.body !== undefined || !partial) {
    const b = x.body ?? "";
    if (typeof b !== "string" || b.includes("\0")) throw new ProjectError(400, "본문 형식이 잘못됐어요");
    if (Buffer.byteLength(b, "utf8") > NOTE_BODY_MAX_BYTES) throw new ProjectError(413, "본문이 1 MB를 넘어요. 나눠서 써 주세요");
    out.body = b;
  }
  if (x.project !== undefined || !partial) {
    const p = x.project ?? null;
    if (p !== null && (typeof p !== "string" || !PROJECT_NAME_RE.test(p))) throw new ProjectError(400, "프로젝트 이름이 잘못됐어요");
    out.project = p;
  }
  return out;
}

export class NoteStore {
  db: DatabaseSync;
  constructor(file: string) {
    if (file !== ":memory:") {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const fresh = !existsSync(file);
      this.db = new DatabaseSync(file);
      if (fresh) chmodSync(file, 0o600);
    } else this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, project TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL, revision TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS notes_updated ON notes(updated_at);
      CREATE TABLE IF NOT EXISTS note_folders (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE);

      CREATE TABLE IF NOT EXISTS note_reads (
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, revision TEXT NOT NULL,
        body TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (note_id, revision));
      CREATE TABLE IF NOT EXISTS note_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        at TEXT NOT NULL, reason TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS note_versions_note ON note_versions(note_id, id);
    `);
    // deleting a note marks it (the trash): it, and what Claude read of it, can come back for 30 days
    const cols = this.db.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "deleted_at")) this.db.exec("ALTER TABLE notes ADD COLUMN deleted_at TEXT");
    if (!cols.some((c) => c.name === "folder_id")) this.db.exec("ALTER TABLE notes ADD COLUMN folder_id TEXT REFERENCES note_folders(id) ON DELETE SET NULL");
    this.db.exec("CREATE INDEX IF NOT EXISTS notes_folder ON notes(folder_id)");
  }
  /** The MCP server opens the notes only if the web app has made the file (it never creates it). */
  static openIfExists(file: string): NoteStore | null {
    return existsSync(file) ? new NoteStore(file) : null;
  }
  close() {
    this.db.close();
  }

  // ---- web: write and list

  create(c: Partial<NoteContent> = {}, now = new Date(), folder?: unknown): Note {
    const v = { title: "", body: "", project: null, ...checkContent(c, true) } as NoteContent;
    const id = "n" + randomBytes(10).toString("hex");
    const at = now.toISOString();
    const folderId = this.folderId(folder);
    this.db
      .prepare("INSERT INTO notes (id, title, body, project, created_at, updated_at, version, revision, folder_id) VALUES (?,?,?,?,?,?,1,?,?)")
      .run(id, v.title, v.body, v.project, at, at, noteRevision(v.body), folderId);
    return this.get(id)!;
  }

  folders(): NoteFolder[] {
    return this.db.prepare("SELECT id, name FROM note_folders ORDER BY rowid").all() as NoteFolder[];
  }

  private folderId(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== "string" || !/^f[0-9a-f]{20}$/.test(value) ||
        !this.db.prepare("SELECT id FROM note_folders WHERE id = ?").get(value)) {
      throw new ProjectError(404, "폴더를 찾을 수 없어요");
    }
    return value;
  }

  private folderName(input: unknown, except?: string): string {
    const name = typeof input === "string" ? input.normalize("NFC").trim() : "";
    if (!name || name.length > NOTE_FOLDER_NAME_MAX || /[\x00-\x1f\x7f]/.test(name)) {
      throw new ProjectError(400, `폴더 이름을 ${NOTE_FOLDER_NAME_MAX}자 이내의 한 줄로 입력해 주세요`);
    }
    if (this.db.prepare("SELECT id FROM note_folders WHERE name_key = ? AND id != ?").get(fold(name), except ?? "")) {
      throw new ProjectError(409, "같은 이름의 폴더가 있어요");
    }
    return name;
  }

  createFolder(input: unknown): NoteFolder {
    const name = this.folderName(input);
    const id = "f" + randomBytes(10).toString("hex");
    this.db.prepare("INSERT INTO note_folders (id,name,name_key) VALUES (?,?,?)").run(id, name, fold(name));
    return {id,name};
  }

  renameFolder(id: string, input: unknown): NoteFolder {
    this.folderId(id);
    const name = this.folderName(input,id);
    this.db.prepare("UPDATE note_folders SET name=?,name_key=? WHERE id=?").run(name,fold(name),id);
    return {id,name};
  }

  deleteFolder(id: string) {
    this.folderId(id);
    this.db.prepare("DELETE FROM note_folders WHERE id=?").run(id);
  }

  moveToFolder(note: string, folder: unknown) {
    const id = this.folderId(folder);
    const result = this.db.prepare("UPDATE notes SET folder_id=? WHERE id=? AND deleted_at IS NULL").run(id,note);
    if (!result.changes) throw new ProjectError(404, "메모를 찾을 수 없어요");
  }

  get(id: unknown): Note | null {
    if (!isNoteId(id)) return null;
    const r = this.db.prepare("SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL").get(id) as Row | undefined;
    return r ? toNote(r) : null;
  }

  /**
   * Save the whole content of a note, based on `baseVersion`.
   * - same content as now → ok without a new version (a retried save whose answer got lost)
   * - baseVersion is not the current version → conflict, nothing written
   */
  update(id: unknown, c: NoteContent, baseVersion: unknown, now = new Date()): { ok: true; note: Note } | { ok: false; current: Note | null } {
    const cur = this.get(id);
    if (!cur) return { ok: false, current: null };
    const v = checkContent(c) as NoteContent;
    if (sameContent(cur, v)) return { ok: true, note: cur };
    if (!Number.isSafeInteger(baseVersion) || baseVersion !== cur.version) return { ok: false, current: cur };
    this.checkpoint(cur, v, now);
    const r = this.db
      .prepare("UPDATE notes SET title = ?, body = ?, project = ?, updated_at = ?, version = version + 1, revision = ? WHERE id = ? AND version = ? AND deleted_at IS NULL")
      .run(v.title, v.body, v.project, now.toISOString(), noteRevision(v.body), cur.id, cur.version);
    if (Number(r.changes) !== 1) return { ok: false, current: this.get(id) };
    return { ok: true, note: this.get(id)! };
  }
  // ---- earlier versions (the note's own text, in this file only; the MCP read log never holds text)

  /**
   * Before a save replaces `cur`, keep `cur` as a version when
   * - the last kept version (or the note's creation) is older than VERSION_GAP_MS, or the note sat untouched that long:
   *   about one version per sitting, not per keystroke
   * - the save cuts a lot at once (selected all and typed, a bad paste): those are the ones people want back
   * - `force` (a restore keeps what it replaces, so the restore itself can be undone)
   */
  private checkpoint(cur: Note, next: NoteContent, now: Date, force?: VersionReason) {
    if (!cur.title && !cur.body) return;
    const last = this.db.prepare("SELECT id, at, title, body FROM note_versions WHERE note_id = ? ORDER BY id DESC LIMIT 1").get(cur.id) as { id: number; at: string; title: string; body: string } | undefined;
    if (last && last.title === cur.title && last.body === cur.body) return force ? last.id : undefined;
    const cut = cur.body.length - next.body.length;
    // a new note gets its first version 10 minutes in, not at its first letters
    const since = Date.parse(last ? last.at : cur.createdAt);
    const sitting = now.getTime() - since >= VERSION_GAP_MS || now.getTime() - Date.parse(cur.updatedAt) >= VERSION_GAP_MS;
    const reason: VersionReason | null = force ?? (sitting ? "time" : cut >= 200 && cut >= cur.body.length * 0.3 ? "cut" : null);
    if (!reason) return;
    const r = this.db.prepare("INSERT INTO note_versions (note_id, at, reason, title, body) VALUES (?,?,?,?,?)").run(cur.id, now.toISOString(), reason, cur.title, cur.body);
    this.db.prepare("DELETE FROM note_versions WHERE note_id = ? AND id NOT IN (SELECT id FROM note_versions WHERE note_id = ? ORDER BY id DESC LIMIT ?)").run(cur.id, cur.id, KEEP_VERSIONS);
    return Number(r.lastInsertRowid);
  }

  /** memos that cite source `itemId`, with the writer's paragraph for each citation (most recently edited first) */
  citing(itemId: string): { id: string; title: string; updatedAt: string; cites: CitingParagraph[] }[] {
    const key = new URLSearchParams({ open: itemId }).toString(); // as it is written in an evidence link
    const rows = this.db.prepare("SELECT id, title, body, updated_at FROM notes WHERE deleted_at IS NULL AND instr(body, ?) > 0 ORDER BY updated_at DESC").all(key) as { id: string; title: string; body: string; updated_at: string }[];
    return rows
      .map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at, cites: citingParagraphs(r.body, itemId) }))
      .filter((r) => r.cites.length);
  }

  /** keep the note as it is now (before text from elsewhere replaces it); false if there is no such note */
  keepNow(id: unknown, now = new Date()): boolean {
    const n = this.get(id);
    if (!n) return false;
    this.checkpoint(n, n, now, "replace");
    return true;
  }

  /** kept versions of a note, newest first (without their text) */
  versions(id: unknown): NoteVersionInfo[] | null {
    const n = this.get(id);
    if (!n) return null;
    const rows = this.db.prepare("SELECT id, at, reason, title, body FROM note_versions WHERE note_id = ? ORDER BY id DESC").all(n.id) as { id: number; at: string; reason: VersionReason; title: string; body: string }[];
    return rows.map((r) => ({ id: Number(r.id), at: r.at, reason: r.reason, title: r.title, lines: splitLines(r.body).length, chars: r.body.length }));
  }

  version(id: unknown, vid: unknown): { id: number; at: string; title: string; body: string } | null {
    const n = this.get(id);
    if (!n || !Number.isSafeInteger(vid)) return null;
    const r = this.db.prepare("SELECT id, at, title, body FROM note_versions WHERE note_id = ? AND id = ?").get(n.id, vid as number) as { id: number; at: string; title: string; body: string } | undefined;
    return r ? { ...r, id: Number(r.id) } : null;
  }

  /**
   * Put a kept version's title and body back (the project stays), based on `baseVersion` like any save.
   * What it replaces is kept first, and its id is returned so the restore can be undone.
   */
  restoreVersion(id: unknown, vid: unknown, baseVersion: unknown, now = new Date()): { ok: true; note: Note; undo: number | null } | { ok: false; current: Note | null; missing?: boolean } {
    const cur = this.get(id);
    if (!cur) return { ok: false, current: null };
    const v = this.version(id, vid);
    if (!v) return { ok: false, current: cur, missing: true };
    if (!Number.isSafeInteger(baseVersion) || baseVersion !== cur.version) return { ok: false, current: cur };
    const next = { title: v.title, body: v.body, project: cur.project };
    if (sameContent(cur, next)) return { ok: true, note: cur, undo: null };
    this.db.exec("BEGIN");
    try {
      const undo = this.checkpoint(cur, next, now, "restore") ?? null;
      const r = this.db
        .prepare("UPDATE notes SET title = ?, body = ?, updated_at = ?, version = version + 1, revision = ? WHERE id = ? AND version = ? AND deleted_at IS NULL")
        .run(next.title, next.body, now.toISOString(), noteRevision(next.body), cur.id, cur.version);
      if (Number(r.changes) !== 1) {
        this.db.exec("ROLLBACK");
        return { ok: false, current: this.get(id) };
      }
      this.db.exec("COMMIT");
      return { ok: true, note: this.get(id)!, undo };
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** to the trash (kept 30 days, see purgeTrash) */
  remove(id: unknown, now = new Date()): boolean {
    if (!isNoteId(id)) return false;
    return Number(this.db.prepare("UPDATE notes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").run(now.toISOString(), id).changes) === 1;
  }

  restore(id: unknown): boolean {
    if (!isNoteId(id)) return false;
    return Number(this.db.prepare("UPDATE notes SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL").run(id).changes) === 1;
  }

  /** gone for good, only from the trash (with what Claude read of it) */
  purge(id: unknown): boolean {
    if (!isNoteId(id)) return false;
    return Number(this.db.prepare("DELETE FROM notes WHERE id = ? AND deleted_at IS NOT NULL").run(id).changes) === 1;
  }

  purgeTrash(now = new Date(), days = 30): number {
    const before = new Date(now.getTime() - days * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?").run(before).changes);
  }

  trash(): { id: string; title: string; deletedAt: string; snippet: string }[] {
    const rows = this.db.prepare("SELECT id, title, body, deleted_at FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC").all() as { id: string; title: string; body: string; deleted_at: string }[];
    return rows.map((r) => ({ id: r.id, title: r.title, deletedAt: r.deleted_at, snippet: (r.body.split("\n").find((l) => l.trim()) ?? "").slice(0, 80) }));
  }

  private rows(project?: string | null): Row[] {
    return (
      project
        ? this.db.prepare("SELECT * FROM notes WHERE project = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id").all(project)
        : this.db.prepare("SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC, id").all()
    ) as unknown as Row[];
  }

  /** Recent notes, or notes whose title or body hold every word of `q` (title hits first). */
  list(opts: { q?: string; project?: string | null; limit?: number } = {}): NoteSummary[] {
    const terms = [...new Set(fold(opts.q || "").split(/\s+/).filter(Boolean))].slice(0, 8);
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    const out: (NoteSummary & { score: number })[] = [];
    for (const r of this.rows(opts.project)) {
      const lines = splitLines(r.body);
      const title = fold(r.title);
      let score = 0;
      let snip: NoteSummary["snippet"] = null;
      if (terms.length) {
        const lower = lines.map(fold);
        let all = true;
        for (const t of terms) {
          const inTitle = title.includes(t);
          const at = lower.findIndex((l) => l.includes(t));
          if (!inTitle && at < 0) {
            all = false;
            break;
          }
          score += inTitle ? 10 : 1;
          if (at >= 0 && (!snip || at + 1 < snip.line)) snip = { line: at + 1, text: snippet(lines[at], lower[at].indexOf(t)) };
        }
        if (!all) continue;
      }
      if (!snip) {
        const i = lines.findIndex((l) => l.trim());
        if (i >= 0) snip = { line: i + 1, text: snippet(lines[i], 0) };
      }
      const n = toNote(r);
      out.push({ id: n.id, title: n.title, project: n.project, ...(n.folderId ? {folderId:n.folderId} : {}), createdAt: n.createdAt, updatedAt: n.updatedAt, version: n.version, revision: n.revision, lineCount: lines.length, snippet: snip, mcp: n.mcp, score });
    }
    if (terms.length) out.sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt));
    return out.slice(0, limit).map(({ score: _s, ...x }) => x);
  }

  /** Notes created or updated in [startIso, endIso), filtered in SQL without the 500-row list cap (C7). */
  between(startIso: string, endIso: string): NoteSummary[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM notes WHERE deleted_at IS NULL AND ((created_at >= ? AND created_at < ?) OR (updated_at >= ? AND updated_at < ?)) ORDER BY updated_at DESC, id",
      )
      .all(startIso, endIso, startIso, endIso) as unknown as Row[];
    return rows.map((r) => {
      const lines = splitLines(r.body);
      const i = lines.findIndex((l) => l.trim());
      const snip = i >= 0 ? { line: i + 1, text: snippet(lines[i], 0) } : null;
      const n = toNote(r);
      return { id: n.id, title: n.title, project: n.project, ...(n.folderId ? {folderId:n.folderId} : {}), createdAt: n.createdAt, updatedAt: n.updatedAt, version: n.version, revision: n.revision, lineCount: lines.length, snippet: snip, mcp: n.mcp };
    });
  }

  // ---- MCP: search and read (notes that pass the secret filter only)

  private readable(id: unknown): Note {
    if (!isNoteId(id)) throw new ProjectError(400, "invalid docId");
    const n = this.get(id);
    if (!n) throw new ProjectError(404, "unknown docId: the note does not exist (any more). Search again.");
    if (!n.mcp) throw new ProjectError(409, "the document can't be served (secretLike)");
    return n;
  }

  /** Same scoring as project Markdown search (title counts like a path), with the score for merging. */
  search(query: string, opts: { project?: string } = {}) {
    const terms = [...new Set(fold(query).split(/\s+/).filter(Boolean))].slice(0, 8);
    if (!terms.length) return [];
    const hits = [];
    for (const r of this.rows(opts.project)) {
      const n = toNote(r);
      if (!n.mcp) continue;
      const lines = splitLines(n.body);
      const lower = lines.map(fold);
      const title = fold(n.title);
      let score = 0;
      const matched = new Set<string>();
      const matches: { line: number; text: string }[] = [];
      for (const t of terms)
        if (title.includes(t)) {
          score += 3;
          matched.add(t);
        }
      for (let i = 0; i < lower.length; i++) {
        const ts = terms.filter((t) => lower[i].includes(t));
        if (!ts.length) continue;
        ts.forEach((t) => matched.add(t));
        score += ts.length;
        if (matches.length < 5) matches.push({ line: i + 1, text: snippet(lines[i], lower[i].indexOf(ts[0])) });
      }
      if (!matched.size) continue;
      score += matched.size * 10;
      const first = matches[0]?.line ?? 1;
      const from = Math.max(1, first - 5);
      hits.push({
        kind: "note" as const,
        docId: n.id,
        project: n.project,
        title: n.title.trim() || "(untitled note)",
        revision: n.revision,
        lineCount: lines.length,
        updatedAt: n.updatedAt,
        matchedTerms: terms.filter((t) => matched.has(t)),
        matches,
        suggestedRange: { from, to: Math.max(1, Math.min(lines.length, from + 39)) },
        score,
      });
    }
    return hits;
  }

  /** Lines of the note body now. With `revision`, an edited note answers `stale` instead of lines. */
  lines(
    docId: unknown,
    from: unknown,
    to: unknown,
    revision?: unknown,
  ):
    | ({ status: "ok"; kind: "note"; title: string } & Omit<LinesResponse, "project" | "path"> & { project: string | null })
    | { status: "stale"; kind: "note"; docId: string; project: string | null; title: string; requestedRevision: string; currentRevision: string } {
    if (revision !== undefined && (typeof revision !== "string" || !REVISION_RE.test(revision))) throw new ProjectError(400, "invalid revision");
    const n = this.readable(docId);
    const title = n.title.trim() || "(untitled note)";
    if (revision !== undefined && revision !== n.revision)
      return { status: "stale", kind: "note", docId: n.id, project: n.project, title, requestedRevision: revision as string, currentRevision: n.revision };
    const lines = splitLines(n.body);
    const r = checkRange(from, to, lines.length);
    if (typeof r === "string") throw new ProjectError(400, r === "the document is empty" ? "the note is empty" : r);
    const s = sliceLines(lines, r);
    return {
      status: "ok",
      kind: "note",
      docId: n.id,
      project: n.project,
      title,
      revision: n.revision,
      lineCount: lines.length,
      from: r.from,
      to: s.to,
      clamped: r.clamped,
      nextFrom: s.nextFrom ?? (r.clamped && r.to < lines.length && s.to === r.to ? r.to + 1 : null),
      lines: s.lines,
    };
  }

  /** Keep the body of a revision Claude has just read (only if it is still the note's body). */
  keepRead(id: string, revision: string, now = new Date()) {
    const n = this.get(id);
    if (!n || n.revision !== revision) return;
    this.db.prepare("INSERT OR IGNORE INTO note_reads (note_id, revision, body, at) VALUES (?,?,?,?)").run(id, revision, n.body, now.toISOString());
    this.db
      .prepare("DELETE FROM note_reads WHERE note_id = ? AND revision NOT IN (SELECT revision FROM note_reads WHERE note_id = ? ORDER BY at DESC LIMIT ?)")
      .run(id, id, KEEP_READS);
  }

  hasRead(id: string, revision: string): boolean {
    // a note in the trash keeps its read bodies for a restore, but nothing can read them meanwhile
    return !!this.db.prepare("SELECT 1 FROM note_reads r JOIN notes n ON n.id = r.note_id AND n.deleted_at IS NULL WHERE r.note_id = ? AND r.revision = ?").get(id, revision);
  }

  /** Lines of the body Claude read at `revision`, exactly as it was then. */
  readLines(id: unknown, revision: unknown, from: unknown, to: unknown): SnapshotLines {
    if (!isNoteId(id)) throw new ProjectError(400, "메모 id가 잘못됐어요");
    if (typeof revision !== "string" || !REVISION_RE.test(revision)) throw new ProjectError(400, "리비전이 잘못됐어요");
    const r0 = this.db.prepare("SELECT r.body, r.at FROM note_reads r JOIN notes n ON n.id = r.note_id AND n.deleted_at IS NULL WHERE r.note_id = ? AND r.revision = ?").get(id, revision) as { body: string; at: string } | undefined;
    if (!r0) throw new ProjectError(404, "그 리비전의 보관본이 없어요");
    const lines = splitLines(r0.body);
    const r = checkRange(from, to, lines.length);
    if (typeof r === "string") throw new ProjectError(400, r);
    const s = sliceLines(lines, r);
    return { docId: id, revision, at: r0.at, lineCount: lines.length, from: r.from, to: s.to, clamped: r.clamped, nextFrom: s.nextFrom, lines: s.lines };
  }

  /** Current revision and title of each note id (missing when deleted or not served to MCP). */
  revisions(ids: string[]): Map<string, { title: string; revision: string; project: string | null }> {
    const out = new Map<string, { title: string; revision: string; project: string | null }>();
    for (const id of ids) {
      const n = this.get(id);
      if (n && n.mcp) out.set(id, { title: n.title.trim() || "제목 없음", revision: n.revision, project: n.project });
    }
    return out;
  }
}
