// ReFind server: keeps the Karakeep API key out of the browser, adds ingest follow-up,
// and serves the built web app in production.
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { WorkflowStore } from "./workflowStore.ts";
import { workflowRoutes } from "./workflowRoutes.ts";
import { publicPage } from "./publicPage.ts";
import { extract, readableLength } from "./extract.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { allowedHostsFromEnv, allowedLanFromEnv, allowedLoginsFromEnv, hostAllowed, identityRefusal, writeRefusal } from "./guard.ts";
import { serveStatic } from "./static.ts";
import { join } from "node:path";
import { Jobs, MAX_BYTES, UserError } from "./ingest.ts";
import { Store } from "./db.ts";
import { KarakeepError, kk, kkJson, toDetail, toItem, type KK } from "./karakeep.ts";
import { backfill, scanItem } from "./scan.ts";
import { findTodos } from "./dates.ts";
import { chatTurn, readChatRequest } from "./chat.ts";
import { aiFromEnv } from "./ai.ts";
import { ask, matches, plan } from "./ask.ts";
import { hitAt, resolveMark } from "../shared/locate.ts";
import { buildMap, SIMILAR_CHARS, type Doc } from "./mapdata.ts";
import { dayItems } from "./dayitems.ts";
import { locateBatch, type Candidate, type CandidatePage } from "./locatescan.ts";
import type { AiSummary, Item, LibraryEntry, MapData, MarkChange, Related, SavedMark, SimilarEvidence } from "../shared/types.ts";
import { summarize } from "./summary.ts";
import { evidence } from "./similar.ts";
import { Nas, NasError, parseRoots } from "./nas.ts";
import { NasSaver } from "./nasSave.ts";
import { textOf } from "./karakeep.ts";
import { checkSupport, findSupport, readCheckItems } from "./support.ts";
import { AccessLog } from "./mcplog.ts";
import { dataPaths } from "./paths.ts";
import { DocIndex } from "./projects.ts";
import { projectRoutes } from "./projectsapi.ts";
import { NoteStore } from "./notes.ts";
import { evidenceTargets } from "../shared/evidence.ts";
import { NO_PROJECT, shelveByProject } from "../shared/mapStructure.ts";
import { collapseCopies } from "../shared/sameFile.ts";
import { findNoteDates } from "../shared/noteDates.ts";
import { noteRoutes } from "./notesapi.ts";
import { TEXT_EDIT_LIMIT, textFormat } from "../shared/textResource.ts";

const root = process.cwd(); // run from the web folder (npm scripts do)
try {
  process.loadEnvFile(join(root, ".env.local"));
} catch {}
const c: KK = {
  base: process.env.KARAKEEP_URL || "http://127.0.0.1:3000",
  key: process.env.KARAKEEP_API_KEY || "",
};
if (!c.key) {
  console.error("KARAKEEP_API_KEY가 없어요. web/.env.local에 넣어 주세요.");
  process.exit(1);
}
const port = Number(process.env.PORT || 5180);
// every file the server keeps lives in one data folder (REFIND_DATA_DIR, else server/data): the store with the NAS
// index, the job list, thumbnails, projects, the MCP read log and the notes. A copy of the app started with the real
// data folder must find the real NAS index, or it rescans the NAS and pushes every file into Karakeep again.
const projPaths = dataPaths({ ...process.env, REFIND_DATA_DIR: process.env.REFIND_DATA_DIR || join(root, "server/data") });
const jobs = new Jobs(c, join(projPaths.dataDir, "jobs.json"));
const store = new Store(join(projPaths.dataDir, "refind.db"));
jobs.onDone = (id) => { libraryCache = null; void scanItem(c, store, id).catch((e) => console.error("scan", id, e.message)); };
const nas = new Nas(store.db, c, parseRoots(process.env.NAS_ROOTS), projPaths.dataDir);
nas.onIndexed = (docId, name, text, savedAt) => {
  for (const f of findTodos(text, savedAt)) store.addSuggestion({ itemId: "nas:" + docId, itemTitle: name, ...f });
};
if (nas.configured()) {
  const tick = () => nas.scanAll().catch((e) => console.error("nas scan", e));
  setTimeout(tick, 1000);
  setInterval(tick, Number(process.env.NAS_SCAN_MINUTES || 10) * 60_000);
}
backfill(c, store, (id) => nas.chunkMap([id]).size > 0).then((n) => n && console.log(`자료에서 할 일 후보 ${n}개 찾음`), (e) => console.error("backfill", e.message));
const docIndex = new DocIndex(projPaths.projectsFile, { dataDir: projPaths.dataDir });
const mcpLog = new AccessLog(projPaths.logFile);
// notes written in ReFind (own file; the only thing the notes API writes)
const noteStore = new NoteStore(projPaths.notesFile);
// the trash keeps deleted notes 30 days
const emptyTrash = () => { try { const n = noteStore.purgeTrash(); if (n) console.log(`휴지통에서 30일 지난 메모 ${n}개를 지웠어요`); } catch (e) { console.error("trash", e); } };
emptyTrash();
setInterval(emptyTrash, 6 * 3_600_000).unref();
const projects = projectRoutes(docIndex, mcpLog, noteStore);
// Exported notes are saved separately from files explicitly uploaded in the NAS browser.
const notes = noteRoutes(noteStore, mcpLog, docIndex, nas.configured() ? new NasSaver(store.db, parseRoots(process.env.NAS_ROOTS)) : undefined,
  (n) => store.syncNoteDates(n.id, n.title.trim(), findNoteDates(n.body, new Date())).length);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
async function jsonBody(req: IncomingMessage, limit = 100_000): Promise<any> {
  try {
    return JSON.parse(new TextDecoder().decode(await body(req, limit)) || "{}");
  } catch {
    throw new UserError("요청 형식이 잘못됐어요");
  }
}
function todoInput(x: any, partial: boolean) {
  const o: any = {};
  if (x.title !== undefined || !partial) {
    const t = String(x.title ?? "").trim();
    if (!t || t.length > 200) throw new UserError("할 일 내용을 1~200자로 써 주세요");
    o.title = t;
  }
  if (x.date !== undefined || !partial) {
    if (!DATE_RE.test(String(x.date))) throw new UserError("날짜 형식이 잘못됐어요");
    o.date = x.date;
  }
  if (x.time !== undefined) {
    if (x.time !== null && x.time !== "" && !TIME_RE.test(String(x.time))) throw new UserError("시간 형식이 잘못됐어요");
    o.time = x.time || null;
  }
  if (x.done !== undefined) o.done = !!x.done;
  return o;
}
const dist = join(root, "dist");
const ai = aiFromEnv();
console.log(ai ? `AI 설정: ${ai.name}` : "AI 미설정 · 검색 근거만 보여줘요");

