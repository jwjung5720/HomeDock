// NAS indexing reads in place. Explicit browser uploads can add new files.
// ReFind keeps path ↔ document id ↔ Karakeep items; Karakeep only receives extracted text.
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream, existsSync, mkdirSync } from "node:fs";
import { access, copyFile, lstat, opendir, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { cleanText, findPassage } from "../shared/match.ts";
import type { FolderFile, FolderView, Item, ItemDetail, NasRootStatus, NasStatus } from "../shared/types.ts";
import { chunkText, extract, kindOfName, pdfOcr, pdfThumb, readableLength, type FileKind } from "./extract.ts";
import { kkJson, type KK } from "./karakeep.ts";
import { NAS_SAVE_DIR } from "./nasSave.ts";

// "ReFind 메모" holds notes saved from ReFind: indexing them again would show every note twice in search
const SKIP = new Set([NAS_SAVE_DIR, "@eaDir", "#recycle", "#snapshot", "$RECYCLE.BIN", "System Volume Information", "node_modules", "lost+found"]);
const HASH_LIMIT = 200 * 1024 * 1024; // bigger files are identified by size + time only
const MAX_FILES = 100_000;
const isNoteCopy = (name: string) => !name.startsWith(".") && !/[\/\\\x00]/.test(name) && /\.(md|txt)$/i.test(name);

export interface Root {
  name: string;
  path: string;
}

/** NAS_ROOTS="학교=/mnt/nas/학교;작업=/mnt/nas/작업" — set on the server only, never from the web page. */
export function parseRoots(v: string | undefined): Root[] {
  return (v || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf("=");
      return i > 0 ? { name: s.slice(0, i).trim(), path: s.slice(i + 1).trim() } : { name: s.split("/").filter(Boolean).pop() || s, path: s };
    });
}

async function hashFile(path: string): Promise<string> {
  const h = createHash("sha256");
  for await (const ch of createReadStream(path)) h.update(ch);
  return h.digest("hex");
}

interface Row {
  doc_id: string;
  root: string;
  rel: string; // NFC, for showing and grouping
  disk_rel: string | null; // the exact bytes the NAS returned (macOS/SMB names are often NFD); used to open the file
  name: string;
  kind: FileKind;
  size: number;
  mtime: string;
  hash: string;
  state: "pending" | "indexed" | "unsupported" | "failed";
  present: number;
  text: string | null;
  text_len: number | null;
  error: string | null;
  indexed_at: string | null;
}

export class Nas {
  private db: DatabaseSync;
  private c: KK;
  private roots: Root[];
  private dataDir: string;
  private busy = false;
  private uploadScanQueued = false;
  private progress = { done: 0, total: 0, current: null as string | null };
  /** called with the document id when a file's text is ready (to look for to-dos) */
  onIndexed: ((docId: string, name: string, text: string, savedAt: Date) => void) | null = null;

  constructor(db: DatabaseSync, c: KK, roots: Root[], dataDir: string) {
    this.db = db;
    this.c = c;
    this.roots = roots;
    this.dataDir = dataDir;
    db.exec(`
      CREATE TABLE IF NOT EXISTS nas_roots (name TEXT PRIMARY KEY, path TEXT NOT NULL, online INTEGER NOT NULL DEFAULT 0, last_scan TEXT, error TEXT);
      CREATE TABLE IF NOT EXISTS nas_files (
        doc_id TEXT PRIMARY KEY, root TEXT NOT NULL, rel TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
        size INTEGER NOT NULL, mtime TEXT NOT NULL, hash TEXT NOT NULL, state TEXT NOT NULL, present INTEGER NOT NULL DEFAULT 1,
        text TEXT, text_len INTEGER, error TEXT, indexed_at TEXT, first_seen TEXT NOT NULL, UNIQUE(root, rel));
      CREATE INDEX IF NOT EXISTS nas_files_hash ON nas_files(hash);
      CREATE TABLE IF NOT EXISTS nas_chunks (doc_id TEXT NOT NULL, idx INTEGER NOT NULL, karakeep_id TEXT NOT NULL, page_start INTEGER NOT NULL, PRIMARY KEY (doc_id, idx));
      CREATE INDEX IF NOT EXISTS nas_chunks_kk ON nas_chunks(karakeep_id);
    `);
    // older databases: add the on-disk path column
    if (!(db.prepare("PRAGMA table_info(nas_files)").all() as { name: string }[]).some((c) => c.name === "disk_rel")) db.exec("ALTER TABLE nas_files ADD COLUMN disk_rel TEXT");
    // files skipped before name-only indexing existed: give them a search entry too
    db.exec("UPDATE nas_files SET state='pending' WHERE state='unsupported' AND doc_id NOT IN (SELECT doc_id FROM nas_chunks)");
    // PDFs indexed before page separators were excluded from the count: fix the count only
    // (no re-extraction, document ids, Karakeep items and saved passages stay as they are)
    const fixLen = db.prepare("UPDATE nas_files SET text_len = ? WHERE doc_id = ?");
    for (const r of db.prepare("SELECT doc_id, text, text_len FROM nas_files WHERE kind = 'pdf' AND text_len > 0").all() as { doc_id: string; text: string | null; text_len: number }[]) {
      const n = readableLength(r.text);
      if (n !== Number(r.text_len)) fixLen.run(n, r.doc_id);
    }
    for (const r of roots) db.prepare("INSERT INTO nas_roots (name, path) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET path = excluded.path").run(r.name, r.path);
  }

