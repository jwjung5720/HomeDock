// Notes written in ReFind, with synthetic notes in a temporary data folder only:
// the store, the web API (write guards, versions, conflicts), MCP search/read of notes with the read log,
// and the browser-side save queue against the real API (rapid edits, slow and failing answers, two tabs, reload).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTE_ID_RE, suggestTitle, type Note } from "../shared/notes.ts";
import { logState } from "../shared/projects.ts";
import { createMcp } from "../server/mcpcore.ts";
import { AccessLog } from "../server/mcplog.ts";
import { NoteStore, noteRevision } from "../server/notes.ts";
import { noteRoutes } from "../server/notesapi.ts";
import { addProject, DocIndex } from "../server/projects.ts";
import { projectRoutes } from "../server/projectsapi.ts";
import { NoteSync, NoteSyncs, type DraftStore, type SyncApi } from "../src/noteSync.ts";

const base = mkdtempSync(join(tmpdir(), "rf-notes-"));
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

describe("NoteStore", () => {
  const s = new NoteStore(join(base, "unit", "notes.db"));

  it("creates private notes with opaque ids", () => {
    const n = s.create({ title: "배포 메모", body: "첫 줄\n둘째 줄\n" });
    expect(n.id).toMatch(NOTE_ID_RE);
    expect(n).toMatchObject({ title: "배포 메모", body: "첫 줄\n둘째 줄\n", project: null, version: 1, revision: noteRevision("첫 줄\n둘째 줄\n"), mcp: true });
    expect(statSync(join(base, "unit", "notes.db")).mode & 0o777).toBe(0o600);
    expect(s.get("../" + n.id)).toBeNull();
    expect(s.get("d" + n.id.slice(1))).toBeNull();
  });

  it("saves only on top of the version it was based on", () => {
    const n = s.create({ title: "a", body: "x" });
    const r1 = s.update(n.id, { title: "a2", body: "x", project: null }, 1);
    expect(r1).toMatchObject({ ok: true, note: { version: 2, title: "a2", revision: n.revision } }); // title only: same revision
    const r2 = s.update(n.id, { title: "a2", body: "y", project: null }, 2);
    expect(r2.ok && r2.note.revision).toBe(noteRevision("y"));
    // a save based on version 2 after version 3 exists: refused, nothing written
    const late = s.update(n.id, { title: "옛 제목", body: "옛 본문", project: null }, 2);
    expect(late).toMatchObject({ ok: false, current: { version: 3, body: "y" } });
    expect(s.get(n.id)!.body).toBe("y");
    // the same content again (a retried save whose answer was lost) is fine and makes no new version
    expect(s.update(n.id, { title: "a2", body: "y", project: null }, 2)).toMatchObject({ ok: true, note: { version: 3 } });
    expect(s.update("n" + "0".repeat(20), { title: "", body: "", project: null }, 1)).toEqual({ ok: false, current: null });
  });

  it("checks what is saved", () => {
    const n = s.create();
    expect(() => s.update(n.id, { title: "x".repeat(201), body: "", project: null }, 1)).toThrow(/200자/);
    expect(() => s.update(n.id, { title: "a\u0007", body: "", project: null }, 1)).toThrow();
    expect(() => s.update(n.id, { title: "", body: "가".repeat(400_000), project: null }, 1)).toThrow(/1 MB/);
    expect(() => s.update(n.id, { title: "", body: "", project: "../x" }, 1)).toThrow(/프로젝트/);
    expect(() => s.update(n.id, { title: "", body: "a\0b", project: null }, 1)).toThrow();
    expect(s.update(n.id, { title: "줄\n바꿈", body: "", project: null }, 1)).toMatchObject({ ok: true, note: { title: "줄 바꿈" } });
  });

  it("finds notes by every word in title or body (NFC/NFD, case), title hits first", () => {
    const t = new NoteStore(":memory:");
    const a = t.create({ title: "Redis 캐시 결정", body: "TTL은 10분\n" });
    const b = t.create({ title: "회의", body: "캐시 무효화는 redis pub/sub로\n둘째\n" });
    t.create({ title: "기타", body: "아무 내용\n" });
    expect(t.list({ q: "redis 캐시" }).map((x) => x.id)).toEqual([a.id, b.id]);
    expect(t.list({ q: "무효화" })[0]).toMatchObject({ id: b.id, snippet: { line: 1 } });
    expect(t.list({ q: "캐시".normalize("NFD") }).length).toBe(2);
    expect(t.list({ q: "redis 없는말" })).toEqual([]);
    expect(t.list().length).toBe(3);
    // the list shows the words, not the line's Markdown marks
    const c = t.create({ title: "같은 이름", body: "## 조별 초안 범위\n- [ ] 자료 모으기\n" });
    expect(t.list({ q: "조별" }).find((x) => x.id === c.id)?.snippet?.text).toBe("조별 초안 범위");
    expect(t.list({ q: "모으기" }).find((x) => x.id === c.id)?.snippet?.text).toBe("자료 모으기");
  });

  it("moves a deleted note to the trash, where it can be restored or removed for good", () => {
    const t = new NoteStore(":memory:");
    const a = t.create({ title: "팀플 회의록", body: "본문\n" });
    t.create({ title: "남는 메모" });
    expect(t.remove(a.id)).toBe(true);
    expect(t.get(a.id)).toBeNull();
    expect(t.list().map((x) => x.title)).toEqual(["남는 메모"]);
    expect(t.update(a.id, { title: "x", body: "", project: null }, 1)).toEqual({ ok: false, current: null });
    expect(t.trash().map((x) => x.id)).toEqual([a.id]);
    expect(t.restore(a.id)).toBe(true);
    expect(t.get(a.id)).toMatchObject({ title: "팀플 회의록", body: "본문\n", version: 1 });
    expect(t.trash()).toEqual([]);
    t.remove(a.id);
    expect(t.purge(a.id)).toBe(true);
    expect(t.restore(a.id)).toBe(false);
    expect(t.trash()).toEqual([]);
  });

  it("keeps earlier versions per sitting and on big cuts, and restores one undoably", () => {
    const t = new NoteStore(":memory:");
    const T = (min: number) => new Date(Date.parse("2026-11-29T09:00:00Z") + min * 60_000);
    const a = t.create({ title: "강의 정리", body: "" }, T(0));
    const save = (body: string, at: number) => {
      const r = t.update(a.id, { title: "강의 정리", body, project: null }, t.get(a.id)!.version, T(at));
      expect(r.ok).toBe(true);
    };
    // typing in the first ten minutes keeps nothing (not one version per keystroke, not the first letters)
    save("1장", 1);
    save("1장 정규화", 2);
    expect(t.versions(a.id)).toEqual([]);
    // coming back after a pause keeps the note as it was before this sitting
    save("1장 정규화\n2장 트랜잭션", 30);
    expect(t.versions(a.id)!.map((v) => [v.reason, t.version(a.id, v.id)!.body])).toEqual([["time", "1장 정규화"]]);
    save("1장 정규화\n2장 트랜잭션\n3장", 31);
    expect(t.versions(a.id)).toHaveLength(1);
    // cutting most of a long note at once keeps what was there, even right after the last version
    const long = "가".repeat(400);
    save(long, 32);
    save("짧게", 33);
    const vs = t.versions(a.id)!;
    expect(vs.map((v) => v.reason)).toEqual(["cut", "time"]);
    expect(t.version(a.id, vs[0].id)!.body).toBe(long);
    expect(vs[0]).toMatchObject({ title: "강의 정리", lines: 1, chars: 400 });

    // restoring saves on top of the version it was based on, and keeps what it replaced
    expect(t.restoreVersion(a.id, vs[0].id, 1, T(34))).toMatchObject({ ok: false });
    const r = t.restoreVersion(a.id, vs[0].id, t.get(a.id)!.version, T(34));
    if (!r.ok) throw new Error("restore failed");
    expect(r.note.body).toBe(long);
    expect(t.version(a.id, r.undo)!.body).toBe("짧게");
    const back = t.restoreVersion(a.id, r.undo, r.note.version, T(35));
    expect(back.ok && back.note.body).toBe("짧게");
    expect(t.restoreVersion(a.id, 999_999, t.get(a.id)!.version)).toMatchObject({ ok: false, missing: true });
    // another note's version id is not this note's
    const b = t.create({ title: "다른 메모" });
    expect(t.version(b.id, vs[0].id)).toBeNull();

    // at most KEEP_VERSIONS, oldest dropped; gone with the note
    for (let i = 0; i < 40; i++) save(`판 ${i}`, 100 + i * 11);
    expect(t.versions(a.id)!.length).toBe(30);
    t.remove(a.id);
    expect(t.versions(a.id)).toBeNull();
    t.purge(a.id);
    expect((t.db.prepare("SELECT count(*) AS n FROM note_versions WHERE note_id = ?").get(a.id) as { n: number }).n).toBe(0);
  });

  it("empties trash older than 30 days, keeping the rest", () => {
    const t = new NoteStore(":memory:");
    const old = t.create({ title: "오래 지운 것" }), fresh = t.create({ title: "어제 지운 것" });
    t.remove(old.id, new Date("2026-10-01T00:00:00Z"));
    t.remove(fresh.id, new Date("2026-11-28T00:00:00Z"));
    expect(t.purgeTrash(new Date("2026-11-29T00:00:00Z"))).toBe(1);
    expect(t.trash().map((x) => x.title)).toEqual(["어제 지운 것"]);
  });

  it("keeps notes with key-like text away from MCP", () => {
    const t = new NoteStore(":memory:");
    const n = t.create({ title: "키", body: "AKIAABCDEFGHIJKLMNOP 배포키워드\n" });
    expect(n.mcp).toBe(false);
    expect(t.search("배포키워드")).toEqual([]);
    expect(() => t.lines(n.id, 1, 1)).toThrow(/secretLike/);
    expect(t.list({ q: "배포키워드" }).length).toBe(1); // still the user's note on the web
  });

  it("keeps the body of a revision Claude read, and drops it with the note", () => {
    const t = new NoteStore(":memory:");
    const n = t.create({ title: "x", body: "하나\n둘\n셋\n" });
    t.keepRead(n.id, n.revision);
    t.update(n.id, { title: "x", body: "끼움\n하나\n둘\n셋\n", project: null }, 1);
    t.keepRead(n.id, n.revision); // no longer the current body: not kept again under that revision
    expect(t.readLines(n.id, n.revision, 2, 3).lines).toEqual([
      { n: 2, text: "둘" },
      { n: 3, text: "셋" },
    ]);
    expect(t.remove(n.id)).toBe(true);
    // in the trash: unreadable, but back with the note when it is restored; gone when it is purged
    expect(() => t.readLines(n.id, n.revision, 1, 1)).toThrow(/보관본/);
    t.restore(n.id);
    expect(t.readLines(n.id, n.revision, 2, 2).lines).toEqual([{ n: 2, text: "둘" }]);
    t.remove(n.id);
    t.purge(n.id);
    expect(t.db.prepare("SELECT COUNT(*) AS c FROM note_reads").get()).toEqual({ c: 0 });
  });

  it("leaves other ReFind data files as they were", () => {
    const dir = join(base, "existing");
    mkdirSync(dir);
    const files = { "projects.json": '{"version":1,"projects":[]}\n', "refind.db": "not touched", "jobs.json": "[]" };
    for (const [f, c] of Object.entries(files)) writeFileSync(join(dir, f), c);
    const log = new AccessLog(join(dir, "mcp-log.db"));
    log.add({ project: "p", docId: "d" + "1".repeat(20), revision: "a".repeat(16), staleAgainst: null, from: 1, to: 2, status: "ok" });
    log.close();
    const before = Object.fromEntries(["projects.json", "refind.db", "jobs.json"].map((f) => [f, sha(join(dir, f))]));
    const t = new NoteStore(join(dir, "notes.db"));
    t.create({ title: "새 메모", body: "본문" });
    t.close();
    for (const [f, h] of Object.entries(before)) expect(sha(join(dir, f)), f).toBe(h);
    const again = new AccessLog(join(dir, "mcp-log.db"));
    expect(again.list().length).toBe(1);
    again.close();
  });
});