/** Saved passages of one document, each found again in the current text. */
async function savedMarks(itemId: string): Promise<SavedMark[]> {
  const marks = store.marks(itemId);
  if (!marks.length) return [];
  const { text, revision } = await rawText(itemId);
  return marks.map((mk) => {
    const r = text ? resolveMark(text, revision, mk) : ({ status: "gone" } as const);
    const at = "start" in r && text ? hitAt(text, r.start, r.end) : null;
    return {
      id: mk.id, quote: mk.quote, prefix: mk.prefix, suffix: mk.suffix, createdAt: mk.createdAt, status: r.status,
      start: at?.start ?? null, end: at?.end ?? null, now: at?.quote ?? null, line: at?.line ?? null, page: at?.page ?? null,
      candidates: r.status === "ambiguous" ? r.hits.slice(0, 10) : [], prevQuote: mk.prevQuote, prevAt: mk.prevAt, revision,
    };
  });
}
async function itemOf(id: string): Promise<Item> {
  if (id.startsWith("nas:")) {
    const it = nas.item(id.slice(4), "");
    if (!it) throw new UserError("없는 파일");
    return { ...it, passage: null };
  }
  return toItem(await kkJson(c, `/bookmarks/${id}?includeContent=false`));
}
async function itemTitle(id: string): Promise<string> {
  if (id.startsWith("nas:")) return nas.item(id.slice(4), "")?.title ?? "NAS 파일";
  return kkJson(c, `/bookmarks/${id}?includeContent=false`).then((b) => toItem(b).title, () => "지워진 자료");
}
// Karakeep can be down (container stopped, laptop offline). NAS files and notes do not depend on it:
// their text is in ReFind's own database, so search, sentence search and the map fall back to that.
let kkDownSince = 0;
const kkFailed = (e: unknown) => {
  if (!kkDownSince) console.error("Karakeep에 연결하지 못해 NAS·메모만 보여 줘요:", (e as Error).message);
  kkDownSince ||= Date.now();
};
const kkBack = () => { kkDownSince = 0; };
async function kkOr<T>(work: () => Promise<T>, fallback: () => T): Promise<T> {
  if (kkDownSince && Date.now() - kkDownSince < 15_000) return fallback(); // don't wait on a dead connection every time
  try {
    const r = await work();
    kkBack();
    return r;
  } catch (e) {
    if (e instanceof UserError) throw e;
    kkFailed(e);
    return fallback();
  }
}

/** One page of sentence-search candidates: NAS text pieces become their file, which is read from the NAS index. */
async function candidatePage(term: string, cursor: string | null): Promise<CandidatePage> {
  return kkOr(() => candidatePageKk(term, cursor), () => ({
    cands: cursor ? [] : nas.searchLocal(term, 100).map((it) => ({ id: it.id, item: it, read: () => rawText(it.id) })),
    next: null,
  }));
}
async function candidatePageKk(term: string, cursor: string | null): Promise<CandidatePage> {
  const data = await kkJson(c, `/bookmarks/search?includeContent=true&limit=100&q=${encodeURIComponent(term)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
  const chunks = nas.chunkMap(data.bookmarks.map((b: any) => b.id));
  const cands: Candidate[] = [];
  for (const b of data.bookmarks) {
    const ch = chunks.get(b.id);
    if (ch) {
      const it = nas.item(ch.docId, "");
      if (it) cands.push({ id: it.id, item: it, read: () => rawText(it.id) });
    } else cands.push({ id: b.id, item: toItem(b), read: async () => ({ text: textOf(b).text, revision: "kk:" + (b.modifiedAt || b.createdAt) }) });
  }
  return { cands, next: data.nextCursor ?? null };
}
/** results shown for one search; beyond it the answer says there are more (`more`) */
const ITEMS_MAX = 50;
/** search pages (100 hits each) read to fill ITEMS_MAX files: one file's text pieces can take many hits */
const ITEMS_PAGES = 5;
/** Search Karakeep and turn NAS text pieces back into one file each (NAS only, from ReFind's copy, when Karakeep is down). */
async function searchItems(q: string): Promise<{ items: any[]; more: boolean }> {
  return kkOr(() => searchItemsKk(q), () => {
    const all = q ? nas.searchLocal(q, ITEMS_MAX + 1) : [];
    return { items: all.slice(0, ITEMS_MAX), more: all.length > ITEMS_MAX };
  });
}
/** the content hash of a document (NAS file or uploaded original), so one file stored twice is listed once */
function fileKey(id: string, hashes = store.uploadHashes()): string | null {
  if (id.startsWith("nas:")) { const h = nas.row(id.slice(4))?.hash; return h && !h.startsWith("size:") ? h : null; }
  return hashes.get(id) ?? null;
}
function oneEach<T extends { id: string; where?: { label: string }; copies?: string[] }>(items: T[]): T[] {
  const hashes = store.uploadHashes();
  return collapseCopies(items, (i) => fileKey(i.id, hashes), (i) => i.where?.label ?? "");
}
async function searchItemsKk(q: string): Promise<{ items: any[]; more: boolean }> {
  const running = jobs.running();
  const out: any[] = [];
  const seenDocs = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < (q ? ITEMS_PAGES : 1); page++) {
    const data: any = q
      ? await kkJson(c, `/bookmarks/search?includeContent=true&limit=100&q=${encodeURIComponent(q)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)
      : await kkJson(c, `/bookmarks?includeContent=true&limit=100&sortOrder=desc`);
    const chunks = nas.chunkMap(data.bookmarks.map((b: any) => b.id));
    for (const b of data.bookmarks) {
      const ch = chunks.get(b.id);
      if (!ch) {
        out.push(toItem(b, q, running.has(b.id)));
        continue;
      }
      if (!q || seenDocs.has(ch.docId)) continue; // the recent list shows what you added, not the NAS index
      seenDocs.add(ch.docId);
      const it = nas.item(ch.docId, q, textOf(b).text, ch.pageStart);
      if (it) out.push(it);
    }
    cursor = data.nextCursor ?? null;
    if (!cursor || out.length > ITEMS_MAX) break;
  }
  const one = oneEach(out);
  return { items: one.slice(0, ITEMS_MAX), more: one.length > ITEMS_MAX || (!!q && !!cursor) };
}
jobs.known = { get: (h) => store.uploadOf(h), set: (h, id) => store.rememberUpload(h, id), forget: (h) => store.forgetUpload(h) };

const textWrites = new Set<string>();

async function libraryPage(params: URLSearchParams) {
  const query = (params.get("q") ?? "").trim().slice(0, 300);
  const kind = params.get("kind");
  const tag = params.get("tag");
  let next = params.get("cursor") || null;
  const items: Item[] = [];
  const running = jobs.running();
  // Keep upstream page boundaries so filtering never drops entries between pages.
  for (let page = 0; page < 6; page++) {
    const args = new URLSearchParams({ includeContent: String(!!query), limit: "25" });
    if (next) args.set("cursor", next);
    if (query) args.set("q", query);
    else args.set("sortOrder", params.get("sort") === "oldest" ? "asc" : "desc");
    const data = await kkJson(c, `/bookmarks${query ? "/search" : ""}?${args}`);
    const chunks = nas.chunkMap(data.bookmarks.map((bookmark: {id: string}) => bookmark.id));
    for (const bookmark of data.bookmarks) {
      if (chunks.has(bookmark.id)) continue;
      const item = toItem(bookmark, query, running.has(bookmark.id));
      if ((!kind || item.kind === kind) && (!tag || item.tags.some((entry) => entry.name === tag))) items.push(item);
    }
    const last = next;
    next = data.nextCursor || null;
    if (last && next === last) next = null;
    if (items.length || !next) break;
  }
  return { items, next };
}