  configured() {
    return this.roots.length > 0;
  }

  // ---------------- scanning (reads directory listings and file bytes only)
  async scanAll() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const r of this.roots) await this.scanRoot(r);
      await this.processPending();
    } finally {
      this.busy = false;
      this.progress = { done: 0, total: 0, current: null };
      if (this.uploadScanQueued) {
        this.uploadScanQueued = false;
        this.scanAfterUpload();
      }
    }
  }

  scanAfterUpload() {
    if (this.busy) {
      this.uploadScanQueued = true;
      return;
    }
    void this.scanAll().catch((error) => console.error("nas upload scan", error));
  }

  private async resolveDirectory(root: string, dir: string) {
    const configured = this.rootOf(root);
    if (!configured) throw new NasError(404, "등록되지 않은 NAS 저장소예요");
    const parts = dir ? dir.split("/") : [];
    if (parts.some((part) => !part || part.startsWith(".") || SKIP.has(part) || /[\\\x00]/.test(part)))
      throw new NasError(400, "올바른 NAS 폴더를 선택해 주세요");
    const base = await realpath(configured.path).catch(() => {
      throw new NasError(503, "NAS 연결을 확인해 주세요");
    });
    let target = base;
    for (const part of parts) {
      const entries = await readdir(target, { withFileTypes: true });
      const matches = entries.filter((entry) => entry.name.normalize("NFC") === part.normalize("NFC"));
      if (matches.length !== 1 || !matches[0].isDirectory()) throw new NasError(404, "NAS 폴더를 찾을 수 없어요");
      target = join(target, matches[0].name);
    }
    if (await realpath(target) !== target) throw new NasError(400, "올바른 NAS 폴더를 선택해 주세요");
    return target;
  }

  async upload(root: string, dir: string, name: string, bytes: Uint8Array) {
    const filename = name.normalize("NFC");
    if (!filename || filename.startsWith(".") || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(filename) || Buffer.byteLength(filename) > 255)
      throw new NasError(400, "NAS에 저장할 수 없는 파일 이름이에요");
    const target = await this.resolveDirectory(root, dir).catch((error) => {
      if (error instanceof NasError) throw error;
      throw new NasError(503, "NAS 폴더 연결과 쓰기 권한을 확인해 주세요");
    });
    const temporary = join(target, ".refind-upload-" + randomUUID());
    try {
      const names = await readdir(target);
      if (names.some((existing) => existing.normalize("NFC") === filename))
        throw new NasError(409, "같은 이름의 파일이 이미 있어요");
      await writeFile(temporary, bytes, { flag: "wx" });
      await copyFile(temporary, join(target, filename), constants.COPYFILE_EXCL);
    } catch (error) {
      if (error instanceof NasError) throw error;
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") throw new NasError(409, "같은 이름의 파일이 이미 있어요");
      if (code === "ENOSPC" || code === "EDQUOT") throw new NasError(507, "NAS에 남은 저장 공간이 부족해요");
      throw new NasError(503, "NAS 폴더 연결과 쓰기 권한을 확인해 주세요");
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async scanRoot(r: Root) {
    const now = new Date().toISOString();
    try {
      const st = await stat(r.path);
      if (!st.isDirectory()) throw new Error("폴더가 아니에요");
    } catch (e) {
      // NAS unreachable: keep every record, only mark the root offline. Never treat this as deletion.
      this.db.prepare("UPDATE nas_roots SET online = 0, error = ?, last_scan = ? WHERE name = ?").run(String((e as Error).message).slice(0, 200), now, r.name);
      return;
    }
    const found: { rel: string; disk: string; size: number; mtime: string }[] = [];
    const names = new Set<string>();
    const walk = async (dir: string, rel: string) => {
      const d = await opendir(dir);
      for await (const ent of d) {
        if (found.length >= MAX_FILES) return;
        if (ent.name.startsWith(".") || SKIP.has(ent.name)) continue;
        const full = join(dir, ent.name);
        const relPath = rel ? `${rel}/${ent.name}` : ent.name;
        const ls = await lstat(full).catch(() => null);
        if (!ls || ls.isSymbolicLink()) continue; // don't follow links out of the shared folder
        if (ls.isDirectory()) await walk(full, relPath);
        else if (ls.isFile()) {
          // display/search name is NFC; the file is always opened by the name the NAS gave us
          const nfc = relPath.normalize("NFC");
          if (names.has(nfc)) continue; // same name stored twice in different Unicode forms: keep the first
          names.add(nfc);
          found.push({ rel: nfc, disk: relPath, size: ls.size, mtime: ls.mtime.toISOString() });
        }
      }
    };
    await walk(r.path, "");

    const existing = new Map<string, Row>();
    for (const row of this.db.prepare("SELECT * FROM nas_files WHERE root = ?").all(r.name) as unknown as Row[]) existing.set(row.rel, row);
    const seen = new Set(found.map((f) => f.rel));
    const gone = [...existing.values()].filter((row) => !seen.has(row.rel)); // candidates for "moved"
    const upd = this.db.prepare("UPDATE nas_files SET size=?, mtime=?, hash=?, state=?, disk_rel=?, present=1 WHERE doc_id=?");
    const seenOk = (row: Row) => this.db.prepare("UPDATE nas_files SET present = 1 WHERE doc_id = ?").run(row.doc_id);

    for (const f of found) {
      const row = existing.get(f.rel);
      if (row && row.size === f.size && row.mtime === f.mtime) {
        if (!row.present || row.disk_rel !== f.disk) this.db.prepare("UPDATE nas_files SET present = 1, disk_rel = ? WHERE doc_id = ?").run(f.disk, row.doc_id);
        continue;
      }
      const full = join(r.path, ...f.disk.split("/"));
      // one unreadable file must not stop the rest of the folder
      const hash = f.size <= HASH_LIMIT ? await hashFile(full).catch((e) => (console.error("nas hash", f.rel, e.message), null)) : `size:${f.size}:${f.mtime}`;
      if (hash === null) {
        if (row) seenOk(row);
        continue;
      }
      const kind = kindOfName(f.rel);
      if (row) {
        // changed in place: same document, new revision
        upd.run(f.size, f.mtime, hash, row.hash === hash ? row.state : "pending", f.disk, row.doc_id);
        continue;
      }
      const moved = gone.find((g) => g.hash === hash);
      if (moved) {
        // same bytes under a new path → renamed or moved; keep the document id and its to-dos/history
        gone.splice(gone.indexOf(moved), 1);
        this.db.prepare("UPDATE nas_files SET rel=?, disk_rel=?, name=?, size=?, mtime=?, present=1 WHERE doc_id=?").run(f.rel, f.disk, f.rel.split("/").pop()!, f.size, f.mtime, moved.doc_id);
        continue;
      }
      this.db
        .prepare("INSERT INTO nas_files (doc_id, root, rel, disk_rel, name, kind, size, mtime, hash, state, present, first_seen) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)")
        .run(randomUUID(), r.name, f.rel, f.disk, f.rel.split("/").pop()!, kind, f.size, f.mtime, hash, "pending", now);
    }
    // not found while the NAS is reachable → "사라짐" (kept, never deleted automatically)
    for (const g of gone) this.db.prepare("UPDATE nas_files SET present = 0 WHERE doc_id = ?").run(g.doc_id);
    this.db.prepare("UPDATE nas_roots SET online = 1, error = NULL, last_scan = ? WHERE name = ?").run(now, r.name);
  }

  // ---------------- text extraction and handing text to Karakeep
  async processPending() {
    // files whose text was read but not handed to Karakeep (it was down): try again
    this.db.exec("UPDATE nas_files SET state='pending' WHERE state='failed' AND present=1 AND (text IS NOT NULL OR kind='other')");
    const rows = this.db
      .prepare("SELECT f.* FROM nas_files f JOIN nas_roots r ON r.name = f.root WHERE f.state = 'pending' AND f.present = 1 AND r.online = 1 ORDER BY f.first_seen")
      .all() as unknown as Row[];
    this.progress = { done: 0, total: rows.length, current: null };
    for (const row of rows) {
      this.progress.current = row.name;
      await this.indexOne(row).catch((e) => {
        this.db.prepare("UPDATE nas_files SET state='failed', error=? WHERE doc_id=?").run(String(e.message || e).slice(0, 300), row.doc_id);
      });
      this.progress.done++;
    }
  }

  private async indexOne(row: Row, given?: string) {
    const path = await this.resolve(row);
    const text = given ?? (await extract(path, row.kind, join(this.dataDir, "tessdata"))) ?? "";
    if (row.kind === "pdf") {
      mkdirSync(join(this.dataDir, "thumbs"), { recursive: true });
      await pdfThumb(path, join(this.dataDir, "thumbs", row.doc_id)).catch((e) => console.error("thumb", row.name, e.message));
    }
    // a PDF with no text layer still yields page separators; those are not something to search for
    const readable = readableLength(text);
    const chunks = readable ? chunkText(text) : [{ text: "", start: 0, pageStart: 1 }];
    // the text is kept here first, so the file is searchable in ReFind even while Karakeep is down
    if (row.kind !== "other") this.db.prepare("UPDATE nas_files SET text=?, text_len=? WHERE doc_id=?").run(text, readable, row.doc_id);
    const old = this.db.prepare("SELECT idx, karakeep_id FROM nas_chunks WHERE doc_id = ? ORDER BY idx").all(row.doc_id) as { idx: number; karakeep_id: string }[];
    const note = `ReFind NAS 색인 · ${row.root}/${row.rel} · 원본은 NAS에만 있어요`;
    for (let i = 0; i < chunks.length; i++) {
      const title = chunks.length > 1 ? `${row.name} (${i + 1}/${chunks.length})` : row.name;
      // Karakeep needs some text; a file with no readable text is still findable by name and folder
      const body = chunks[i].text || row.name;
      let id = old[i]?.karakeep_id;
      if (id) await kkJson(this.c, `/bookmarks/${id}`, patch({ text: body, title, note }));
      else id = (await kkJson(this.c, "/bookmarks", post({ type: "text", text: body, title, note }))).id;
      this.db.prepare("INSERT OR REPLACE INTO nas_chunks (doc_id, idx, karakeep_id, page_start) VALUES (?,?,?,?)").run(row.doc_id, i, id, chunks[i].pageStart);
    }
    for (const o of old.slice(chunks.length)) {
      await kkJson(this.c, `/bookmarks/${o.karakeep_id}`, { method: "DELETE" }).catch(() => {});
      this.db.prepare("DELETE FROM nas_chunks WHERE doc_id = ? AND idx = ?").run(row.doc_id, o.idx);
    }
    // formats ReFind can't read yet are still findable by file name and folder
    this.db
      .prepare("UPDATE nas_files SET state=?, text=?, text_len=?, error=NULL, indexed_at=? WHERE doc_id=?")
      .run(row.kind === "other" ? "unsupported" : "indexed", row.kind === "other" ? null : text, row.kind === "other" ? null : readable, new Date().toISOString(), row.doc_id);
    if (readable && this.onIndexed) this.onIndexed(row.doc_id, row.name, text, new Date(row.mtime));
  }

  /** a scanned PDF read by OCR on request (one at a time); the text then replaces the empty one, here and in Karakeep */
  ocrJob: { docId: string; done: number; total: number; error: string | null; finished: boolean; later?: string } | null = null;
  /** throws when this file can't be OCR'd now (checked before answering the request) */
  ocrCheck(docId: string): Row {
    const row = this.row(docId);
    if (!row || row.kind !== "pdf") throw new NasError(404, "NAS의 PDF가 아니에요");
    if (this.ocrJob && !this.ocrJob.finished) throw new NasError(409, "다른 PDF의 글자를 인식하는 중이에요. 끝나면 다시 눌러 주세요");
    if (readableLength(row.text)) throw new NasError(400, "이미 글자가 있는 PDF예요");
    return row;
  }
  async ocrPdf(docId: string): Promise<void> {
    const row = this.ocrCheck(docId);
    const job: NonNullable<Nas["ocrJob"]> = (this.ocrJob = { docId, done: 0, total: 0, error: null, finished: false });
    try {
      const path = await this.resolve(row);
      const text = await pdfOcr(path, join(this.dataDir, "tessdata"), 40, (done, total) => { job.done = done; job.total = total; });
      try {
        await this.indexOne(row, text);
      } catch (e) {
        // the text is kept (and searchable in ReFind); Karakeep gets it on a later pass
        if (!readableLength(this.row(docId)?.text)) throw e;
        this.db.prepare("UPDATE nas_files SET state='failed', error=? WHERE doc_id=?").run(String((e as Error).message).slice(0, 300), docId);
        job.later = "자료 수집함(Karakeep)에는 연결되면 올려요";
      }
    } catch (e) {
      job.error = (e as Error).message;
      throw e;
    } finally {
      job.finished = true;
    }
  }

  // ---------------- reading originals (read-only, inside the configured folder only)
  private rootOf(name: string) {
    return this.roots.find((r) => r.name === name);
  }
  async resolve(row: Pick<Row, "root" | "rel"> & { disk_rel?: string | null }): Promise<string> {
    const r = this.rootOf(row.root);
    if (!r) throw new NasError(404, "설정에서 빠진 폴더예요");
    const base = await realpath(r.path).catch(() => {
      throw new NasError(503, "NAS 연결이 끊겼어요");
    });
    const parts = (row.disk_rel || row.rel).split("/");
    if (parts.some((p) => p === ".." || p === "." || p === "")) throw new NasError(400, "잘못된 경로예요");
    const target = await realpath(join(base, ...parts)).catch(() => {
      throw new NasError(404, "NAS에서 파일을 찾을 수 없어요");
    });
    if (!target.startsWith(base + sep)) throw new NasError(400, "등록한 폴더 밖이에요");
    return target;
  }
  row(docId: string): Row | null {
    return (this.db.prepare("SELECT * FROM nas_files WHERE doc_id = ?").get(docId) as unknown as Row) || null;
  }
  thumbPath(docId: string) {
    const p = join(this.dataDir, "thumbs", docId + ".jpg");
    return existsSync(p) ? p : null;
  }

  // ---------------- views
  status(): NasStatus {
    const roots = (this.db.prepare("SELECT * FROM nas_roots").all() as any[])
      .filter((r) => this.rootOf(r.name))
      .map<NasRootStatus>((r) => {
        const c = this.db
          .prepare(
            `SELECT COUNT(*) AS n, SUM(state='indexed' AND present=1) AS n_indexed, SUM(state='pending' AND present=1) AS n_pending,
                    SUM(state='unsupported' AND present=1) AS n_unsupported, SUM(state='failed' AND present=1) AS n_failed, SUM(present=0) AS n_missing,
                    SUM(state='failed' AND present=1 AND text IS NOT NULL) AS n_waiting
             FROM nas_files WHERE root = ?`,
          )
          .get(r.name) as any;
        return {
          name: r.name,
          online: !!r.online,
          lastScan: r.last_scan,
          error: r.error,
          files: Number(c.n) - Number(c.n_missing || 0),
          indexed: Number(c.n_indexed || 0),
          pending: Number(c.n_pending || 0),
          unsupported: Number(c.n_unsupported || 0),
          // read and searchable in ReFind, only the copy in Karakeep is missing (sent again on the next scan)
          waiting: Number(c.n_waiting || 0),
          failed: Number(c.n_failed || 0) - Number(c.n_waiting || 0),
          missing: Number(c.n_missing || 0),
        };
      });
    return { configured: this.configured(), roots, working: this.busy ? { ...this.progress } : null };
  }

  folder(root: string, dir: string): FolderView {
    const rows = this.db.prepare("SELECT doc_id, rel, name, kind, size, mtime, state, present, text_len FROM nas_files WHERE root = ?").all(root) as any[];
    const prefix = dir ? dir + "/" : "";
    const dirs = new Map<string, number>();
    const files: FolderFile[] = [];
    const online = !!(this.db.prepare("SELECT online FROM nas_roots WHERE name = ?").get(root) as any)?.online;
    for (const r of rows) {
      if (!r.rel.startsWith(prefix)) continue;
      const rest = r.rel.slice(prefix.length).split("/");
      if (rest.length > 1) dirs.set(rest[0], (dirs.get(rest[0]) || 0) + (r.present ? 1 : 0));
      else
        files.push({
          id: "nas:" + r.doc_id,
          name: r.name,
          kind: r.kind,
          size: Number(r.size),
          mtime: r.mtime,
          // a file read here whose Karakeep copy is still missing is searchable and openable: not a failure to the user
          state: !r.present ? "missing" : r.state === "failed" && r.text_len != null ? "indexed" : r.state,
          textLen: r.text_len == null ? null : Number(r.text_len),
        });
    }
    files.sort((a, b) => a.name.localeCompare(b.name, "ko"));
    return {
      root,
      dir,
      online,
      dirs: [...dirs.entries()].sort((a, b) => a[0].localeCompare(b[0], "ko")).map(([name, count]) => ({ name, path: prefix + name, count })),
      files,
    };
  }

  async browse(root: string, dir: string) {
    const folder = this.folder(root, dir);
    const tree = new Set(this.tree(root));
    let writable = false;
    const copiesDir = folder.online && (!dir || dir === NAS_SAVE_DIR)
      ? await this.noteCopiesDirectory(root).catch(() => null) : null;
    if (copiesDir) {
      tree.add(NAS_SAVE_DIR);
      if (dir === NAS_SAVE_DIR) {
        const entries = await readdir(copiesDir, { withFileTypes: true }).catch(() => []);
        const noteCopies = entries.filter((entry) => entry.isFile() && isNoteCopy(entry.name))
          .map((entry) => entry.name).sort((a, b) => a.localeCompare(b, "ko"));
        return { ...folder, writable, noteCopies, tree: [...tree].sort((a, b) => a.localeCompare(b, "ko")) };
      }
    }
    if (folder.online) {
      const target = await this.resolveDirectory(root, dir).catch(() => null);
      writable = !!target && await access(target, constants.W_OK | constants.X_OK).then(() => true, () => false);
      const entries = target ? await readdir(target, { withFileTypes: true }).catch(() => []) : [];
      const known = new Set(folder.dirs.map(({ name }) => name));
      for (const entry of entries) {
        const name = entry.name.normalize("NFC");
        if (!entry.isDirectory() || name.startsWith(".") || SKIP.has(name) || known.has(name)) continue;
        const path = dir ? `${dir}/${name}` : name;
        folder.dirs.push({ name, path, count: 0 });
        known.add(name);
        tree.add(path);
      }
      if (copiesDir && !known.has(NAS_SAVE_DIR)) folder.dirs.push({ name: NAS_SAVE_DIR, path: NAS_SAVE_DIR });
      if (dir) tree.add(dir);
      folder.dirs.sort((a, b) => a.name.localeCompare(b.name, "ko"));
    }
    return { ...folder, writable, tree: [...tree].sort((a, b) => a.localeCompare(b, "ko")) };
  }

  private async noteCopiesDirectory(root: string) {
    const dir = join(await this.resolveDirectory(root, ""), NAS_SAVE_DIR);
    if (!(await lstat(dir)).isDirectory()) throw new NasError(404, "메모 사본 폴더가 없어요");
    return dir;
  }

  async noteCopyPath(root: string, name: string) {
    if (!isNoteCopy(name)) throw new NasError(400, "메모 사본 이름을 확인해 주세요");
    const dir = await this.noteCopiesDirectory(root).catch(() => null);
    if (!dir) throw new NasError(404, "메모 사본 폴더가 없어요");
    const path = join(dir, name);
    if (!(await lstat(path).catch(() => null))?.isFile()) throw new NasError(404, "메모 사본을 찾을 수 없어요");
    return path;
  }

  tree(root: string): string[] {
    const set = new Set<string>();
    for (const r of this.db.prepare("SELECT rel FROM nas_files WHERE root = ?").all(root) as any[]) {
      const parts = r.rel.split("/");
      for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join("/"));
    }
    return [...set].sort((a, b) => a.localeCompare(b, "ko"));
  }

  /** every known NAS file, for the map */
  /**
   * Files whose name, folder or text hold every word of `query`, from ReFind's own copy of the text
   * (used when Karakeep, which normally searches the NAS text, cannot be reached).
   */
  searchLocal(query: string, limit = 50): Item[] {
    const terms = [...new Set(query.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
    const phrase = terms.join(" ");
    // best first: the words in the file name, then in its folder, then the whole phrase in the text, then how often
    const hits: { f: ReturnType<Nas["all"]>[number]; score: number }[] = [];
    for (const f of this.all()) {
      const name = f.name.normalize("NFC").toLowerCase().replace(/[_\-.]+/g, " ");
      const folder = `${f.root}/${f.rel}`.normalize("NFC").toLowerCase().replace(/[_\-.]+/g, " ");
      const text = f.text.normalize("NFC").toLowerCase();
      if (terms.length && !terms.every((t) => folder.includes(t) || text.includes(t))) continue;
      let score = 0;
      for (const t of terms) {
        if (name.includes(t)) score += 100;
        else if (folder.includes(t)) score += 20;
        let n = 0;
        for (let i = text.indexOf(t); i >= 0 && n < 20; i = text.indexOf(t, i + t.length)) n++;
        score += n;
      }
      if (terms.length > 1 && (name.includes(phrase) || text.includes(phrase))) score += 30;
      hits.push({ f, score });
    }
    hits.sort((a, b) => b.score - a.score);
    const out: Item[] = [];
    for (const { f } of hits) {
      const it = this.item(f.docId, query, f.text);
      if (it) out.push(it);
      if (out.length >= limit) break;
    }
    return out;
  }

  all(): { docId: string; name: string; text: string; hash: string; root: string; rel: string }[] {
    return (this.db.prepare("SELECT doc_id, name, text, hash, root, rel FROM nas_files WHERE present = 1").all() as any[]).map((r) => ({
      docId: r.doc_id,
      name: r.name,
      text: r.text || "",
      hash: r.hash,
      root: r.root,
      rel: r.rel,
    }));
  }

  /** Karakeep chunk id → NAS document, for turning search hits back into files. */
  chunkMap(ids: string[]): Map<string, { docId: string; pageStart: number }> {
    const m = new Map<string, { docId: string; pageStart: number }>();
    if (!ids.length) return m;
    const q = this.db.prepare(`SELECT karakeep_id, doc_id, page_start FROM nas_chunks WHERE karakeep_id IN (${ids.map(() => "?").join(",")})`);
    for (const r of q.all(...ids) as any[]) m.set(r.karakeep_id, { docId: r.doc_id, pageStart: Number(r.page_start) });
    return m;
  }

  item(docId: string, query: string, chunkText?: string | null, pageStart = 1): Item | null {
    const r = this.row(docId);
    if (!r) return null;
    const online = !!(this.db.prepare("SELECT online FROM nas_roots WHERE name = ?").get(r.root) as any)?.online;
    // Page markers carry absolute page numbers, so the full text gives the right page.
    // (chunkText/pageStart are kept for callers but the stored full text is preferred.)
    void pageStart;
    const passage = query ? findPassage(r.text ?? chunkText, query) ?? findPassage(r.name, query) : null;
    const kind = r.kind === "other" ? "file" : r.kind;
    const file = `/api/nas/file/${r.doc_id}`;
    const dir = r.rel.split("/").slice(0, -1).join("/");
    return {
      id: "nas:" + r.doc_id,
      kind,
      title: r.name,
      fileName: r.name,
      url: null,
      site: null,
      createdAt: r.mtime,
      tags: [],
      summary: null,
      thumb: r.kind === "image" ? file : r.kind === "pdf" && this.thumbPath(r.doc_id) ? `/api/nas/thumb/${r.doc_id}` : null,
      original: file,
      passage,
      processing: r.state === "pending",
      where: {
        type: "nas",
        label: `NAS · ${r.root}${dir ? "/" + dir : ""}`,
        detail: `${r.root}/${r.rel}`,
        state: !r.present ? "missing" : online ? "ok" : "offline",
      },
    };
  }

  detail(docId: string, query: string): ItemDetail | null {
    const it = this.item(docId, query);
    const r = this.row(docId);
    if (!it || !r) return null;
    const text = r.text ? cleanText(r.text) : null;
    return { ...it, text, textSource: r.kind === "image" ? "ocr" : r.kind === "pdf" ? "pdf" : r.kind === "text" ? "note" : null };
  }
}

export class NasError extends Error {
  status: number;
  constructor(status: number, msg: string) {
    super(msg);
    this.status = status;
  }
}
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const patch = (body: unknown): RequestInit => ({ method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