// ---- web API + MCP (in process) on one temporary data folder

const dataDir = join(base, "data");
const proj = join(base, "work", "proj-a");
let server: Server;
let url = "";
let notes: NoteStore;
let log: AccessLog;
let index: DocIndex;
let mcp: ReturnType<typeof createMcp>;
/** delay (ms) for PUT answers, to make answers slow on purpose */
let putDelay = 0;
/** number of next PUTs to fail with 503 */
let failPuts = 0;

beforeAll(async () => {
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, "README.md"), "# 프로젝트 A\n\n설명\n");
  await addProject(join(dataDir, "projects.json"), "proj-a", proj, { dataDir });
  notes = new NoteStore(join(dataDir, "notes.db"));
  log = new AccessLog(join(dataDir, "mcp-log.db"));
  index = new DocIndex(join(dataDir, "projects.json"), { dataDir });
  mcp = createMcp(index, log, () => notes);
  const nr = noteRoutes(notes, log, index);
  const pr = projectRoutes(index, log, notes);
  server = createServer(async (req, res) => {
    const u = new URL(req.url || "/", "http://x");
    if (req.method === "PUT" && failPuts > 0) {
      failPuts--;
      req.resume();
      res.writeHead(503, { "content-type": "application/json" }).end('{"error":"잠시 문제"}');
      return;
    }
    if (req.method === "PUT" && putDelay) await new Promise((r) => setTimeout(r, Math.random() * putDelay));
    if (await nr(req, res, u)) return;
    if (await pr(req, res, u)) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async () => {
  await new Promise((r) => server?.close(r));
});

const call = async (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(url + p, { method, headers: body !== undefined ? { "content-type": "application/json", ...headers } : headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: r.status, body: r.status === 204 ? null : ((await r.json()) as any) };
};
const tool = async (name: string, args: unknown) => {
  const r: any = await mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return { isError: !!r.result.isError, body: JSON.parse(r.result.content[0].text) };
};

describe("notes web API", () => {
  it("creates, reads, saves with versions and refuses stale saves", async () => {
    const c = await call("POST", "/api/notes", { title: "API 메모" });
    expect(c.status).toBe(201);
    const id = c.body.id;
    expect((await call("GET", `/api/notes/${id}`)).body).toMatchObject({ title: "API 메모", body: "", version: 1 });
    const s1 = await call("PUT", `/api/notes/${id}`, { title: "API 메모", body: "본문 1", project: null, baseVersion: 1 });
    expect(s1).toMatchObject({ status: 200, body: { version: 2, body: "본문 1" } });
    const stale = await call("PUT", `/api/notes/${id}`, { title: "API 메모", body: "옛 탭의 글", project: null, baseVersion: 1 });
    expect(stale).toMatchObject({ status: 409, body: { current: { version: 2, body: "본문 1" } } });
    expect((await call("PUT", `/api/notes/${id}`, { title: "x", body: "y", project: "proj-a", baseVersion: 2 })).body).toMatchObject({ project: "proj-a", version: 3 });
    expect((await call("PUT", `/api/notes/${id}`, { title: "x", body: "y", project: "nope", baseVersion: 3 })).status).toBe(400);
    expect((await call("GET", `/api/notes?q=y&project=proj-a`)).body.notes.map((n: any) => n.id)).toEqual([id]);
  });

  it("writes only notes made here, and only from this site with JSON", async () => {
    for (const p of ["/api/notes/abc", "/api/notes/d" + "1".repeat(20), "/api/notes/nas:x", "/api/notes/..%2Fx", "/api/notes/n" + "0".repeat(20)]) {
      expect((await call("PUT", p, { title: "", body: "", project: null, baseVersion: 1 })).status, p).toBe(404);
      expect((await call("DELETE", p)).status, p).toBe(404);
    }
    const r = await fetch(url + "/api/notes", { method: "POST", headers: { "content-type": "text/plain" }, body: '{"title":"x"}' });
    expect(r.status).toBe(415);
    expect((await call("POST", "/api/notes", { title: "x" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await call("POST", "/api/notes", { title: "x" }, { "sec-fetch-site": "same-origin" })).status).toBe(201);
    const big = await call("POST", "/api/notes", { body: "a".repeat(1024 * 1024 + 1) });
    expect(big.status).toBe(413);
  });

  it("lists earlier versions and restores one, refusing stale bases and other sites", async () => {
    const id = (await call("POST", "/api/notes", { title: "버전 메모" })).body.id;
    const long = "정리 ".repeat(100);
    await call("PUT", `/api/notes/${id}`, { title: "버전 메모", body: long, project: null, baseVersion: 1 });
    await call("PUT", `/api/notes/${id}`, { title: "버전 메모", body: "실수로 지움", project: null, baseVersion: 2 });
    const list = await call("GET", `/api/notes/${id}/versions`);
    expect(list.status).toBe(200);
    expect(list.body.versions).toHaveLength(1);
    expect(list.body.versions[0]).toMatchObject({ reason: "cut", title: "버전 메모", chars: long.length });
    expect(list.body.versions[0].body).toBeUndefined(); // the list carries no text
    const vid = list.body.versions[0].id;
    expect((await call("GET", `/api/notes/${id}/versions/${vid}`)).body.body).toBe(long);
    expect((await call("POST", `/api/notes/${id}/versions/${vid}/restore`, { baseVersion: 2 })).status).toBe(409);
    expect((await call("POST", `/api/notes/${id}/versions/${vid}/restore`, { baseVersion: 3 }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    const r = await call("POST", `/api/notes/${id}/versions/${vid}/restore`, { baseVersion: 3 });
    expect(r).toMatchObject({ status: 200, body: { note: { body: long, version: 4 } } });
    expect((await call("GET", `/api/notes/${id}/versions/${r.body.undo}`)).body.body).toBe("실수로 지움");
    expect((await call("GET", `/api/notes/${id}/versions/99999999`)).status).toBe(404);
    expect((await call("GET", `/api/notes/nope/versions`)).status).toBe(404);
  });

  it("lists memos citing a source with the paragraph for each citation, not deleted ones", async () => {
    const link = (id: string) => `[강의 · 3쪽](#${new URLSearchParams({ open: id, at: "1-5", rev: "r1", quote: "정규화" })})`;
    const a = (await call("POST", "/api/notes", { title: "인용 메모", body: `내 주장 문단\n\n> 정규화\n> — ${link("nas:7")}\n` })).body;
    const gone = (await call("POST", "/api/notes", { title: "지운 메모", body: `> 정규화\n> — ${link("nas:7")}` })).body;
    await call("POST", "/api/notes", { title: "다른 자료", body: `> x\n> — ${link("nas:70")}` });
    await call("DELETE", `/api/notes/${gone.id}`);
    const r = await call("GET", "/api/notes/citing?item=nas%3A7");
    expect(r.status).toBe(200);
    expect(r.body.notes.map((n: any) => n.id)).toEqual([a.id]);
    expect(r.body.notes[0].cites).toMatchObject([{ line: 1, context: "내 주장 문단", quote: "정규화" }]);
    expect((await call("GET", "/api/notes/citing")).status).toBe(400);
  });

  it("deletes a note", async () => {
    const id = (await call("POST", "/api/notes", { title: "지울 메모" })).body.id;
    expect((await call("DELETE", `/api/notes/${id}`)).status).toBe(204);
    expect((await call("GET", `/api/notes/${id}`)).status).toBe(404);
  });
});

describe("notes through MCP and the read log", () => {
  const KEY = "합성메모키워드";
  let id = "";
  let rev1 = "";
  it("search_docs finds notes next to project files; read_lines returns exact lines and revision", async () => {
    const body = Array.from({ length: 20 }, (_, i) => `메모 줄 ${i + 1}`);
    body[9] = `${KEY} 결정: 큐는 하나로 간다`;
    const n = notes.create({ title: "아키텍처 결정", body: body.join("\n") + "\n", project: "proj-a" });
    id = n.id;
    rev1 = n.revision;
    const s = await tool("search_docs", { query: KEY });
    expect(s.body.results).toEqual([
      expect.objectContaining({ kind: "note", docId: id, project: "proj-a", title: "아키텍처 결정", revision: rev1, lineCount: 20, matches: [{ line: 10, text: body[9] }] }),
    ]);
    // project files keep their exact result shape
    const f = await tool("search_docs", { query: "설명" });
    expect(Object.keys(f.body.results[0]).sort()).toEqual(["docId", "lineCount", "matchedTerms", "matches", "path", "project", "revision", "suggestedRange", "title"]);
    const r = await tool("read_lines", { docId: id, revision: rev1, from: 9, to: 11 });
    expect(r.isError).toBe(false);
    expect(r.body).toMatchObject({ status: "ok", kind: "note", docId: id, revision: rev1, from: 9, to: 11, lineCount: 20 });
    expect(r.body.lines.map((l: any) => l.text)).toEqual(["메모 줄 9", body[9], "메모 줄 11"]);
  });

  it("an edited note answers stale, and the new revision reads the moved line", async () => {
    const cur = notes.get(id)!;
    const body = "새 첫 줄\n새 둘째 줄\n" + cur.body;
    notes.update(id, { title: cur.title, body, project: cur.project }, cur.version);
    const st = await tool("read_lines", { docId: id, revision: rev1, from: 9, to: 11 });
    expect(st).toMatchObject({ isError: true, body: { status: "stale", kind: "note", requestedRevision: rev1 } });
    expect(st.body.lines).toBeUndefined();
    const rev2 = st.body.currentRevision;
    const s = await tool("search_docs", { query: KEY, project: "proj-a" });
    expect(s.body.results[0]).toMatchObject({ docId: id, revision: rev2, matches: [{ line: 12 }] });
    expect((await tool("read_lines", { docId: id, revision: rev2, from: 12, to: 12 })).body.lines[0].text).toContain(KEY);
    expect((await tool("read_lines", { docId: "n" + "0".repeat(20), revision: rev2, from: 1, to: 1 })).isError).toBe(true);
  });

  it("the log keeps ids, revisions and lines only; the web tells the read version from today's lines", async () => {
    const rows = log.list({ docId: id });
    expect(rows.map((r) => [r.status, r.from, r.to, r.project])).toEqual([
      ["ok", 12, 12, "proj-a"],
      ["stale", 9, 11, "proj-a"],
      ["ok", 9, 11, "proj-a"],
    ]);
    for (const f of ["mcp-log.db", "mcp-log.db-wal"]) {
      if (!existsSync(join(dataDir, f))) continue;
      const bytes = readFileSync(join(dataDir, f)).toString("utf8");
      expect(bytes).not.toContain(KEY);
      expect(bytes).not.toContain("아키텍처");
      expect(bytes).not.toContain("메모 줄");
    }
    const reads = (await call("GET", `/api/notes/${id}/reads`)).body;
    expect(reads.map((e: any) => [logState(e), e.snapshot, e.kind])).toEqual([
      ["same", true, "note"],
      ["stale", false, "note"],
      ["changed", true, "note"],
    ]);
    const old = reads[2];
    // what Claude received then, exactly …
    const then = (await call("GET", `/api/notes/${id}/snapshot?rev=${old.revision}&from=${old.from}&to=${old.to}`)).body;
    expect(then.lines.map((l: any) => l.text)).toEqual(["메모 줄 9", `${KEY} 결정: 큐는 하나로 간다`, "메모 줄 11"]);
    // … and the same line numbers today, which now hold other text
    const now = (await call("GET", `/api/docs/${id}/lines?from=9&to=11`)).body;
    expect(now).toMatchObject({ revision: old.currentRevision, path: "메모 · 아키텍처 결정" });
    expect(now.lines.map((l: any) => l.text)).toEqual(["메모 줄 7", "메모 줄 8", "메모 줄 9"]);
    // the project page's log shows note reads of that project too
    const plog = (await call("GET", "/api/mcp/log?project=proj-a")).body;
    expect(plog.filter((e: any) => e.kind === "note").length).toBe(3);
    expect((await call("GET", `/api/notes/${id}/snapshot?rev=zzz&from=1&to=2`)).status).toBe(400);
  });

  it("a deleted note shows as gone in the log, and its kept bodies are dropped", async () => {
    const n = notes.create({ title: "곧 지움", body: "한 줄\n" });
    await tool("read_lines", { docId: n.id, revision: n.revision, from: 1, to: 1 });
    expect(notes.hasRead(n.id, n.revision)).toBe(true);
    expect((await call("DELETE", `/api/notes/${n.id}`)).status).toBe(204);
    const e = (await call("GET", "/api/mcp/log")).body.find((x: any) => x.docId === n.id);
    expect(logState(e)).toBe("gone");
    expect(notes.hasRead(n.id, n.revision)).toBe(false);
  });

  it("finds project documents for Ctrl K, with the line that matched", async () => {
    const r = (await call("GET", "/api/docs/search?q=" + encodeURIComponent("설명"))).body;
    expect(r.docs[0]).toMatchObject({ project: "proj-a", path: "README.md", match: { line: 3 }, from: 1 });
    expect((await call("GET", "/api/docs/search?q=")).body).toEqual({ docs: [] });
  });

  it("restores from the trash through the API, and removes for good only from the trash", async () => {
    const n = notes.create({ title: "되살릴 메모", body: "줄\n" });
    expect((await call("DELETE", `/api/notes/${n.id}?forever=1`)).status).toBe(404); // not in the trash yet
    expect((await call("DELETE", `/api/notes/${n.id}`)).status).toBe(204);
    expect((await call("GET", "/api/notes/trash")).body.notes.map((x: any) => x.id)).toContain(n.id);
    expect((await call("GET", `/api/notes/${n.id}`)).status).toBe(404);
    expect((await call("POST", `/api/notes/${n.id}/restore`, {})).body).toMatchObject({ id: n.id, title: "되살릴 메모" });
    expect((await call("GET", `/api/notes/${n.id}`)).status).toBe(200);
    await call("DELETE", `/api/notes/${n.id}`);
    expect((await call("DELETE", `/api/notes/${n.id}?forever=1`)).status).toBe(204);
    expect((await call("POST", `/api/notes/${n.id}/restore`, {})).status).toBe(404);
  });
});

// ---- browser save queue against the real API

const httpApi: SyncApi = {
  async get(id) {
    const r = await fetch(`${url}/api/notes/${id}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("get " + r.status);
    return r.json();
  },
  async put(id, c, baseVersion) {
    const r = await fetch(`${url}/api/notes/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...c, baseVersion }) });
    const d: any = await r.json();
    if (r.ok) return { ok: true, note: d as Note };
    if (r.status === 409) return { ok: false, current: d.current };
    if (r.status === 404) return { ok: false, current: null };
    throw new Error(d.error || "save " + r.status);
  },
};
const memory = (): DraftStore & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), keys: () => [...m.keys()] };
};
const until = async (f: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe("save queue (NoteSync)", () => {
  it("accepts the server's normalized title without scheduling the same save again", async () => {
    const n = (await call("POST", "/api/notes", {})).body as Note;
    const drafts = memory();
    const s = new NoteSync(n.id, { api: httpApi, drafts });
    await s.load();
    s.edit({ title: "제목\t붙여넣기", body: "내용" });
    await s.flush();
    expect(s.state).toMatchObject({ status: "saved", draft: { title: "제목 붙여넣기", body: "내용" } });
    expect(drafts.m.size).toBe(0);
  });

  it("many quick edits with slow, reordered answers end with the last text saved, never an older one", async () => {
    const n = (await call("POST", "/api/notes", { title: "빠른 편집" })).body as Note;
    putDelay = 40;
    const versions: number[] = [];
    const puts: number[] = [];
    const api: SyncApi = {
      get: httpApi.get,
      put: async (...a) => {
        puts.push(Date.now());
        const r = await httpApi.put(...a);
        if (r.ok) versions.push(r.note.version);
        return r;
      },
    };
    const s = new NoteSync(n.id, { api, drafts: memory(), delay: 3 });
    await s.load();
    let text = "";
    for (let i = 0; i < 60; i++) {
      text += `줄 ${i}\n`;
      s.edit({ body: text });
      if (i % 7 === 0) s.edit({ title: `빠른 편집 ${i}` });
      await new Promise((r) => setTimeout(r, Math.random() * 6));
    }
    await until(() => s.state.status === "saved");
    putDelay = 0;
    const server = (await call("GET", `/api/notes/${n.id}`)).body;
    expect(server.body).toBe(text);
    expect(server.title).toBe("빠른 편집 56");
    expect(s.state.draft!.body).toBe(text);
    expect(versions).toEqual([...versions].sort((a, b) => a - b)); // versions only go up
    expect(new Set(versions).size).toBe(versions.length);
  });

  it("a failed save is kept, retried, and can be retried by hand", async () => {
    const n = (await call("POST", "/api/notes", {})).body as Note;
    const drafts = memory();
    const s = new NoteSync(n.id, { api: httpApi, drafts, delay: 1, retries: [30, 30] });
    await s.load();
    failPuts = 1;
    s.edit({ body: "오프라인 중에 쓴 글" });
    await until(() => s.state.status === "error");
    expect(s.state.error).toBe("잠시 문제");
    expect(JSON.parse(drafts.m.get(`refind-note-draft:${n.id}`)!).body).toBe("오프라인 중에 쓴 글");
    await until(() => s.state.status === "saved"); // automatic retry
    expect(drafts.m.size).toBe(0);
    failPuts = 5;
    s.edit({ body: "두 번째" });
    await until(() => s.state.status === "error");
    failPuts = 0;
    await s.retry();
    expect(s.state.status).toBe("saved");
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("두 번째");
  });

  it("two tabs: the second save is stopped and the user picks which text stays", async () => {
    const n = (await call("POST", "/api/notes", { title: "두 탭" })).body as Note;
    const a = new NoteSync(n.id, { api: httpApi, drafts: memory(), delay: 1 });
    const b = new NoteSync(n.id, { api: httpApi, drafts: memory(), delay: 1 });
    await Promise.all([a.load(), b.load()]);
    a.edit({ body: "A 탭의 글" });
    await a.flush();
    b.edit({ body: "B 탭의 글" });
    await b.flush();
    expect(b.state.status).toBe("conflict");
    expect(b.state.conflict!.body).toBe("A 탭의 글");
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("A 탭의 글"); // nothing overwritten
    b.edit({ body: "B 탭의 글 + 더" }); // typing goes on while the choice is open, nothing is sent
    expect(b.state.status).toBe("conflict");
    await b.keepMine();
    expect(b.state.status).toBe("saved");
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("B 탭의 글 + 더");
    // the other tab, which had nothing unsaved, picks the newer version up when it comes back
    await a.refresh();
    expect(a.state.draft!.body).toBe("B 탭의 글 + 더");
    a.edit({ body: "A가 다시" });
    b.edit({ body: "B도 다시" });
    await a.flush();
    await b.flush();
    b.takeTheirs();
    expect(b.state).toMatchObject({ status: "saved", draft: { body: "A가 다시" } });
  });

  it("a reload restores text that never reached the server", async () => {
    const n = (await call("POST", "/api/notes", { title: "새로고침" })).body as Note;
    const drafts = memory();
    const s1 = new NoteSync(n.id, { api: httpApi, drafts, delay: 10_000 });
    await s1.load();
    s1.edit({ body: "저장 전에 닫힌 글" }); // the page goes away before the save timer fires
    const s2 = new NoteSync(n.id, { api: httpApi, drafts, delay: 1 });
    await s2.load();
    expect(s2.state).toMatchObject({ restored: true, draft: { body: "저장 전에 닫힌 글" } });
    await until(() => s2.state.status === "saved");
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("저장 전에 닫힌 글");
    // unsaved text from before a reload, while the note changed elsewhere: shown as a conflict, not applied over it
    const s3 = new NoteSync(n.id, { api: httpApi, drafts, delay: 10_000 });
    await s3.load();
    s3.edit({ body: "로컬 수정" });
    await call("PUT", `/api/notes/${n.id}`, { title: "새로고침", body: "다른 기기 수정", project: null, baseVersion: s3.state.note!.version });
    const s4 = new NoteSync(n.id, { api: httpApi, drafts, delay: 1 });
    await s4.load();
    expect(s4.state).toMatchObject({ status: "conflict", restored: true, draft: { body: "로컬 수정" }, conflict: { body: "다른 기기 수정" } });
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("다른 기기 수정");
  });

  it("another tab's save never clears this tab's unsaved text; a closed tab's text is offered, not lost", async () => {
    const n = (await call("POST", "/api/notes", { title: "두 탭 초안", body: "처음" })).body as Note;
    const drafts = memory(); // one browser profile: the tabs share localStorage
    const live = new Set(["tabaaaa1", "tabbbbb2", "tabccccc"]);
    const tab = (id: string) => ({ id, alive: (x: string) => live.has(x) });
    const keep = async (id: string) => void (await call("POST", `/api/notes/${id}/versions`, {}));
    const a = new NoteSync(n.id, { api: httpApi, drafts, delay: 1, retries: [60_000], tab: tab("tabaaaa1"), keepVersion: keep });
    const b = new NoteSync(n.id, { api: httpApi, drafts, delay: 1, tab: tab("tabbbbb2"), keepVersion: keep });
    await Promise.all([a.load(), b.load()]);
    failPuts = 1;
    a.edit({ body: "A-unsaved" });
    await until(() => a.state.status === "error");
    b.edit({ body: "B-saved" });
    await b.flush();
    expect(b.state.status).toBe("saved");
    // B's confirmed save cleared only B's copy
    expect(JSON.parse(drafts.m.get(`refind-note-draft:${n.id}:tabaaaa1`)!).body).toBe("A-unsaved");
    expect([...drafts.m.keys()]).toEqual([`refind-note-draft:${n.id}:tabaaaa1`]);
    // a tab still open is not offered to others (it shows its own text and will meet the conflict itself)
    await b.refresh();
    expect(b.state.others).toEqual([]);
    // A is closed; the memo opened again shows the saved text and offers A's
    live.delete("tabaaaa1");
    const c = new NoteSync(n.id, { api: httpApi, drafts, delay: 1, tab: tab("tabccccc"), keepVersion: keep });
    await c.load();
    expect(c.state.draft!.body).toBe("B-saved");
    expect(c.state.others).toMatchObject([{ body: "A-unsaved", stale: true }]);
    await c.takeOther(c.state.others[0].key);
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("A-unsaved");
    expect(c.state.others).toEqual([]);
    expect(drafts.m.has(`refind-note-draft:${n.id}:tabaaaa1`)).toBe(false);
    // what it replaced is an earlier version
    const vs = (await call("GET", `/api/notes/${n.id}/versions`)).body.versions;
    expect(vs[0].reason).toBe("replace");
    expect((await call("GET", `/api/notes/${n.id}/versions/${vs[0].id}`)).body.body).toBe("B-saved");
    // dropping one removes it; a copy equal to the note is cleared silently
    drafts.m.set(`refind-note-draft:${n.id}:gone0001`, JSON.stringify({ title: "두 탭 초안", body: "버릴 글", project: null, base: 1, at: new Date().toISOString() }));
    drafts.m.set(`refind-note-draft:${n.id}:gone0002`, JSON.stringify({ title: "두 탭 초안", body: "A-unsaved", project: null, base: 1, at: new Date().toISOString() }));
    await c.refresh();
    expect(c.state.others.map((o) => o.body)).toEqual(["버릴 글"]);
    expect(drafts.m.has(`refind-note-draft:${n.id}:gone0002`)).toBe(false);
    c.dropOther(c.state.others[0].key);
    expect(c.state.others).toEqual([]);
    expect(drafts.m.has(`refind-note-draft:${n.id}:gone0001`)).toBe(false);
  });

  it("text a closed tab (or the old shared key) left on the current version comes back by itself", async () => {
    const n = (await call("POST", "/api/notes", { title: "닫힌 탭" })).body as Note;
    const drafts = memory();
    drafts.m.set(`refind-note-draft:${n.id}`, JSON.stringify({ title: "닫힌 탭", body: "예전 방식으로 남은 글", project: null, base: 1, at: new Date().toISOString() }));
    const s = new NoteSync(n.id, { api: httpApi, drafts, delay: 1, tab: { id: "tabnew01", alive: () => false } });
    await s.load();
    expect(s.state).toMatchObject({ restored: true, draft: { body: "예전 방식으로 남은 글" }, others: [] });
    await until(() => s.state.status === "saved");
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("예전 방식으로 남은 글");
    expect(drafts.m.size).toBe(0);
  });

  it("a late refresh answer never replaces text typed meanwhile", async () => {
    const n = (await call("POST", "/api/notes", { title: "늦은 응답" })).body as Note;
    let release!: () => void;
    const slowGet: SyncApi = {
      get: async (id) => {
        const r = await httpApi.get(id);
        await new Promise<void>((res) => (release = res));
        return r;
      },
      put: httpApi.put,
    };
    const s = new NoteSync(n.id, { api: { ...httpApi }, drafts: memory(), delay: 10_000 });
    await s.load();
    // another device saves; then this tab starts a refresh whose answer is held back
    await call("PUT", `/api/notes/${n.id}`, { title: "늦은 응답", body: "다른 곳", project: null, baseVersion: 1 });
    (s as any).deps.api = slowGet;
    const pending = s.refresh();
    await until(() => !!release);
    s.edit({ body: "지금 치는 글" });
    release();
    await pending;
    expect(s.state.draft!.body).toBe("지금 치는 글");
  });

  it("keeps remembered cursor separate per browser tab", async () => {
    const n = (await call("POST", "/api/notes", { body: "첫 줄\n둘째 줄" })).body as Note;
    const drafts = memory();
    const a = new NoteSync(n.id, { api: httpApi, drafts, tab: { id: "tabcur01", alive: () => true } });
    const b = new NoteSync(n.id, { api: httpApi, drafts, tab: { id: "tabcur02", alive: () => true } });
    a.rememberCursor(2);
    b.rememberCursor(6);
    expect(a.cursor).toBe(2);
    expect(b.cursor).toBe(6);
  });

  it("inserts evidence at the remembered cursor without dropping either side", async () => {
    const n = (await call("POST", "/api/notes", {body: "위아래"})).body as Note;
    const drafts = memory();
    const first = new NoteSync(n.id, {api: httpApi, drafts});
    first.rememberCursor(1);
    const reopened = new NoteSync(n.id, {api: httpApi, drafts});
    await reopened.append("> 근거", true);
    // the sentence being written is not cut in two: the quote goes after its line, the caret stays in it
    expect(reopened.state.draft?.body).toBe("위아래\n\n> 근거\n");
    expect(reopened.cursor).toBe(1);
  });

  it("puts evidence after the current line, with blank lines so the next paragraph stays out of the quote", async () => {
    const n = (await call("POST", "/api/notes", {body: "첫 문장 쓰는 중\n다음 단락"})).body as Note;
    const s = new NoteSync(n.id, {api: httpApi, drafts: memory()});
    s.rememberCursor(4);
    await s.append("> 근거\n> — [문서 · 4쪽](#open=a)", true);
    expect(s.state.draft?.body).toBe("첫 문장 쓰는 중\n\n> 근거\n> — [문서 · 4쪽](#open=a)\n\n다음 단락");
    expect(s.cursor).toBe(4);
    s.rememberCursor(s.state.draft!.body.length);
    await s.append("> 둘째", true);
    expect(s.state.draft?.body.endsWith("다음 단락\n\n> 둘째\n")).toBe(true);
  });

  it("adopt never drops typing made while a restore/undo request was in flight", async () => {
    const n = (await call("POST", "/api/notes", { title: "복원 경합", body: "초기" })).body as Note;
    const drafts = memory();
    const s = new NoteSync(n.id, { api: httpApi, drafts, delay: 10_000, tab: { id: "tabrest1", alive: () => true } });
    await s.load();
    const gen = s.editGeneration;
    // server restores an earlier version (v2), while the user types locally before the response arrives
    const restored = (await call("PUT", `/api/notes/${n.id}`, { title: "복원 경합", body: "복원된 본문", project: null, baseVersion: 1 })).body as Note;
    s.edit({ body: "초기 + NEW_TYPING" });
    const applied = s.adopt(restored, gen);
    expect(applied).toBe(false);
    expect(s.state.status).toBe("conflict");
    expect(s.state.draft?.body).toBe("초기 + NEW_TYPING");
    expect(s.state.conflict?.body).toBe("복원된 본문");
    expect(JSON.parse(drafts.m.get(`refind-note-draft:${n.id}:tabrest1`)!).body).toBe("초기 + NEW_TYPING");
    // user chooses to keep their typing -> saved cleanly on top of restored version
    await s.keepMine();
    expect(s.state.status).toBe("saved");
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("초기 + NEW_TYPING");
    // if no local edits happened in flight, adopt applies directly
    const gen2 = s.editGeneration;
    const v4 = (await call("PUT", `/api/notes/${n.id}`, { title: "복원 경합", body: "정상 복원", project: null, baseVersion: s.state.note!.version })).body as Note;
    expect(s.adopt(v4, gen2)).toBe(true);
    expect(s.state.status).toBe("saved");
    expect(s.state.draft?.body).toBe("정상 복원");
  });

  it("suggests a title only when appending to an empty memo, preserving an intentionally cleared title (B4)", async () => {
    const empty = (await call("POST", "/api/notes", { title: "", body: "" })).body as Note;
    const s1 = new NoteSync(empty.id, { api: httpApi, drafts: memory(), delay: 1 });
    await s1.append("> 인용 문장\n> — [강의노트 · 2쪽](#open=abc&at=1-5&rev=r1)");
    expect(s1.state.draft?.title).toBe("강의노트 메모");

    const written = (await call("POST", "/api/notes", { title: "원래 제목", body: "이미 쓴 본문" })).body as Note;
    const s2 = new NoteSync(written.id, { api: httpApi, drafts: memory(), delay: 1 });
    await s2.load();
    s2.edit({ title: "" });
    await s2.flush();
    await s2.append("> 추가 인용\n> — [강의노트 · 3쪽](#open=abc&at=6-10&rev=r1)");
    expect(s2.state.draft?.title).toBe("");
    expect((await call("GET", `/api/notes/${written.id}`)).body.title).toBe("");
  });

  it("appending evidence goes through the same queue as typing", async () => {
    const n = (await call("POST", "/api/notes", { title: "근거" })).body as Note;
    const all = new NoteSyncs({ api: httpApi, drafts: memory(), delay: 1 });
    const s = all.get(n.id);
    await s.load();
    s.edit({ body: "타이핑 중" });
    await all.get(n.id).append("> 인용\n> — [문서 · 3쪽](#open=abc&at=1-3&rev=kk%3A1)");
    await until(() => s.state.status === "saved");
    expect((await call("GET", `/api/notes/${n.id}`)).body.body).toBe("타이핑 중\n\n> 인용\n> — [문서 · 3쪽](#open=abc&at=1-3&rev=kk%3A1)\n");
  });
});

describe("suggestTitle", () => {
  it("takes the first written line, without its Markdown marks", () => {
    expect(suggestTitle("\n## 정규화 정리\n본문")).toBe("정규화 정리");
    expect(suggestTitle("- [ ] **과제** 내기")).toBe("과제 내기");
  });
  it("cuts a long line", () => {
    expect(suggestTitle("가".repeat(60))).toBe("가".repeat(39) + "…");
  });
  it("else names the quoted source", () => {
    expect(suggestTitle("", "> 문장\n> — [07주차_가설_검정.md · 4줄](#open=x)")).toBe("07주차_가설_검정 메모");
    expect(suggestTitle("  \n", "> 문장\n> — [브랜드 자산 · 3쪽](#open=x)")).toBe("브랜드 자산 메모");
  });
  it("is empty with nothing to go by", () => {
    expect(suggestTitle("", "")).toBe("");
  });
});

it("organizes notes in persistent folders independently of project and editing versions", () => {
  const db = join(base, "folders", "notes.db");
  const s = new NoteStore(db);
  const folder = s.createFolder(" 팀 회의 ");
  const n = s.create({title:"회의",body:"내용",project:"team"},new Date(),folder.id);
  expect(s.list().find((it) => it.id === n.id)?.folderId).toBe(folder.id);
  expect(() => s.createFolder("팀 회의")).toThrow();
  const other = s.createFolder("초안");
  s.moveToFolder(n.id,other.id);
  expect(s.get(n.id)).toMatchObject({folderId:other.id,project:n.project,version:n.version});
  s.renameFolder(other.id,"완료");
  s.close();
  const reopened = new NoteStore(db);
  expect(reopened.folders().find((row) => row.id === other.id)?.name).toBe("완료");
  reopened.deleteFolder(other.id);
  expect(reopened.get(n.id)?.folderId).toBeUndefined();
  expect(reopened.get(n.id)?.body).toBe("내용");
  reopened.close();
});