// The whole library at once (metadata only, no text): a personal library is hundreds to a few thousand items, so
// the page can filter, count, sort and group it instantly. Cached briefly; any change in the app asks for ?fresh=1.
let libraryCache: { at: number; items: LibraryEntry[] } | null = null;
async function libraryAll(fresh = false): Promise<LibraryEntry[]> {
  if (!fresh && libraryCache && Date.now() - libraryCache.at < 30_000) return libraryCache.items;
  const running = jobs.running();
  const found: Item[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 60; page++) {
    const data: { bookmarks: any[]; nextCursor?: string | null } = await kkJson(c, `/bookmarks?limit=100&sortOrder=desc&includeContent=false${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    const pieces = nas.chunkMap(data.bookmarks.map((b: { id: string }) => b.id));
    for (const b of data.bookmarks) if (!pieces.has(b.id)) found.push(toItem(b, "", running.has(b.id)));
    const last: string | null = cursor;
    cursor = data.nextCursor || null;
    if (!cursor || cursor === last) break;
  }
  const cited = new Map<string, number>();
  for (const s of noteStore.list({ limit: 5000 })) {
    const n = noteStore.get(s.id);
    if (n) for (const t of evidenceTargets(n.body)) cited.set(t, (cited.get(t) ?? 0) + 1);
  }
  const opened = new Map(store.openedBetween("1970-01-01T00:00:00.000Z", new Date(Date.now() + 60_000).toISOString()).map((o) => [o.itemId, o.lastOpened]));
  const nasByHash = new Map<string, string>();
  for (const f of nas.all()) if (f.hash && !f.hash.startsWith("size:")) nasByHash.set(f.hash, `NAS · ${f.root}${f.rel.includes("/") ? "/" + f.rel.split("/").slice(0, -1).join("/") : ""}`);
  const hashes = store.uploadHashes();
  const items = found.map((i) => {
    const onNas = nasByHash.get(hashes.get(i.id) ?? "");
    return { ...i, cited: cited.get(i.id) ?? 0, lastOpened: opened.get(i.id) ?? null, ...(onNas ? { copies: [onNas] } : {}) };
  });
  libraryCache = { at: Date.now(), items };
  return items;
}

/** The exact text positions refer to, plus its revision (Karakeep modifiedAt / NAS content hash). */
async function rawText(id: string): Promise<{ text: string | null; revision: string }> {
  if (id.startsWith("nas:")) {
    const r = nas.row(id.slice(4));
    if (!r) throw new UserError("없는 파일");
    return { text: r.text, revision: "nas:" + r.hash };
  }
  const b = await kkJson(c, `/bookmarks/${id}?includeContent=true`);
  return { text: textOf(b).text, revision: "kk:" + (b.modifiedAt || b.createdAt) };
}
/** sha256 of the original bytes Karakeep holds (asset file, or the text of a text item) */
async function contentHash(b: any): Promise<string | null> {
  const c0 = b.content || {};
  let bytes: Uint8Array | null = null;
  if (c0.type === "asset" && c0.assetId) {
    const r = await fetch(`${c.base}/api/assets/${c0.assetId}`, { headers: { Authorization: `Bearer ${c.key}` } });
    if (r.ok) bytes = new Uint8Array(await r.arrayBuffer());
  } else if (c0.type === "text" && typeof c0.text === "string") bytes = new TextEncoder().encode(c0.text);
  return bytes ? createHash("sha256").update(bytes).digest("hex") : null;
}
let mapCache: { at: number; data: MapData } | null = null;
const mapPreview = (text: string, summary?: string | null) => {
  const src = (summary?.trim() || text.replace(/-{6,}Page \(\d+\) Break-{6,}/g, "\n")).trim();
  const para = src.split(/\r?\n\s*\r?\n/).map((p) => p.replace(/\s+/g, " ").trim()).find((p) => p.length >= 4) ?? "";
  return para.length > 140 ? para.slice(0, 139) + "…" : para;
};

async function mapData(): Promise<MapData> {
  if (mapCache && Date.now() - mapCache.at < 60_000) return mapCache.data;
  const docs: Doc[] = [];
  const hashes = store.uploadHashes();
  let cursor: string | null = null;
  let degraded = false;
  for (let page = 0; page < 20; page++) {
    let data: any;
    try {
      data = await kkJson(c, `/bookmarks?includeContent=true&limit=100&sortOrder=desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      kkBack();
    } catch (e) {
      // Karakeep down: the map still shows NAS files and notes (not cached, so it fills in once Karakeep is back)
      kkFailed(e);
      degraded = true;
      break;
    }
    const pieces = nas.chunkMap(data.bookmarks.map((b: any) => b.id));
    for (const b of data.bookmarks) {
      if (pieces.has(b.id)) continue; // NAS text pieces: the NAS file itself is added below
      if (!hashes.has(b.id)) {
        // items added before fingerprints were kept: compute once from the stored copy
        const h = await contentHash(b).catch(() => null);
        if (h) {
          if (!store.uploadOf(h)) store.rememberUpload(h, b.id);
          hashes.set(b.id, h);
        }
      }
      const it = toItem(b);
      const group = it.where.type === "web" ? "웹에서 저장" : "이 PC에서 넣음";
      const tags = it.tags.map((t) => t.name);
      const text = textOf(b).text || "";
      const preview = mapPreview(text, it.summary);
      docs.push({ node: { id: it.id, title: it.title, kind: it.kind, group, where: it.where, date: it.createdAt, ...(tags.length ? { tags } : {}), ...(preview ? { preview } : {}) }, text, hash: hashes.get(b.id) || null });
    }
    cursor = data.nextCursor;
    if (!cursor) break;
  }
  for (const f of nas.all()) {
    const it = nas.item(f.docId, "");
    if (!it) continue;
    const top = f.rel.includes("/") ? f.rel.split("/")[0] : "";
    const preview = mapPreview(f.text);
    docs.push({ node: { id: it.id, title: it.title, kind: it.kind, group: `NAS · ${f.root}${top ? "/" + top : ""}`, where: it.where, date: it.createdAt, ...(preview ? { preview } : {}) }, text: f.text, hash: f.hash });
  }
  const built = buildMap(docs);
  if (!degraded) mapCache = { at: Date.now(), data: built };
  return built;
}
/**
 * The map plus every memo (memos change often, so this part is never cached), shelved by project: a memo on its
 * project's shelf, a document on the shelf of the memos quoting it, the rest on "메모에 아직 안 쓴 자료".
 */
