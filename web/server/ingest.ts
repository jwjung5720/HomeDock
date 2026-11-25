// Put files and links into Karakeep and follow them until they are searchable.
//
// Karakeep 0.34.1 indexes an image/PDF bookmark for search *before* OCR / PDF text
// extraction finishes and does not index it again afterwards (observed 2026-11-19), so
// the extracted text is not searchable. Updating the bookmark through the API re-indexes
// it, so after the text appears we set the title to the file name.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Job, Kind } from "../shared/types.ts";
import { kkJson, type KK } from "./karakeep.ts";

export const MAX_BYTES = 50 * 1024 * 1024; // Karakeep MAX_ASSET_SIZE_MB default

const IMAGE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const TEXT_EXT = /\.(md|markdown|txt)$/i;

export type Route =
  | { kind: "image" | "pdf"; mime: string }
  | { kind: "text" }
  | { kind: null; reason: string };

/** Decide how a dropped file is stored, from its bytes first and its name second. */
export function routeFile(name: string, mime: string, bytes: Uint8Array): Route {
  const head = (n: number) => bytes.slice(0, n);
  const ascii = (a: Uint8Array) => String.fromCharCode(...a);
  if (ascii(head(5)) === "%PDF-") return { kind: "pdf", mime: "application/pdf" };
  if (bytes[0] === 0x89 && ascii(bytes.slice(1, 4)) === "PNG")
    return { kind: "image", mime: "image/png" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { kind: "image", mime: "image/jpeg" };
  if (ascii(head(4)) === "RIFF" && ascii(bytes.slice(8, 12)) === "WEBP")
    return { kind: "image", mime: "image/webp" };
  if (ascii(head(4)) === "GIF8") return { kind: "image", mime: "image/gif" };
  if (TEXT_EXT.test(name) || mime.startsWith("text/")) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { kind: "text" };
    } catch {
      return { kind: null, reason: "UTF-8 텍스트가 아니에요" };
    }
  }
  if (IMAGE.has(mime)) return { kind: null, reason: "이미지 파일이 손상된 것 같아요" };
  return { kind: null, reason: "아직 넣을 수 없는 형식이에요 (이미지, PDF, TXT, MD만 돼요)" };
}

export function isWebUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password;
  } catch {
    return false;
  }
}

