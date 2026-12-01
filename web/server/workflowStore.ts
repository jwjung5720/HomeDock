import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { EvidenceRef } from "../shared/evidence.ts";
import type { EvidenceBoard, EvidenceCard, HiddenSource, NamedWorkspace, RevisionInfo, WatchState, WatchStatus, WorkspaceState } from "../shared/workflow.ts";

type SessionRow = Omit<NamedWorkspace,"workspace"> & { body: string };
type CardRow = Omit<EvidenceCard,"anchor"> & { anchor: string };
type WatchRow = { id: string; enabled: number; status: WatchStatus | null; checkedAt: number | null };

export class WorkflowStore {
  readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence_boards (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence_cards (
        id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES evidence_boards(id) ON DELETE CASCADE,
        title TEXT NOT NULL, source_id TEXT NOT NULL, revision TEXT NOT NULL, anchor TEXT NOT NULL,
        page INTEGER, attachment TEXT, comment TEXT NOT NULL, position INTEGER NOT NULL, created_at INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS evidence_board_order ON evidence_cards(board_id, position);
      CREATE INDEX IF NOT EXISTS evidence_revision_pin ON evidence_cards(source_id, revision);
      CREATE TABLE IF NOT EXISTS resurface_hidden (id TEXT PRIMARY KEY, until INTEGER);
      CREATE TABLE IF NOT EXISTS duplicate_review (a TEXT NOT NULL, b TEXT NOT NULL, verdict TEXT NOT NULL, PRIMARY KEY(a,b));
      CREATE TABLE IF NOT EXISTS source_watches (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, status TEXT, checked_at INTEGER);
      CREATE TABLE IF NOT EXISTS source_revisions (
        source_id TEXT NOT NULL, revision TEXT NOT NULL, extractor TEXT NOT NULL, hash TEXT NOT NULL, text TEXT NOT NULL,
        recorded_at INTEGER NOT NULL, PRIMARY KEY(source_id,revision));
      CREATE INDEX IF NOT EXISTS source_revision_order ON source_revisions(source_id, recorded_at DESC);
    `);
    const columns=db.prepare("PRAGMA table_info(source_watches)").all() as {name:string}[];
    if (!columns.some(column=>column.name==="failures")) db.exec("ALTER TABLE source_watches ADD COLUMN failures INTEGER NOT NULL DEFAULT 0");
    const cards=db.prepare("PRAGMA table_info(evidence_cards)").all() as {name:string}[];
    if (!cards.some(column=>column.name==="created_at")) db.exec("ALTER TABLE evidence_cards ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0");
  }

  sessions(): NamedWorkspace[] {
    const rows = this.db.prepare("SELECT id,name,body,updated_at AS updatedAt FROM workspace_sessions ORDER BY updated_at DESC").all() as SessionRow[];
    return rows.map(({body, ...row}) => ({...row, workspace: JSON.parse(body)}));
  }
  saveSession(name: string, workspace: WorkspaceState): NamedWorkspace {
    const session = { id:randomUUID(), name, updatedAt:Date.now(), workspace };
    this.db.prepare("INSERT INTO workspace_sessions VALUES(?,?,?,?)").run(session.id, name, JSON.stringify(workspace), session.updatedAt);
    return session;
  }
  renameSession(id: string, name: string) {
    return this.db.prepare("UPDATE workspace_sessions SET name=?, updated_at=? WHERE id=?").run(name, Date.now(), id).changes > 0;
  }
  deleteSession(id: string) {
    return this.db.prepare("DELETE FROM workspace_sessions WHERE id=?").run(id).changes > 0;
  }

  boards(): EvidenceBoard[] {
    return this.db.prepare("SELECT id,name FROM evidence_boards ORDER BY rowid DESC").all() as EvidenceBoard[];
  }
  createBoard(name: string): EvidenceBoard {
    const board = {id: randomUUID(), name};
    this.db.prepare("INSERT INTO evidence_boards VALUES(?,?)").run(board.id, name);
    return board;
  }
  cards(boardId: string): EvidenceCard[] {
    const rows = this.db.prepare("SELECT id,board_id AS boardId,title,anchor,page,attachment,comment,position,created_at AS createdAt FROM evidence_cards WHERE board_id=? ORDER BY position").all(boardId) as CardRow[];
    return rows.map(({anchor,...row}) => ({...row, anchor: JSON.parse(anchor)}));
  }
  addCard(boardId: string, title: string, anchor: EvidenceRef, page: number | null, attachment: string | null, comment: string): EvidenceCard {
    const {position} = this.db.prepare("SELECT coalesce(max(position),0)+1 AS position FROM evidence_cards WHERE board_id=?").get(boardId) as {position:number};
    const card = {id: randomUUID(), boardId, title, anchor, page, attachment, comment, position, createdAt:Date.now()};
    this.db.prepare("INSERT INTO evidence_cards(id,board_id,title,source_id,revision,anchor,page,attachment,comment,position,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(card.id,boardId,title,anchor.itemId,anchor.revision,JSON.stringify(anchor),page,attachment,comment,position,card.createdAt);
    return card;
  }
  comment(cardId: string, comment: string) {
    return this.db.prepare("UPDATE evidence_cards SET comment=? WHERE id=?").run(comment,cardId).changes > 0;
  }
  moveCard(cardId: string, direction: number) {
    const row = this.db.prepare("SELECT board_id AS boardId,position FROM evidence_cards WHERE id=?").get(cardId) as {boardId:string;position:number}|undefined;
    if (!row) return false;
    const cards = this.cards(row.boardId);
    const neighbor = cards[cards.findIndex(card => card.id === cardId) + direction];
    if (neighbor) {
      this.db.exec("BEGIN");
      try {
        const set = this.db.prepare("UPDATE evidence_cards SET position=? WHERE id=?");
        set.run(neighbor.position,cardId);
        set.run(row.position,neighbor.id);
        this.db.exec("COMMIT");
      } catch(e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
    }
    return true;
  }
  deleteCard(cardId: string) {
    return this.db.prepare("DELETE FROM evidence_cards WHERE id=?").run(cardId).changes > 0;
  }

  hidden(at = Date.now()): HiddenSource[] {
    return this.db.prepare("SELECT id,until FROM resurface_hidden WHERE until IS NULL OR until>?").all(at) as HiddenSource[];
  }
  hide(id: string, until: number | null) {
    this.db.prepare("INSERT INTO resurface_hidden VALUES(?,?) ON CONFLICT(id) DO UPDATE SET until=excluded.until").run(id,until);
  }
  unhide(id: string) { this.db.prepare("DELETE FROM resurface_hidden WHERE id=?").run(id); }
  isDistinct(a: string,b: string) { return this.duplicateVerdict(a,b)==="distinct"; }
  distinguish(a: string,b: string,value: boolean) { this.reviewDuplicate(a,b,value?"distinct":null); }
  duplicateVerdict(a:string,b:string) {
    const row=this.db.prepare("SELECT verdict FROM duplicate_review WHERE a=? AND b=?").get(...[a,b].sort()) as {verdict:"candidate"|"later"|"distinct"}|undefined;
    return row?.verdict ?? null;
  }
  reviewDuplicate(a:string,b:string,verdict:"candidate"|"later"|"distinct"|null) {
    const pair=[a,b].sort();
    if (verdict) {
      this.db.prepare("INSERT INTO duplicate_review VALUES(?,?,?) ON CONFLICT(a,b) DO UPDATE SET verdict=excluded.verdict").run(...pair,verdict);
    } else {
      this.db.prepare("DELETE FROM duplicate_review WHERE a=? AND b=?").run(...pair);
    }
  }

  watch(id: string): WatchState {
    const row = this.db.prepare("SELECT enabled,status,checked_at AS checkedAt FROM source_watches WHERE id=?").get(id) as WatchRow|undefined;
    return {enabled: !!row?.enabled, status: row?.status ?? null, checkedAt: row?.checkedAt ?? null};
  }
  setWatch(id: string, enabled: boolean) {
    this.db.prepare("INSERT INTO source_watches(id, enabled) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled").run(id,+enabled);
  }
  watchCount() {
    return (this.db.prepare("SELECT COUNT(*) AS count FROM source_watches WHERE enabled=1").get() as {count:number}).count;
  }
  dueWatches(before: number): string[] {
    return (this.db.prepare("SELECT id FROM source_watches WHERE enabled=1 AND (checked_at IS NULL OR checked_at <= ? - (min(failures,4) * 86400000)) ORDER BY checked_at LIMIT 10").all(before) as {id:string}[]).map(row => row.id);
  }
  watchStatus(id: string, status: WatchStatus, checkedAt = Date.now()) {
    const failure=status==="failed"||status==="offline";
    this.db.prepare("UPDATE source_watches SET status=?, checked_at=?, failures=CASE WHEN ? THEN failures+1 ELSE 0 END WHERE id=?")
      .run(status,checkedAt,+failure,id);
  }
  revisions(id: string): RevisionInfo[] {
    return this.db.prepare("SELECT revision,extractor,recorded_at AS recordedAt FROM source_revisions WHERE source_id=? AND recorded_at>0 ORDER BY recorded_at DESC,rowid DESC").all(id) as RevisionInfo[];
  }
  revision(id: string, revision: string) {
    return this.db.prepare("SELECT text,hash,extractor FROM source_revisions WHERE source_id=? AND revision=?").get(id,revision) as {text:string;hash:string;extractor:string}|undefined;
  }
  pinRevision(id: string, revision: string, text: string, extractor: string) {
    const hash = createHash("sha256").update(text.normalize("NFC").replace(/\s+/g," ").trim()).digest("hex");
    this.db.prepare("INSERT OR IGNORE INTO source_revisions VALUES(?,?,?,?,?,?)").run(id,revision,extractor,hash,text,0);
  }
  recordRevision(id: string, revision: string, text: string, extractor: string, at = Date.now()) {
    const hash = createHash("sha256").update(text.normalize("NFC").replace(/\s+/g," ").trim()).digest("hex");
    const previousId = this.revisions(id)[0]?.revision;
    const previous = previousId ? this.revision(id, previousId) : undefined;
    const pinned = this.db.prepare("SELECT 1 FROM evidence_cards WHERE source_id=? AND revision=?").get(id,revision);
    if (previous?.hash !== hash || previous?.extractor !== extractor || pinned) {
      const existing = this.db.prepare("SELECT recorded_at AS at FROM source_revisions WHERE source_id=? AND revision=?").get(id,revision) as {at:number}|undefined;
      const recordKey = existing?.at && (previousId !== revision || previous?.extractor !== extractor || previous?.hash !== hash) ? `${revision}~${at}` : revision;
      this.db.prepare("INSERT INTO source_revisions VALUES(?,?,?,?,?,?) ON CONFLICT(source_id,revision) DO UPDATE SET recorded_at=excluded.recorded_at WHERE recorded_at=0").run(id,recordKey,extractor,hash,text,at);
      this.db.prepare(`DELETE FROM source_revisions WHERE rowid IN (
        SELECT rowid FROM source_revisions AS r WHERE source_id=? AND NOT EXISTS (
          SELECT 1 FROM evidence_cards c WHERE c.source_id=r.source_id AND c.revision=r.revision
        ) ORDER BY recorded_at DESC,rowid DESC LIMIT -1 OFFSET 10)`).run(id);
    }
    const status = !previous ? "baseline" : previous.extractor !== extractor ? "extractor-changed" : previous.hash === hash ? "unchanged" : "changed";
    this.watchStatus(id,status,at);
  }
}
