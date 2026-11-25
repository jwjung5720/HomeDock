// Log of MCP read_lines calls: when, which document (project Markdown or note), which revision, which lines, ok or stale.
// The schema has no column for document text, search queries or prompts, and add() refuses anything
// that is not an id, a revision or a line number.
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NOTE_ID_RE } from "../shared/notes.ts";
import { DOC_ID_RE, PROJECT_NAME_RE, REVISION_RE, type LogEntry } from "../shared/projects.ts";

const KEEP = 5000;

export class AccessLog {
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
      CREATE TABLE IF NOT EXISTS reads (
        id INTEGER PRIMARY KEY, at TEXT NOT NULL, project TEXT NOT NULL, doc_id TEXT NOT NULL,
        revision TEXT NOT NULL, stale_against TEXT, line_from INTEGER NOT NULL, line_to INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('ok', 'stale')));
      CREATE INDEX IF NOT EXISTS reads_at ON reads(at);
    `);
  }

  add(e: Omit<LogEntry, "id" | "at">, at = new Date()): number {
    // a project document always has its project; a note may have none (empty string)
    const doc = (DOC_ID_RE.test(e.docId) && PROJECT_NAME_RE.test(e.project)) || (NOTE_ID_RE.test(e.docId) && (e.project === "" || PROJECT_NAME_RE.test(e.project)));
    const ok =
      doc &&
      REVISION_RE.test(e.revision) &&
      (e.staleAgainst === null || REVISION_RE.test(e.staleAgainst)) &&
      Number.isSafeInteger(e.from) &&
      Number.isSafeInteger(e.to) &&
      e.from >= 1 &&
      e.to >= e.from &&
      (e.status === "ok" || e.status === "stale");
    if (!ok) throw new Error("log entry must hold only ids, revisions and line numbers");
    const r = this.db
      .prepare("INSERT INTO reads (at, project, doc_id, revision, stale_against, line_from, line_to, status) VALUES (?,?,?,?,?,?,?,?)")
      .run(at.toISOString(), e.project, e.docId, e.revision, e.staleAgainst, e.from, e.to, e.status);
    const id = Number(r.lastInsertRowid);
    if (id % 100 === 0) this.db.prepare("DELETE FROM reads WHERE id <= ?").run(id - KEEP);
    return id;
  }

  list(opts: { limit?: number; project?: string; docId?: string } = {}): LogEntry[] {
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    const rows = (
      opts.docId
        ? this.db.prepare("SELECT * FROM reads WHERE doc_id = ? ORDER BY id DESC LIMIT ?").all(opts.docId, limit)
        : opts.project
          ? this.db.prepare("SELECT * FROM reads WHERE project = ? ORDER BY id DESC LIMIT ?").all(opts.project, limit)
          : this.db.prepare("SELECT * FROM reads ORDER BY id DESC LIMIT ?").all(limit)
    ) as any[];
    return rows.map((r) => ({
      id: Number(r.id),
      at: r.at,
      project: r.project,
      docId: r.doc_id,
      revision: r.revision,
      staleAgainst: r.stale_against ?? null,
      from: Number(r.line_from),
      to: Number(r.line_to),
      status: r.status,
    }));
  }

  close() {
    this.db.close();
  }
}