function withNotes(m: MapData): MapData {
  const ids = new Set(m.nodes.map((n) => n.id));
  const nodes = [...m.nodes];
  const links = [...m.links];
  const project = new Map<string, string>();
  for (const s of noteStore.list({ limit: 500 })) {
    const n = noteStore.get(s.id);
    if (!n || (!s.title.trim() && !n.body.trim())) continue;
    const id = "note:" + s.id;
    const preview = mapPreview(n.body.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").replace(/[*_`>]|\[\[[^\]]*\]\]/g, ""));
    project.set(id, s.project?.trim() || NO_PROJECT);
    nodes.push({ id, title: s.title.trim() || n.body.trim().split("\n")[0].replace(/^#+\s*/, "").slice(0, 80) || "제목 없는 메모", kind: "note", group: "메모", where: { type: "stored", label: "메모", detail: "ReFind 메모", state: "ok" }, date: s.updatedAt, ...(preview ? { preview } : {}) });
    for (const t of evidenceTargets(n.body)) if (ids.has(t)) links.push({ a: id, b: t, type: "evidence", score: 1 });
  }
  const shelved = shelveByProject(nodes, links, (id) => project.get(id) ?? NO_PROJECT);
  return { basis: "project", groups: shelved.groups, nodes: shelved.nodes, links };
}
async function fullText(id: string): Promise<string | null> {
  if (id.startsWith("nas:")) return nas.row(id.slice(4))?.text ?? null;
  return textOf(await kkJson(c, `/bookmarks/${id}?includeContent=true`)).text;
}

const send = (res: ServerResponse, code: number, body: unknown) => {
  if (code === 204) {
    res.writeHead(204);
    return res.end();
  }
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
};
async function body(req: IncomingMessage, limit: number): Promise<Uint8Array> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const ch of req) {
    n += ch.length;
    if (n > limit) throw new UserError("파일이 50 MB보다 커요");
    parts.push(ch);
  }
  return new Uint8Array(Buffer.concat(parts));
}

const workflowDb = new WorkflowStore(store.db);
const workflowDigest = (text:string) => createHash("sha256").update(text).digest("hex");
const knownHash = (id:string) => {
  const hash = id.startsWith("nas:") ? nas.row(id.slice(4))?.hash : store.uploadHashOf(id);
  return hash && /^[a-f0-9]{64}$/.test(hash) ? hash : null;
};
const workflows = workflowRoutes({
  db: workflowDb, send, json: jsonBody,
  async read(id, live) {
    if (id.startsWith("note:")) {
      const n = noteStore.get(id.slice(5));
      if (!n) throw new NasError(404,"메모를 찾지 못했어요");
      return {title:n.title || "제목 없는 메모",text:n.body,revision:n.revision,extractor:"markdown-v1"};
    }
    if (id.startsWith("nas:")) {
      const row = nas.row(id.slice(4));
      if (!row) throw new NasError(404,"NAS 파일을 찾지 못했어요");
      const disk = await nas.resolve(row);
      if (!live || (row.kind !== "pdf" && row.kind !== "text")) {
        return {title:row.name,text:row.text,revision:"nas:"+row.hash,extractor:"nas-index-v1",
          attachment:row.kind === "pdf" || row.kind === "image" ? "/api/nas/file/"+row.doc_id : null};
      }
      const meta = await stat(disk);
      if (meta.size > 200*1024*1024 || (row.kind === "text" && meta.size > 4*1024*1024))
        return {title:row.name,text:null,revision:"",extractor:"nas-index-v1"};
      const version = row.mtime === meta.mtime.toISOString() && row.size === meta.size && row.state === "indexed";
      const text = version ? row.text : await extract(disk,row.kind,projPaths.dataDir);
      if (row.kind === "pdf" && !readableLength(text)) return {title:row.name,text:null,revision:"",extractor:"nas-index-v1"};
      return {title:row.name,text,revision:version?"nas:"+row.hash:"nas-read:"+workflowDigest(text ?? ""),extractor:"nas-index-v1"};
    }
    const bookmark = await kkJson(c,`/bookmarks/${id}?includeContent=true`, {signal:AbortSignal.timeout(6000)});
    const item = toItem(bookmark);
    if (live && item.url) {
      const text = await publicPage(item.url);
      return {title:item.title,text:text.trim()?text:null,revision:"web:"+workflowDigest(text),extractor:"web-https-v1"};
    }
    const {text,source} = textOf(bookmark);
    return {title:item.title,text,revision:"kk:"+(bookmark.modifiedAt || bookmark.createdAt),extractor:"karakeep-"+(source??"asset")+"-v1",
      attachment:item.kind === "pdf" || item.kind === "image" ? item.original : null};
  },
  async search(terms) {
    const phrases = [terms.slice(0,4).join(" "),terms.slice(0,2).join(" "),...terms.slice(0,4)].filter((value,index,all)=>all.indexOf(value)===index);
    const lists = await Promise.all(phrases.slice(0,5).map(async q => {
      const noteHits = noteStore.list({q,limit:12}).map(n => ({
        id:"note:"+n.id, title:n.title || "제목 없는 메모", createdAt:n.createdAt, kind:"text" as const,
        fileName:null,url:null,site:null,tags:[],summary:null,thumb:null,original:null,passage:null,processing:false,
        where:{type:"stored" as const,label:"메모",detail:"",state:"ok" as const},
      }));
      const library = await candidatePage(q,null);
      return [...noteHits,...nas.searchLocal(q,12),...library.cands.slice(0,20).map(x=>x.item)];
    }));
    const combined = new Map<string,{item:Item;score:number}>();
    for (const list of lists) {
      const seen = new Set<string>();
      list.forEach((item,rank)=>{
        if (seen.has(item.id)) return;
        seen.add(item.id);
        const entry = combined.get(item.id) ?? {item,score:0};
        entry.score += 1/(60+rank);
        combined.set(item.id,entry);
      });
    }
    return {items:[...combined.values()].sort((a,b)=>b.score-a.score).map(x=>x.item),partial:!!kkDownSince};
  },
  duplicateKey(item) {
    const hash = knownHash(item.id);
    return hash ? "hash:"+hash : item.url ? "url:"+item.url : null;
  },
  async duplicates(id) {
    const map = await mapData();
    const subject = await itemOf(id);
    const result = new Map<string,import("../shared/workflow.ts").DuplicateCandidate>();
    const nodes = new Map(map.nodes.map(n=>[n.id,n]));
    const hash = knownHash(id);
    if (hash) for (const node of map.nodes) {
      if (node.id!==id && knownHash(node.id)===hash) result.set(node.id,{node,type:"same",score:1,reason:"bytes"});
    }
    if (subject.url) for (const item of await libraryAll()) {
      if (item.id === id || item.url !== subject.url) continue;
      const node = nodes.get(item.id) ?? {id:item.id,title:item.title,kind:item.kind,where:item.where,date:item.createdAt,group:"웹"};
      result.set(item.id,{node,type:"same",score:1,reason:"url"});
    }
    for (const link of map.links) {
      if (link.type === "evidence" || (link.a !== id && link.b !== id)) continue;
      const other = nodes.get(link.a === id?link.b:link.a);
      if (other && !result.has(other.id)) result.set(other.id,{node:other,type:link.type,score:link.score,reason:link.type==="same"?"bytes":"similar"});
    }
    return [...result.values()].sort((a,b)=>b.score-a.score).slice(0,40);
  },
  lastOpened(id) {
    const row = store.db.prepare("SELECT MAX(opened_at) AS last FROM opens WHERE item_id=?").get(id) as {last:string|null};
    return Date.parse(row.last ?? "") || 0;
  },
});

async function handle(req: IncomingMessage, res: ServerResponse) {
  if (!hostAllowed(req.headers.host, allowedHostsFromEnv())) return send(res, 403, { error: "이 주소로는 열 수 없어요. ALLOWED_HOSTS에 이름을 추가해 주세요" });
  const stranger = identityRefusal(req.headers, allowedLoginsFromEnv(), req.socket.remoteAddress, allowedLanFromEnv());
  if (stranger) return send(res, stranger.status, { error: stranger.error });
  const u = new URL(req.url || "/", "http://x");
  const p = u.pathname;
  if (p.startsWith("/api/")) {
    const refusal = writeRefusal(req.method, req.headers);
    if (refusal) return send(res, refusal.status, { error: refusal.error });
  }
  if (p === "/api/health") {
    let ok = true;
    try {
      await kk(c, "/users/me");
    } catch {
      ok = false;
    }
    return send(res, 200, { karakeep: ok, ai: !!ai });
  }
  if (await notes(req, res, u)) return;
  if (await projects(req, res, u)) return;
  if (p.startsWith("/api/") && await workflows(req,res,u)) return;
  let m: RegExpMatchArray | null = null;
  if (p === "/api/library/all" && req.method === "GET") return send(res, 200, { items: await libraryAll(u.searchParams.get("fresh") === "1") });
  // tags of one stored item (Karakeep's own tags; NAS files have none)
  m = p.match(/^\/api\/items\/([\w-]+)\/tags$/);
  if (m && req.method === "POST") {
    const x = await jsonBody(req);
    const clean = (v: unknown) => (Array.isArray(v) ? v : []).map((t) => String(t).trim().slice(0, 60)).filter(Boolean).slice(0, 20);
    const add = clean(x?.add), remove = clean(x?.remove);
    if (!add.length && !remove.length) throw new UserError("붙이거나 뗄 태그가 없어요");
    if (add.length) await kkJson(c, `/bookmarks/${m[1]}/tags`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tags: add.map((tagName) => ({ tagName })) }) });
    if (remove.length) await kkJson(c, `/bookmarks/${m[1]}/tags`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ tags: remove.map((tagName) => ({ tagName })) }) });
    libraryCache = null;
    return send(res, 200, toItem(await kkJson(c, `/bookmarks/${m[1]}`)));
  }
  // remove a stored item from the library (never a NAS file: those are read in place)
  m = p.match(/^\/api\/items\/([\w-]+)$/);
  if (m && req.method === "DELETE") {
    await kk(c, `/bookmarks/${m[1]}`, { method: "DELETE" });
    store.forgetUploadsOf(m[1]);
    libraryCache = null;
    mapCache = null;
    return send(res, 204, null);
  }
  if (p === "/api/library" && req.method === "GET") {
    return send(res, 200, await libraryPage(u.searchParams));
  }
  if (p === "/api/items" && req.method === "GET") {
    // the list stays a plain array (older pages read it so); "x-refind-more" says the search found more than it shows
    // a query is matched the way "모든 결과" matches it (words dropped one by one when the whole phrase finds
    // nothing), so Ctrl K and the full results never disagree on the same words
    const q = (u.searchParams.get("q") || "").trim();
    const r = q ? await matches(plan(q), async (s) => { const f = await searchItems(s); return Object.assign(f.items, { more: f.more }); }) : await searchItems("");
    if (r.more) res.setHeader("x-refind-more", "1");
    return send(res, 200, r.items);
  }
  // ---- sentence → exact places (5단계)
  if (p === "/api/locate" && req.method === "GET") {
    const q = (u.searchParams.get("q") || "").slice(0, 2000);
    if (!q.trim()) return send(res, 200, { query: q, docs: [], places: 0 });
    // the search engine pages out candidates; every candidate is read in full and matched exactly.
    // Each response is one batch; `next` continues it, so "0곳" is only shown once every candidate was checked.
    const cursor = u.searchParams.get("cursor");
    let r;
    try {
      r = await locateBatch(q, cursor, candidatePage);
    } catch (e) {
      if (cursor && (e as Error).message === "bad cursor") throw new UserError("검색을 처음부터 다시 해 주세요");
      throw e;
    }
    return send(res, 200, { query: q, ...r, places: r.docs.reduce((a, d) => a + d.total, 0) });
  }
  m = p.match(/^\/api\/text\/((?:nas:)?[\w-]+)$/);
  if (m && req.method === "GET") return send(res, 200, await rawText(m[1]));
  if (m && req.method === "PUT") {
    const id = m[1];
    if (id.startsWith("nas:") || nas.chunkMap([id]).has(id)) {
      return send(res, 403, { error: "NAS 원본은 읽기 전용이에요" });
    }
    let x;
    try {
      x = JSON.parse(new TextDecoder().decode(await body(req, 6 * TEXT_EDIT_LIMIT + 4096)));
    } catch {
      throw new UserError("본문을 저장할 수 없어요. 최대 1MB까지 편집할 수 있어요");
    }
    if (typeof x?.text !== "string" || typeof x.revision !== "string" || Buffer.byteLength(x.text) > TEXT_EDIT_LIMIT) {
      throw new UserError("최대 1MB의 텍스트 본문과 기존 버전이 필요해요");
    }
    if (textWrites.has(id)) return send(res, 409, { error: "다른 창에서 저장 중이에요. 잠시 후 다시 시도해 주세요" });
    textWrites.add(id);
    try {
      const path = `/bookmarks/${id}`;
      const previous = await kkJson(c, `${path}?includeContent=true`);
      if (previous.content?.type !== "text" || !textFormat(previous.content.fileName ?? previous.title ?? "")) {
        return send(res, 403, { error: "자료함에 저장한 MD·TXT 파일만 편집할 수 있어요" });
      }
      const revision = "kk:" + (previous.modifiedAt || previous.createdAt);
      if (revision !== x.revision) return send(res, 409, { error: "다른 곳에서 본문이 바뀌었어요. 내 초안을 복사하거나 최신 본문과 비교해 주세요" });
      if (previous.content.text !== x.text) {
        const updated = await kkJson(c, path, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: x.text }) });
        store.forgetUploadsOf(id);
        mapCache = null;
        return send(res, 200, { ok: true, revision: "kk:" + (updated.modifiedAt || updated.createdAt) });
      }
      return send(res, 200, { ok: true, revision });
    } finally {
      textWrites.delete(id);
    }
  }
  if (p === "/api/marks" && req.method === "POST") {
    const x = await jsonBody(req);
    const ok = typeof x.itemId === "string" && Number.isInteger(x.start) && Number.isInteger(x.end) && x.end > x.start && typeof x.quote === "string" && x.quote.length <= 5000;
    if (!ok) throw new UserError("위치 정보가 잘못됐어요");
    const { text, revision } = await rawText(x.itemId);
    if (!text || text.slice(x.start, x.end) !== x.quote) throw new UserError("문서가 바뀌어서 그 위치를 저장할 수 없어요");
    return send(res, 201, { id: store.addMark({ itemId: x.itemId, revision, start: x.start, end: x.end, quote: x.quote, prefix: String(x.prefix || ""), suffix: String(x.suffix || "") }) });
  }
  if (p === "/api/marks" && req.method === "GET") return send(res, 200, await savedMarks(u.searchParams.get("itemId") || ""));
  // saved passages whose documents changed under them: edited words, unclear place, or gone
  if (p === "/api/marks/changes" && req.method === "GET") {
    const out: MarkChange[] = [];
    for (const itemId of store.markedItems()) {
      const marks = await savedMarks(itemId).catch(() => [] as SavedMark[]);
      const changed = marks.filter((mk) => mk.status === "changed" || mk.status === "ambiguous" || mk.status === "gone");
      if (!changed.length) continue;
      const title = await itemTitle(itemId);
      for (const mk of changed) out.push({ itemId, itemTitle: title, mark: mk });
    }
    return send(res, 200, out);
  }
  m = p.match(/^\/api\/marks\/(\d+)\/accept$/);
  if (m && req.method === "POST") {
    // the user looked at the change and keeps the passage on the new words (or picked one of several places)
    const mk = store.mark(Number(m[1]));
    if (!mk) throw new UserError("저장한 구절이 없어요");
    const x = await jsonBody(req);
    const { text, revision } = await rawText(mk.itemId);
    if (!text || !Number.isInteger(x.start) || !Number.isInteger(x.end) || x.start < 0 || x.end > text.length || x.end <= x.start) throw new UserError("위치 정보가 잘못됐어요");
    if (typeof x.revision === "string" && x.revision !== revision) throw new UserError("그사이 문서가 또 바뀌었어요. 다시 열어 주세요");
    const h = hitAt(text, x.start, x.end);
    store.reanchorMark(mk.id, { revision, start: h.start, end: h.end, quote: h.quote, prefix: h.prefix, suffix: h.suffix }, h.quote === mk.quote ? null : mk.quote);
    return send(res, 200, (await savedMarks(mk.itemId)).find((s) => s.id === mk.id));
  }
  m = p.match(/^\/api\/marks\/(\d+)$/);
  if (m && req.method === "DELETE") {
    store.deleteMark(Number(m[1]));
    return send(res, 200, { ok: true });
  }
  if (p === "/api/map" && req.method === "GET") return send(res, 200, withNotes(await mapData()));
  // documents linked to one document on the map
  m = p.match(/^\/api\/related\/((?:nas:)?[\w-]+)$/);
  if (m && req.method === "GET") {
    const id = m[1];
    const map = await mapData();
    const byId = new Map(map.nodes.map((n) => [n.id, n]));
    const out: Related[] = map.links
      .filter((l) => l.a === id || l.b === id)
      .map((l) => ({ node: byId.get(l.a === id ? l.b : l.a)!, type: l.type, score: l.score }))
      .filter((r) => r.node)
      .sort((x, y) => (x.type === y.type ? y.score - x.score : x.type === "same" ? -1 : 1));
    return send(res, 200, out);
  }
  // why two documents are "비슷한 글": paired paragraphs from the range the map compared
  if (p === "/api/similar" && req.method === "GET") {
    const ia = u.searchParams.get("a") || "";
    const ib = u.searchParams.get("b") || "";
    if (!/^(nas:)?[\w-]+$/.test(ia) || !/^(nas:)?[\w-]+$/.test(ib) || ia === ib) throw new UserError("비교할 두 문서가 필요해요");
    const [ta, tb, itA, itB, map] = await Promise.all([rawText(ia), rawText(ib), itemOf(ia), itemOf(ib), mapData()]);
    if (!ta.text || !tb.text) throw new UserError("글자를 읽어 둔 문서끼리만 비교할 수 있어요");
    const e = evidence(ta.text, tb.text);
    const link = map.links.find((l) => (l.a === ia && l.b === ib) || (l.a === ib && l.b === ia)) ?? null;
    const out: SimilarEvidence = {
      a: { item: itA, revision: ta.revision, used: e.used.a, total: e.total.a },
      b: { item: itB, revision: tb.revision, used: e.used.b, total: e.total.b },
      link,
      rangeChars: SIMILAR_CHARS,
      shared: e.shared,
      pairs: e.pairs.map((pr) => ({ a: hitAt(ta.text!, pr.a.start, pr.a.end), b: hitAt(tb.text!, pr.b.start, pr.b.end), aIndex: pr.a.index, bIndex: pr.b.index, score: pr.score, share: pr.share })),
    };
    return send(res, 200, out);
  }
  if (p === "/api/chat" && req.method === "POST") {
    if (!ai) return send(res, 503, { error: "AI 연결이 필요해요." });
    const input = readChatRequest(await jsonBody(req));
    if (!input) throw new UserError("질문과 대화 범위를 확인해 주세요.");
    const controller = new AbortController();
    const closed = () => controller.abort();
    res.once("close", closed);
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
    res.flushHeaders();
    const emit = (event: import("../shared/chat.ts").ChatEvent) => {
      if (!controller.signal.aborted) res.write(JSON.stringify(event) + "\n");
    };
    try {
      await chatTurn(input, {
        search: async (q) => (await searchItems(q)).items,
        textOf: fullText,
        generate: async (messages, delta) => {
          if (ai.stream) await ai.stream(messages, delta, controller.signal);
          else delta(await ai.chat(messages));
        },
        signal: controller.signal,
      }, emit);
    } catch (e) {
      emit({ type: "error", message: e instanceof KarakeepError ? "자료함 검색에 실패했어요. 다시 시도해 주세요." : String((e as Error).message || "응답을 완료하지 못했어요").slice(0, 160) });
    } finally {
      res.off("close", closed);
      if (!res.destroyed) res.end();
    }
    return;
  }
  if (p === "/api/ask" && (req.method === "GET" || req.method === "POST")) {
    const generate = req.method === "POST";
    const value = generate ? (await jsonBody(req))?.q : u.searchParams.get("q");
    const q = typeof value === "string" ? value.trim().slice(0, 300) : "";
    if (!q) throw new UserError("질문을 써 주세요");
    return send(res, 200, await ask(q, { search: async (s) => { const r = await searchItems(s); return Object.assign(r.items, { more: r.more }); }, textOf: fullText, ai, generate }));
  }
  // "AI 요약" of one original: GET reads the cached one (and says whether AI is on), POST makes it once
  m = p.match(/^\/api\/summary\/((?:nas:)?[\w-]+)$/);
  if (m && (req.method === "GET" || req.method === "POST")) {
    if (!ai) return send(res, 200, { ai: false, summary: null });
    const generate = req.method === "POST";
    // reading the cache never fails loudly (the viewer asks on every open); making one says what went wrong
    const read = generate ? rawText(m[1]) : rawText(m[1]).catch(() => ({ text: null }));
    const [{ text }, title] = await Promise.all([read, generate ? itemTitle(m[1]) : Promise.resolve("")]);
    const cache = { get: (id: string, h: string) => store.summary(id, h), put: (id: string, h: string, s: AiSummary) => store.saveSummary(id, h, s) };
    try {
      const r = await summarize(m[1], { title, text, ai, cache, generate });
      return send(res, 200, { ai: true, ...r });
    } catch (e) {
      return send(res, 502, { error: String((e as Error).message).slice(0, 200) || "AI 요약을 만들지 못했어요" });
    }
  }
  // 근거 찾기: passages in the originals that may support one memo sentence (judged by the model when set up)
  if (p === "/api/support/find" && req.method === "POST") {
    const v = (await jsonBody(req))?.sentence;
    const sentence = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 600) : "";
    if (!sentence) throw new UserError("근거를 찾을 문장을 골라 주세요");
    const search = async (s: string) => { const r = await searchItems(s); return Object.assign(r.items, { more: r.more }); };
    return send(res, 200, await findSupport(sentence, { search, rawText, ai }));
  }
  // 근거 검사: does each cited passage support the memo sentence beside it
  if (p === "/api/support/check" && req.method === "POST") {
    const items = readCheckItems(await jsonBody(req));
    if (!items) throw new UserError("검사할 인용 정보가 잘못됐어요");
    return send(res, 200, await checkSupport(items, { rawText, ai }));
  }
  m = p.match(/^\/api\/items\/nas:([\w-]+)$/);
  if (m && req.method === "GET") {
    const d = nas.detail(m[1], u.searchParams.get("q") || "");
    return d ? send(res, 200, d) : send(res, 404, { error: "없는 파일" });
  }
  m = p.match(/^\/api\/items\/([\w-]+)$/);
  if (m && req.method === "GET") {
    const b = await kkJson(c, `/bookmarks/${m[1]}?includeContent=true`);
    return send(res, 200, toDetail(b, u.searchParams.get("q") || "", jobs.running().has(b.id)));
  }
  m = p.match(/^\/api\/assets\/([\w-]+)$/);
  if (m && req.method === "GET") {
    // Karakeep serves stored files at /api/assets/:id (outside /api/v1)
    const a = await fetch(`${c.base}/api/assets/${m[1]}`, { headers: { Authorization: `Bearer ${c.key}` } });
    if (!a.ok) return send(res, a.status, { error: "원본을 못 찾았어요" });
    res.writeHead(200, {
      "content-type": a.headers.get("content-type") || "application/octet-stream",
      "content-disposition": "inline",
      "cache-control": "private, max-age=3600",
    });
    return res.end(Buffer.from(await a.arrayBuffer()));
  }
  if (p === "/api/ingest/file" && req.method === "POST") {
    const name = decodeURIComponent(String(req.headers["x-file-name"] || "file"));
    const bytes = await body(req, MAX_BYTES);
    const key = "file:"+createHash("sha256").update(bytes).digest("hex");
    const comment = decodeURIComponent(String(req.headers["x-capture-comment"] || "")).slice(0,120);
    const result = await jobs.capture(req.headers["x-capture-id"],key,id=>jobs.addFile(name,String(req.headers["content-type"]||""),bytes,id,comment));
    libraryCache = null;
    return send(res,202,result);
  }
  if (p === "/api/ingest/url" && req.method === "POST") {
    const { url, requestId, comment } = await jsonBody(req,10_000);
    if (typeof url !== "string" || url.length>4000) throw new UserError("주소 형식이 잘못됐어요");
    const cleaned=url.trim();
    const result = await jobs.capture(requestId,"url:"+cleaned,id=>jobs.addUrl(cleaned,id,typeof comment==="string"?comment.slice(0,120):undefined));
    libraryCache=null;
    return send(res,202,result);
  }
  if (p === "/api/ingest/text" && req.method === "POST") {
    const { text, title, comment, requestId } = await jsonBody(req,300_000);
    if (typeof text !== "string") throw new UserError("저장할 글을 넣어 주세요");
    const result=await jobs.capture(requestId,"file:"+workflowDigest(text),id=>jobs.addText(text,typeof title==="string"?title:"",id,typeof comment==="string"?comment.slice(0,120):undefined));
    libraryCache=null;
    return send(res,202,result);
  }
  if (p === "/api/jobs") return send(res, 200, jobs.list());

  // ---- NAS (existing originals are read in place; upload creates new files only)
  if (p === "/api/nas/upload" && req.method === "POST") {
    if (typeof req.headers["x-file-name"] !== "string") throw new UserError("업로드할 파일이 필요해요");
    let name: string;
    try { name = decodeURIComponent(req.headers["x-file-name"]); }
    catch { throw new UserError("파일 이름을 읽을 수 없어요"); }
    const bytes = await body(req, MAX_BYTES);
    await nas.upload(u.searchParams.get("root") || "", u.searchParams.get("dir") || "", name, bytes);
    nas.scanAfterUpload();
    libraryCache = null;
    return send(res, 201, { ok: true });
  }
  if (p === "/api/nas/search" && req.method === "GET") {
    const query = (u.searchParams.get("q") ?? "").trim().slice(0, 300);
    const results = query ? nas.searchLocal(query, 101) : [];
    return send(res, 200, { items: results.slice(0, 100), more: results.length > 100 });
  }
  if (p === "/api/nas/status") return send(res, 200, nas.status());
  if (p === "/api/nas/scan" && req.method === "POST") {
    void nas.scanAll().catch((e) => console.error("nas scan", e));
    return send(res, 202, nas.status());
  }
  // a scanned NAS PDF: start reading its pages by OCR (answers at once; GET shows progress)
  m = p.match(/^\/api\/nas\/ocr\/([\w-]+)$/);
  if (m && req.method === "POST") {
    const id = m[1];
    nas.ocrCheck(id);
    void nas.ocrPdf(id).then(() => { mapCache = null; }, (e) => console.error("ocr", e.message));
    return send(res, 202, { started: true });
  }
  if (m && req.method === "GET") return send(res, 200, nas.ocrJob?.docId === m[1] ? nas.ocrJob : null);
  if (p === "/api/folders") {
    const r = u.searchParams.get("root") || "";
    if (!nas.status().roots.some((x) => x.name === r)) return send(res, 404, { error: "없는 폴더" });
    return send(res, 200, await nas.browse(r, u.searchParams.get("dir") || ""));
  }
  if (p === "/api/nas/note-copy" && req.method === "GET") {
    const name = u.searchParams.get("name") || "";
    const path = await nas.noteCopyPath(u.searchParams.get("root") || "", name);
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => {
      throw new NasError(404, "메모 사본을 열 수 없어요");
    });
    res.writeHead(200, {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    return file.createReadStream().on("error", () => res.destroy()).pipe(res);
  }
  m = p.match(/^\/api\/nas\/(file|thumb)\/([\w-]+)$/);
  if (m && req.method === "GET") {
    const row = nas.row(m[2]);
    if (!row) return send(res, 404, { error: "없는 파일" });
    const path = m[1] === "thumb" ? nas.thumbPath(row.doc_id) : await nas.resolve(row);
    if (!path) return send(res, 404, { error: "미리보기가 없어요" });
    const ext = path.split(".").pop()!.toLowerCase();
    const types: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/plain; charset=utf-8" };
    res.writeHead(200, {
      "content-type": types[ext] || "application/octet-stream",
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=600",
    });
    return createReadStream(path).pipe(res);
  }

  // ---- to-dos (calendar)
  if (p === "/api/todos" && req.method === "GET") {
    const from = u.searchParams.get("from") || "";
    const to = u.searchParams.get("to") || "";
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new UserError("from, to 날짜가 필요해요");
    return send(res, 200, store.todos(from, to));
  }
  // documents to have at hand on each day of a range (calendar)
  if (p === "/api/days" && req.method === "GET") {
    const from = u.searchParams.get("from") || "";
    const to = u.searchParams.get("to") || "";
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new UserError("from, to 날짜가 필요해요");
    const dates: string[] = [];
    for (let d = new Date(from + "T00:00"); d <= new Date(to + "T00:00") && dates.length < 62; d.setDate(d.getDate() + 1))
      dates.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
    const items = new Map<string, any>();
    const one = async (id: string) => {
      if (!items.has(id)) items.set(id, id.startsWith("nas:") ? nas.item(id.slice(4), "") : toItem(await kkJson(c, `/bookmarks/${id}?includeContent=false`)));
      return items.get(id);
    };
    const uploaded = store.uploadHashes();
    // only real sha256 fingerprints (huge NAS files are keyed by size+time, which is not proof of sameness)
    const hash = (id: string) => {
      const h = id.startsWith("nas:") ? nas.row(id.slice(4))?.hash : uploaded.get(id);
      return h && /^[0-9a-f]{64}$/.test(h) ? h : null;
    };
    return send(res, 200, await dayItems(dates, store.todos(from, to), { search: async (q) => (await searchItems(q)).items, item: one, recent: async () => (await searchItems("")).items, hash }));
  }
  // one day's own activity for the calendar: memos written or edited that day, originals opened that day
  if (p === "/api/day-activity" && req.method === "GET") {
    const day = u.searchParams.get("day") || "";
    if (!DATE_RE.test(day)) throw new UserError("day 날짜가 필요해요");
    const start = new Date(day + "T00:00"), end = new Date(start.getTime() + 86_400_000);
    const startIso = start.toISOString(), endIso = end.toISOString();
    const inDay = (iso: string) => iso >= startIso && iso < endIso;
    const written = noteStore.between(startIso, endIso)
      .filter((n) => n.title.trim() || n.snippet?.text.trim()) // a memo with no words was never written
      .map((n) => ({ id: n.id, title: n.title, snippet: n.snippet?.text ?? "", created: inDay(n.createdAt), updatedAt: n.updatedAt }));
    // every memo of that day (the page folds a long day; nothing is cut silently)
    return send(res, 200, { notes: written, opened: store.openedBetween(startIso, endIso) });
  }
  if (p === "/api/todos/upcoming") {
    const after = u.searchParams.get("after") || "";
    if (!DATE_RE.test(after)) throw new UserError("after 날짜가 필요해요");
    return send(res, 200, store.upcoming(after));
  }
  if (p === "/api/todos" && req.method === "POST") {
    const x = await jsonBody(req);
    const t = todoInput(x, false);
    return send(res, 201, store.addTodo({ ...t, itemId: x.itemId ?? null, itemTitle: x.itemTitle ?? null }));
  }
  m = p.match(/^\/api\/todos\/(\d+)$/);
  if (m && req.method === "PATCH") {
    const t = store.updateTodo(+m[1], todoInput(await jsonBody(req), true));
    return t ? send(res, 200, t) : send(res, 404, { error: "없는 할 일" });
  }
  if (m && req.method === "DELETE") {
    store.deleteTodo(+m[1]);
    return send(res, 204, null);
  }
  // files opened in the 7 days before a to-do ("what did I look at before the presentation?")
  m = p.match(/^\/api\/todos\/(\d+)\/before$/);
  if (m) {
    const t = store.todo(+m[1]);
    if (!t) return send(res, 404, { error: "없는 할 일" });
    const end = new Date(`${t.date}T${t.time || "23:59"}:00`);
    const start = new Date(end.getTime() - 7 * 864e5);
    return send(res, 200, store.openedBetween(start.toISOString(), end.toISOString()));
  }
  // what was opened lately (home page "최근에 연 것")
  if (p === "/api/opens" && req.method === "GET") {
    const now = Date.now();
    const hashes = store.uploadHashes();
    const seen = new Set<string>();
    const opened = store.openedBetween(new Date(now - 30 * 864e5).toISOString(), new Date(now + 60_000).toISOString())
      .filter((o) => { const k = fileKey(o.itemId, hashes) ?? o.itemId; if (seen.has(k)) return false; seen.add(k); return true; });
    return send(res, 200, opened);
  }
  if (p === "/api/opens" && req.method === "POST") {
    const x = await jsonBody(req);
    if (typeof x.itemId !== "string" || !x.itemId) throw new UserError("itemId가 필요해요");
    store.recordOpen(x.itemId, String(x.itemTitle || "").slice(0, 300));
    return send(res, 204, null);
  }
  if (p === "/api/suggestions" && req.method === "GET") return send(res, 200, store.suggestions());
  m = p.match(/^\/api\/suggestions\/(\d+)\/(accept|dismiss)$/);
  if (m && req.method === "POST") return send(res, 200, { todo: store.resolveSuggestion(+m[1], m[2] === "accept") });
  if (p.startsWith("/api/")) return send(res, 404, { error: "없는 주소" });

  // production: serve the built app
  if (process.env.NODE_ENV === "production") {
    return serveStatic(req, res, dist, p);
  }
  send(res, 404, { error: "개발 중에는 Vite 주소로 열어 주세요" });
}

createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (e instanceof NasError) return send(res, e.status, { error: e.message });
    // Karakeep answering 404 means the item is gone (deleted or a stale link), not that the connection failed
    const gone = e instanceof KarakeepError && e.status === 404;
    const code = e instanceof UserError ? 400 : gone ? 404 : e instanceof KarakeepError ? 502 : 500;
    if (code === 500) console.error(e);
    send(res, code, { error: e instanceof UserError ? e.message : gone ? "이 자료를 찾을 수 없어요. 지워졌거나 주소가 바뀌었어요." : code === 502 ? "자료 저장소(Karakeep)에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요." : "서버 오류가 났어요. 다시 시도해 주세요." });
  });
}).listen(port, process.env.HOST || "127.0.0.1", () => console.log(`ReFind server http://${process.env.HOST || "127.0.0.1"}:${port}`));
