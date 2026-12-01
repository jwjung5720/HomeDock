// Saving a note as a file on the NAS. The rest of the NAS stays read-only: ReFind writes only inside one folder,
// "ReFind 메모", at the top of a configured NAS root, and only files it made itself are ever replaced.
// The file's content comes from the note on the server, never from the request.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { noteFile } from "../shared/noteFile.ts";
import type { Root } from "./nas.ts";

export const NAS_SAVE_DIR = "ReFind 메모";

export class NasSaveError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface NasSaved { ext: "txt" | "md"; path: string; savedAt: string }

export class NasSaver {
  private db: DatabaseSync;
  private roots: Root[];
  constructor(db: DatabaseSync, roots: Root[]) {
    this.db = db;
    this.roots = roots;
    db.exec(`CREATE TABLE IF NOT EXISTS nas_saves (
      note_id TEXT NOT NULL, root TEXT NOT NULL, ext TEXT NOT NULL, file TEXT NOT NULL, saved_at TEXT NOT NULL,
      PRIMARY KEY (note_id, root, ext))`);
  }

  /** the NAS roots a note can be saved to, and where this note already is */
  async targets(noteId: string): Promise<{ name: string; saved: NasSaved[] }[]> {
    const rows = this.db.prepare("SELECT root, ext, file, saved_at FROM nas_saves WHERE note_id = ? ORDER BY saved_at DESC").all(noteId) as { root: string; ext: "txt" | "md"; file: string; saved_at: string }[];
    const targets = await Promise.all(this.roots.map(async (root) => {
      try {
        const dir = join(root.path, NAS_SAVE_DIR);
        const existing = await lstat(dir).catch((e) => {
          if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw e;
        });
        if (existing && !existing.isDirectory()) return null;
        await access(existing ? dir : root.path, constants.W_OK | constants.X_OK);
        return {
          name: root.name,
          saved: rows.filter((x) => x.root === root.name).map((x) => ({ ext: x.ext, path: `${root.name}/${NAS_SAVE_DIR}/${x.file}`, savedAt: x.saved_at })),
        };
      } catch {
        return null;
      }
    }));
    return targets.filter((target) => target !== null);
  }

  /** a deleted note's records go (its files on the NAS stay: they are the user's copies now) */
  forget(noteId: string) {
    this.db.prepare("DELETE FROM nas_saves WHERE note_id = ?").run(noteId);
  }

  async save(note: { id: string; title: string; body: string }, rootName: string, ext: "txt" | "md"): Promise<{ path: string; replaced: boolean }> {
    const root = this.roots.find((r) => r.name === rootName);
    if (!root) throw new NasSaveError(404, "없는 NAS예요");
    let base: string;
    try {
      base = await realpath(root.path);
    } catch {
      throw new NasSaveError(503, `${root.name}에 연결할 수 없어요`);
    }
    const dir = join(base, NAS_SAVE_DIR);
    try {
      await mkdir(dir, { recursive: true });
    } catch (e) {
      throw this.writeError(e, root.name);
    }
    // the folder must really be inside the NAS root (not a link pointing somewhere else)
    const real = await realpath(dir);
    if (real !== join(base, NAS_SAVE_DIR)) throw new NasSaveError(400, "ReFind 메모 폴더가 NAS 밖을 가리켜요");
    if ((await stat(real)).isDirectory() === false) throw new NasSaveError(400, "ReFind 메모가 폴더가 아니에요");

    const f = noteFile(note.title, note.body, ext);
    const before = this.db.prepare("SELECT file FROM nas_saves WHERE note_id = ? AND root = ? AND ext = ?").get(note.id, root.name, ext) as { file: string } | undefined;
    const now = new Date().toISOString();
    const tmp = join(real, `.refind-${randomUUID()}.tmp`); // a dot name: the NAS scan skips it
    try {
      // this note's earlier file: replace it in place (kept under its old name, so links to it keep working),
      // written to a temporary file first so a half-written file never shows
      if (before && (await isFile(join(real, before.file)))) {
        await writeFile(tmp, f.text, { flag: "wx" });
        await rename(tmp, join(real, before.file));
        this.record(note.id, root.name, ext, before.file, now);
        return { path: `${root.name}/${NAS_SAVE_DIR}/${before.file}`, replaced: true };
      }
      // a new file: never on top of anything already there
      const stem = f.name.slice(0, -(ext.length + 1));
      for (let n = 1; n <= 99; n++) {
        const name = n === 1 ? f.name : `${stem} (${n}).${ext}`;
        try {
          await writeFile(join(real, name), f.text, { flag: "wx" });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
          throw e;
        }
        this.record(note.id, root.name, ext, name, now);
        return { path: `${root.name}/${NAS_SAVE_DIR}/${name}`, replaced: false };
      }
      throw new NasSaveError(409, "같은 이름의 파일이 너무 많아요. 제목을 바꿔 주세요");
    } catch (e) {
      throw e instanceof NasSaveError ? e : this.writeError(e, root.name);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  }

  private record(noteId: string, root: string, ext: string, file: string, at: string) {
    this.db.prepare("INSERT INTO nas_saves (note_id, root, ext, file, saved_at) VALUES (?,?,?,?,?) ON CONFLICT (note_id, root, ext) DO UPDATE SET file = excluded.file, saved_at = excluded.saved_at").run(noteId, root, ext, file, at);
  }

  private writeError(e: unknown, root: string) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EROFS" || code === "EACCES" || code === "EPERM") return new NasSaveError(403, `${root}에 쓸 수 없어요 (읽기 전용으로 연결됐거나 권한이 없어요)`);
    if (code === "ENOSPC") return new NasSaveError(507, `${root}에 빈 공간이 없어요`);
    return new NasSaveError(500, `${root}에 저장하지 못했어요: ${(e as Error).message}`);
  }
}

const isFile = (p: string) => stat(p).then((s) => s.isFile(), () => false);