export class Jobs {
  private jobs: Job[] = [];
  private c: KK;
  private file: string;
  private pollMs: number;
  private textWaitMs: number;
  constructor(c: KK, file: string, pollMs = 2000, textWaitMs = 60_000) {
    this.c = c;
    this.file = file;
    this.pollMs = pollMs;
    this.textWaitMs = textWaitMs;
    try {
      this.jobs = JSON.parse(readFileSync(file, "utf8"));
    } catch {}
    // resume follow-ups that were interrupted by a restart
    for (const j of this.jobs) if (j.state === "running" && j.bookmarkId) void this.follow(j);
  }
  list() {
    return this.jobs.slice(-30).reverse();
  }
  running(): Set<string> {
    return new Set(this.jobs.filter((j) => j.state === "running" && j.bookmarkId).map((j) => j.bookmarkId!));
  }
  private save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.jobs.slice(-200)));
  }
  /** Called when a file or link becomes searchable (used to look for to-dos in it). */
  onDone: ((bookmarkId: string) => void) | null = null;
  private set(j: Job, patch: Partial<Job>) {
    Object.assign(j, patch);
    if (patch.state && patch.state !== "running") j.finishedAt = new Date().toISOString();
    this.save();
    if (patch.state === "done" && j.bookmarkId && this.onDone) this.onDone(j.bookmarkId);
  }
  private start(name: string, kind: Kind): Job {
    const j: Job = {
      id: randomUUID(),
      name,
      kind,
      bookmarkId: null,
      state: "running",
      step: "넣는 중",
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.jobs.push(j);
    this.save();
    return j;
  }

  /** content hash → bookmark id, so the same file added twice stays one document */
  known: { get(hash: string): string | null; set(hash: string, id: string): void; forget(hash: string): void } | null = null;

  async addFile(name: string, mime: string, bytes: Uint8Array): Promise<Job> {
    const r = routeFile(name, mime, bytes);
    if (!r.kind) throw new UserError(r.reason);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const prev = this.known?.get(hash);
    if (prev) {
      const still = await kkJson(this.c, `/bookmarks/${prev}`).then(() => true, () => false);
      if (still) {
        const j = this.start(name, r.kind);
        this.set(j, { bookmarkId: prev, state: "done", step: "이미 넣은 파일이에요 · 같은 자료로 둬요" });
        return j;
      }
      this.known!.forget(hash);
    }
    const j = this.start(name, r.kind);
    try {
      let b: any;
      if (r.kind === "text") {
        b = await kkJson(this.c, "/bookmarks", json({ type: "text", text: new TextDecoder().decode(bytes), title: name }));
      } else {
        const fd = new FormData();
        fd.append("file", new Blob([bytes as Uint8Array<ArrayBuffer>], { type: r.mime }), name);
        const a = await kkJson(this.c, "/assets", { method: "POST", body: fd });
        b = await kkJson(this.c, "/bookmarks", json({ type: "asset", assetType: r.kind, assetId: a.assetId, fileName: name }));
      }
      this.known?.set(hash, b.id);
      this.set(j, { bookmarkId: b.id, step: r.kind === "text" ? "검색 색인" : r.kind === "pdf" ? "PDF 글자 추출 중" : "이미지 속 글자 읽는 중" });
      void this.follow(j);
    } catch (e) {
      this.set(j, { state: "failed", step: "넣기 실패 · " + short(e) });
    }
    return j;
  }

  async addUrl(url: string): Promise<Job> {
    if (!isWebUrl(url)) throw new UserError("http 또는 https 주소를 넣어 주세요");
    const j = this.start(url.trim(), "link");
    try {
      const b = await kkJson(this.c, "/bookmarks", json({ type: "link", url: url.trim() }));
      this.set(j, { bookmarkId: b.id, step: "페이지 가져오는 중" });
      void this.follow(j);
    } catch (e) {
      this.set(j, { state: "failed", step: "넣기 실패 · " + short(e) });
    }
    return j;
  }

  /** Poll Karakeep until the bookmark is searchable. */
  async follow(j: Job) {
    const t0 = Date.parse(j.startedAt);
    const wait = () => new Promise((r) => setTimeout(r, this.pollMs));
    try {
      for (;;) {
        const b = await kkJson(this.c, `/bookmarks/${j.bookmarkId}?includeContent=true`);
        const c = b.content || {};
        if (c.type === "text") return this.set(j, { state: "done", step: "완료" });
        if (c.type === "link") {
          if (c.crawlStatus === "success") return this.set(j, { state: "done", step: "완료 · " + (c.title || "페이지 저장") });
          if (c.crawlStatus === "failure")
            return this.set(j, { state: "failed", step: "페이지를 못 가져왔어요 · 주소는 저장됨" });
        }
        if (c.type === "asset") {
          const has = typeof c.content === "string" && c.content.trim().length > 0;
          if (has || Date.now() - t0 > this.textWaitMs) {
            this.set(j, { step: "검색 색인" });
            await kkJson(this.c, `/bookmarks/${j.bookmarkId}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ title: b.title || c.fileName || j.name }),
            });
            return this.set(j, {
              state: "done",
              step: has ? `완료 · 글자 ${c.content.trim().length}자 읽음` : "완료 · 글자를 찾지 못했어요",
            });
          }
        }
        if (Date.now() - t0 > 5 * 60_000) return this.set(j, { state: "failed", step: "시간 초과 · 원본은 저장됨" });
        await wait();
      }
    } catch (e) {
      this.set(j, { state: "failed", step: "확인 실패 · " + short(e) });
    }
  }
}

export class UserError extends Error {}
const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const short = (e: unknown) => String((e as Error)?.message || e).slice(0, 120);
