// ReFind's own data (to-dos, open history, suggestions). Karakeep keeps the files and text.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AiSummary, Suggestion, Todo, OpenedItem } from "../shared/types.ts";

export class Store {
  db: DatabaseSync;
  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS todos (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, date TEXT NOT NULL, time TEXT,
        done INTEGER NOT NULL DEFAULT 0, item_id TEXT, item_title TEXT,
        origin TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS todos_date ON todos(date);
      CREATE TABLE IF NOT EXISTS opens (
        id INTEGER PRIMARY KEY, item_id TEXT NOT NULL, item_title TEXT, opened_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS opens_at ON opens(opened_at);
      CREATE TABLE IF NOT EXISTS suggestions (
        id INTEGER PRIMARY KEY, item_id TEXT NOT NULL, item_title TEXT, title TEXT NOT NULL,
        date TEXT NOT NULL, time TEXT, snippet TEXT, status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL, UNIQUE(item_id, date, title));
      CREATE TABLE IF NOT EXISTS scanned (item_id TEXT PRIMARY KEY, scanned_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS note_dates (
        note_id TEXT NOT NULL, key TEXT NOT NULL, todo_id INTEGER NOT NULL, PRIMARY KEY (note_id, key));
      CREATE TABLE IF NOT EXISTS uploads (hash TEXT PRIMARY KEY, bookmark_id TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS uploads_bookmark ON uploads(bookmark_id);
      CREATE TABLE IF NOT EXISTS marks (
        id INTEGER PRIMARY KEY, item_id TEXT NOT NULL, revision TEXT NOT NULL, start INTEGER NOT NULL, end_ INTEGER NOT NULL,
        quote TEXT NOT NULL, prefix TEXT NOT NULL, suffix TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS marks_item ON marks(item_id);
      CREATE TABLE IF NOT EXISTS ai_summaries (
        item_id TEXT NOT NULL, text_hash TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY (item_id, text_hash));
    `);
    // saved passages remember what they said before the last change the user confirmed
    const cols = (this.db.prepare("PRAGMA table_info(marks)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("prev_quote")) this.db.exec("ALTER TABLE marks ADD COLUMN prev_quote TEXT; ALTER TABLE marks ADD COLUMN prev_at TEXT;");
  }

  // ---- AI 요약 (one per item and text version; an older version's summary is replaced)
  summary(itemId: string, hash: string): AiSummary | null {
    const r = this.db.prepare("SELECT body FROM ai_summaries WHERE item_id = ? AND text_hash = ?").get(itemId, hash) as { body: string } | undefined;
    if (!r) return null;
    try {
      return JSON.parse(r.body) as AiSummary;
    } catch {
      return null;
    }
  }
  saveSummary(itemId: string, hash: string, s: AiSummary) {
    this.db.prepare("DELETE FROM ai_summaries WHERE item_id = ?").run(itemId);
    this.db.prepare("INSERT INTO ai_summaries (item_id, text_hash, body, created_at) VALUES (?, ?, ?, ?)").run(itemId, hash, JSON.stringify(s), s.createdAt);
  }

  // ---- to-dos
  todos(from: string, to: string): Todo[] {
    return this.db
      .prepare("SELECT * FROM todos WHERE date BETWEEN ? AND ? ORDER BY date, done, time IS NULL, time, id")
      .all(from, to)
      .map(rowTodo);
  }
  upcoming(after: string, limit = 5): Todo[] {
    return this.db
      .prepare("SELECT * FROM todos WHERE date > ? AND done = 0 ORDER BY date, time IS NULL, time LIMIT ?")
      .all(after, limit)
      .map(rowTodo);
  }
  todo(id: number): Todo | null {
    const r = this.db.prepare("SELECT * FROM todos WHERE id = ?").get(id);
    return r ? rowTodo(r) : null;
  }
  addTodo(t: { title: string; date: string; time?: string | null; itemId?: string | null; itemTitle?: string | null; origin?: string }): Todo {
    const r = this.db
      .prepare("INSERT INTO todos (title, date, time, item_id, item_title, origin, created_at) VALUES (?,?,?,?,?,?,?)")
      .run(t.title, t.date, t.time ?? null, t.itemId ?? null, t.itemTitle ?? null, t.origin ?? "user", new Date().toISOString());
    return this.todo(Number(r.lastInsertRowid))!;
  }
  updateTodo(id: number, p: Partial<Pick<Todo, "title" | "date" | "time" | "done">>): Todo | null {
    const cur = this.todo(id);
    if (!cur) return null;
    const n = { ...cur, ...p };
    this.db.prepare("UPDATE todos SET title=?, date=?, time=?, done=? WHERE id=?").run(n.title, n.date, n.time, n.done ? 1 : 0, id);
    return this.todo(id);
  }
  deleteTodo(id: number) {
    this.db.prepare("DELETE FROM todos WHERE id = ?").run(id);
  }

  /**
   * Keep a memo's dated lines on the calendar. A new line adds a to-do once; a to-do the person deleted is not
   * added back while its line stays; when the line goes, the to-do it made goes too unless it was already done.
   * Returns the to-dos added this time.
   */
  syncNoteDates(noteId: string, noteTitle: string, found: { key: string; title: string; date: string; time: string | null }[]): Todo[] {
    const had = this.db.prepare("SELECT key, todo_id FROM note_dates WHERE note_id = ?").all(noteId) as { key: string; todo_id: number }[];
    const known = new Set(had.map((h) => h.key));
    const keep = new Set(found.map((f) => f.key));
    const added: Todo[] = [];
    for (const f of found) {
      if (known.has(f.key)) continue;
      const t = this.addTodo({ title: f.title, date: f.date, time: f.time, itemId: "note:" + noteId, itemTitle: noteTitle || "메모", origin: "note" });
      this.db.prepare("INSERT INTO note_dates (note_id, key, todo_id) VALUES (?,?,?)").run(noteId, f.key, t.id);
      added.push(t);
    }
    for (const h of had) {
      if (keep.has(h.key)) continue;
      const t = this.todo(h.todo_id);
      if (t && !t.done && t.origin === "note") this.deleteTodo(t.id);
      this.db.prepare("DELETE FROM note_dates WHERE note_id = ? AND key = ?").run(noteId, h.key);
    }
    // the memo was renamed: its to-dos show the new name
    if (noteTitle) this.db.prepare("UPDATE todos SET item_title = ? WHERE item_id = ? AND origin = 'note'").run(noteTitle, "note:" + noteId);
    return added;
  }

  // ---- uploads (same bytes → same document)
  uploadOf(hash: string): string | null {
    return (this.db.prepare("SELECT bookmark_id FROM uploads WHERE hash = ?").get(hash) as any)?.bookmark_id ?? null;
  }
  rememberUpload(hash: string, id: string) {
    this.db.prepare("INSERT OR REPLACE INTO uploads (hash, bookmark_id) VALUES (?,?)").run(hash, id);
  }
  uploadHashOf(id: string) {
    const row=this.db.prepare("SELECT hash FROM uploads WHERE bookmark_id=?").get(id) as {hash:string}|undefined;
    return row?.hash ?? null;
  }
  uploadHashes(): Map<string, string> {
    const m = new Map<string, string>();
    for (const r of this.db.prepare("SELECT hash, bookmark_id FROM uploads").all() as any[]) m.set(r.bookmark_id, r.hash);
    return m;
  }
  forgetUploadsOf(id: string) {
    this.db.prepare("DELETE FROM uploads WHERE bookmark_id = ?").run(id);
  }
  forgetUpload(hash: string) {
    this.db.prepare("DELETE FROM uploads WHERE hash = ?").run(hash);
  }

  // ---- saved places in documents ("문장으로 찾은 위치")
  addMark(m: { itemId: string; revision: string; start: number; end: number; quote: string; prefix: string; suffix: string }) {
    // one row per place: re-selecting the same place just refreshes it
    this.db.prepare("DELETE FROM marks WHERE item_id = ? AND quote = ? AND prefix = ? AND suffix = ?").run(m.itemId, m.quote, m.prefix, m.suffix);
    const r = this.db
      .prepare("INSERT INTO marks (item_id, revision, start, end_, quote, prefix, suffix, created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(m.itemId, m.revision, m.start, m.end, m.quote, m.prefix, m.suffix, new Date().toISOString());
    return Number(r.lastInsertRowid);
  }
  marks(itemId: string) {
    return (this.db.prepare("SELECT * FROM marks WHERE item_id = ? ORDER BY created_at DESC LIMIT 20").all(itemId) as any[]).map((r) => ({
      id: Number(r.id),
      revision: r.revision as string,
      start: Number(r.start),
      end: Number(r.end_),
      quote: r.quote as string,
      prefix: r.prefix as string,
      suffix: r.suffix as string,
      createdAt: r.created_at as string,
      prevQuote: (r.prev_quote as string | null) ?? null,
      prevAt: (r.prev_at as string | null) ?? null,
    }));
  }
  mark(id: number) {
    const r = this.db.prepare("SELECT item_id FROM marks WHERE id = ?").get(id) as { item_id: string } | undefined;
    return r ? { itemId: r.item_id, ...this.marks(r.item_id).find((m) => m.id === id)! } : null;
  }
  /** documents that have saved passages */
  markedItems(): string[] {
    return (this.db.prepare("SELECT DISTINCT item_id FROM marks").all() as { item_id: string }[]).map((r) => r.item_id);
  }
  /** the user saw the change: the passage now points at the new version, and keeps the old words as history */
  reanchorMark(id: number, m: { revision: string; start: number; end: number; quote: string; prefix: string; suffix: string }, prevQuote: string | null) {
    this.db
      .prepare("UPDATE marks SET revision=?, start=?, end_=?, quote=?, prefix=?, suffix=?, prev_quote=COALESCE(?, prev_quote), prev_at=CASE WHEN ? IS NULL THEN prev_at ELSE ? END WHERE id=?")
      .run(m.revision, m.start, m.end, m.quote, m.prefix, m.suffix, prevQuote, prevQuote, new Date().toISOString(), id);
  }
  deleteMark(id: number) {
    this.db.prepare("DELETE FROM marks WHERE id = ?").run(id);
  }

  // ---- open history (for "what did I look at before this?")
  recordOpen(itemId: string, itemTitle: string, at = new Date()) {
    // one row per item per 10 minutes is enough
    const last = this.db.prepare("SELECT opened_at FROM opens WHERE item_id = ? ORDER BY opened_at DESC LIMIT 1").get(itemId) as { opened_at: string } | undefined;
    if (last && at.getTime() - Date.parse(last.opened_at) < 10 * 60_000) return;
    this.db.prepare("INSERT INTO opens (item_id, item_title, opened_at) VALUES (?,?,?)").run(itemId, itemTitle, at.toISOString());
  }
  openedBetween(fromIso: string, toIso: string): OpenedItem[] {
    return this.db
      .prepare(
        `SELECT item_id, item_title, MAX(opened_at) AS last_opened, COUNT(*) AS times
         FROM opens WHERE opened_at >= ? AND opened_at < ? GROUP BY item_id ORDER BY last_opened DESC LIMIT 20`,
      )
      .all(fromIso, toIso)
      .map((r: any) => ({ itemId: r.item_id, itemTitle: r.item_title, lastOpened: r.last_opened, times: Number(r.times) }));
  }

  // ---- suggestions found in files
  wasScanned(itemId: string) {
    return !!this.db.prepare("SELECT 1 FROM scanned WHERE item_id = ?").get(itemId);
  }
  markScanned(itemId: string) {
    this.db.prepare("INSERT OR REPLACE INTO scanned (item_id, scanned_at) VALUES (?,?)").run(itemId, new Date().toISOString());
  }
  addSuggestion(s: { itemId: string; itemTitle: string; title: string; date: string; time: string | null; snippet: string }) {
    // already accepted/dismissed from another copy of the file, or already on the calendar → don't ask again
    const settled = this.db.prepare("SELECT 1 FROM suggestions WHERE date = ? AND title = ? AND status != 'pending'").get(s.date, s.title);
    const onCal = this.db.prepare("SELECT 1 FROM todos WHERE date = ? AND title = ?").get(s.date, s.title);
    if (settled || onCal) return;
    this.db
      .prepare("INSERT OR IGNORE INTO suggestions (item_id, item_title, title, date, time, snippet, created_at) VALUES (?,?,?,?,?,?,?)")
      .run(s.itemId, s.itemTitle, s.title, s.date, s.time, s.snippet, new Date().toISOString());
  }
  suggestions(): Suggestion[] {
    return this.db
      .prepare("SELECT * FROM suggestions WHERE status = 'pending' GROUP BY date, title ORDER BY date LIMIT 20")
      .all()
      .map((r: any) => ({ id: Number(r.id), itemId: r.item_id, itemTitle: r.item_title, title: r.title, date: r.date, time: r.time, snippet: r.snippet }));
  }
  resolveSuggestion(id: number, accept: boolean): Todo | null {
    const r = this.db.prepare("SELECT * FROM suggestions WHERE id = ? AND status = 'pending'").get(id) as any;
    if (!r) return null;
    // the same line can come from several copies of a file (uploaded and on the NAS): settle them together
    this.db.prepare("UPDATE suggestions SET status = ? WHERE status = 'pending' AND date = ? AND title = ?").run(accept ? "accepted" : "dismissed", r.date, r.title);
    return accept ? this.addTodo({ title: r.title, date: r.date, time: r.time, itemId: r.item_id, itemTitle: r.item_title, origin: "file" }) : null;
  }
}

function rowTodo(r: any): Todo {
  return {
    id: Number(r.id),
    title: r.title,
    date: r.date,
    time: r.time,
    done: !!r.done,
    itemId: r.item_id,
    itemTitle: r.item_title,
    origin: r.origin,
  };
}
