// The real ReFind server process (compiled like `npm run build`), started in a temporary folder against a
// stand-in Karakeep that holds one synthetic text document. Checks that notes are wired into the server next to
// the existing routes, and the evidence flow: a place picked in a document goes into a note, the document is
// revised, and the link is checked against the new text. No .env.local, NAS, real Karakeep or credentials are used.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkEvidence, evidenceMarkdown, findEvidence } from "../shared/evidence.ts";
import { locate } from "../shared/locate.ts";

const base = mkdtempSync(join(tmpdir(), "rf-server-notes-"));
const out = join(base, "build");
const cwd = join(base, "app");
const dataDir = join(base, "data");
const QUOTE = "배포 전에 마이그레이션 스크립트를 반드시 건조 실행(dry-run)한다.";
const EDITED = "롤백 절차는 운영 문서 4절을 따른다.";
const BODY_MARK = "본문에만있는표식";
const v1 = ["# 배포 체크리스트", "", "1. 변경 로그를 확인한다.", `2. ${QUOTE}`, `3. ${EDITED}`, ""].join("\n");
const v2 = ["# 배포 체크리스트 (개정)", "", "0. 새로 추가된 사전 점검 단계.", "1. 변경 로그를 확인한다.", `2. ${QUOTE}`, "3. 롤백 절차는 운영 문서 5절을 따른다.", ""].join("\n");
let text = v1;
let modifiedAt = "2026-11-20T09:00:00.000Z";
const bk = () => ({ id: "bk_e2e_1", title: "배포 체크리스트", createdAt: "2026-11-20T09:00:00.000Z", modifiedAt, tags: [], assets: [], content: { type: "text", text } });

const editable = new Map(["md", "txt"].map((ext) => [`editable_${ext}`, {
  ...bk(), id: `editable_${ext}`, title: `공유 문서.${ext}`, content: { type: "text", text: "원래 본문\n" },
}]));

let fake: Server;
let proc: ChildProcessWithoutNullStreams;
let url = "";
let output = "";

const freePort = () =>
  new Promise<number>((r) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as any).port;
      s.close(() => r(p));
    });
  });

beforeAll(async () => {
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.server.json", "--outDir", out], { stdio: "pipe" });
  mkdirSync(join(cwd, "dist"), { recursive: true });
  writeFileSync(join(cwd, "dist", "index.html"), "<!doctype html><title>ReFind</title>");
  fake = createServer(async (req, res) => {
    const u = new URL(req.url || "/", "http://x");
    const json = (c: number, b: unknown) => (res.writeHead(c, { "content-type": "application/json" }), res.end(JSON.stringify(b)));
    if (u.pathname === "/api/v1/users/me") return json(200, { id: "u" });
    // a common word over a large library: 230 hits, 100 per page
    if (u.pathname === "/api/v1/bookmarks/search" && u.searchParams.get("q") === "대량단어") {
      const from = Number(u.searchParams.get("cursor") || 0);
      const limit = Number(u.searchParams.get("limit") || 100);
      const page = Array.from({ length: Math.min(limit, 230 - from) }, (_, i) => ({ ...bk(), id: `bk_many_${from + i}`, title: `대량 문서 ${from + i}`, content: { type: "text", text: "대량단어가 들어 있는 글" } }));
      return json(200, { bookmarks: page, nextCursor: from + limit < 230 ? String(from + limit) : null });
    }
    if (u.pathname === "/api/v1/bookmarks/search") return json(200, { bookmarks: text.includes(u.searchParams.get("q") || "\0") ? [bk()] : [], nextCursor: null });
    if (u.pathname === "/api/v1/bookmarks") return json(200, { bookmarks: [bk()], nextCursor: null });
    if (u.pathname === "/api/v1/bookmarks/bk_e2e_1") return json(200, bk());
    if (u.pathname === "/api/v1/bookmarks/editable_md" || u.pathname === "/api/v1/bookmarks/editable_txt") {
      const id = u.pathname.split("/").at(-1)!;
      const doc = editable.get(id)!;
      if (req.method === "PATCH") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const fields = JSON.parse(body);
        if (typeof fields.text !== "string" || Object.keys(fields).length !== 1) return json(400, { error: "expected only text" });
        doc.content.text = fields.text;
        doc.modifiedAt = "2026-11-20T10:00:00.000Z";
      }
      return json(200, doc);
    }
    const many = u.pathname.match(/^\/api\/v1\/bookmarks\/bk_many_(\d+)$/);
    if (many) return json(200, { ...bk(), id: `bk_many_${many[1]}`, title: `대량 문서 ${many[1]}`, content: { type: "text", text: "대량단어가 들어 있는 글" } });
    json(404, { error: "not found" });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  const port = await freePort();
  proc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(out, "server", "index.js")], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: base,
      NODE_ENV: "production",
      PORT: String(port),
      KARAKEEP_URL: `http://127.0.0.1:${(fake.address() as any).port}`,
      KARAKEEP_API_KEY: "test-only-dummy",
      REFIND_DATA_DIR: dataDir,
    },
  });
  proc.stdout.setEncoding("utf8");
  proc.stderr.setEncoding("utf8");
  await new Promise<void>((ok, fail) => {
    const t = setTimeout(() => fail(new Error("server did not start: " + output)), 20_000);
    const on = (c: string) => {
      output += c;
      if (output.includes("ReFind server http")) {
        clearTimeout(t);
        ok();
      }
    };
    proc.stdout.on("data", on);
    proc.stderr.on("data", (c: string) => (output += c));
  });
  url = `http://127.0.0.1:${port}`;
}, 120_000);

afterAll(async () => {
  proc?.kill();
  await new Promise((r) => fake?.close(r));
});

const call = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(url + p, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return { status: r.status, body: t && r.headers.get("content-type")?.includes("json") ? JSON.parse(t) : t };
};

describe("ReFind server with notes", () => {
  let noteId = "";
  it("keeps the existing entry points and adds the notes API", async () => {
    expect((await call("GET", "/")).body).toContain("<title>ReFind</title>");
    expect((await call("GET", "/api/health")).body).toMatchObject({ karakeep: true });
    expect((await call("GET", "/api/items?q=")).body.map((i: any) => i.id)).toEqual(["bk_e2e_1"]);
    // words that are in the text but not side by side: Ctrl K finds it the way the full results do
    expect((await call("GET", "/api/items?q=" + encodeURIComponent("롤백 마이그레이션"))).body.map((i: any) => i.id)).toEqual(["bk_e2e_1"]);
    expect((await call("GET", "/api/projects")).body).toMatchObject({ configured: false });
    expect((await call("GET", "/api/notes")).body).toEqual({ notes: [] });
    const n = await call("POST", "/api/notes", { title: "배포 메모" });
    expect(n.status).toBe(201);
    noteId = n.body.id;
    // write routes only take note ids: a Karakeep id or a NAS id is not a note
    expect((await call("PUT", "/api/notes/bk_e2e_1", { title: "", body: "", project: null, baseVersion: 1 })).status).toBe(404);
    expect((await call("DELETE", "/api/notes/nas:abc")).status).toBe(404);
  });

  it("pages library search results and applies document types", async () => {
    const term = encodeURIComponent("대량단어");
    const first = await call("GET", `/api/library?q=${term}&kind=text`);
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(25);
    expect(first.body.items[0].id).toBe("bk_many_0");
    const next = await call("GET", `/api/library?q=${term}&kind=text&cursor=${first.body.next}`);
    expect(next.body.items[0].id).toBe("bk_many_25");
    const pdfs = await call("GET", `/api/library?q=${term}&kind=pdf`);
    expect(pdfs.body.items).toEqual([]);
    expect(pdfs.body.next).toBe("150");
  });

  it("edits only stored Markdown and text files and refuses stale writes", async () => {
    for (const ext of ["md", "txt"]) {
      const route = `/api/text/editable_${ext}`;
      const { revision } = (await call("GET", route)).body;
      const update = { text: "# 새 본문\n\n한글  ", revision };
      expect((await call("PUT", route, update)).status).toBe(200);
      expect((await call("PUT", route, { ...update, text: "오래된 편집" })).status).toBe(409);
      expect((await call("GET", route)).body.text).toBe(update.text);
    }
    const write = { text: "수정", revision: "kk:2026-11-20T09:00:00.000Z" };
    expect((await call("PUT", "/api/text/bk_e2e_1", write)).status).toBe(403);
    expect((await call("PUT", "/api/text/nas:original", write)).status).toBe(403);
  });

  it("a place from a document goes into a note, and comes back checked after the document is revised", async () => {
    const t1 = (await call("GET", "/api/text/bk_e2e_1")).body;
    expect(t1.revision).toBe("kk:2026-11-20T09:00:00.000Z");
    const hit = locate(t1.text, QUOTE).hits[0];
    const hit2 = locate(t1.text, EDITED).hits[0];
    const body = `릴리스 전에 확인할 것 ${BODY_MARK}\n\n${evidenceMarkdown({ itemId: "bk_e2e_1", title: "배포 체크리스트", revision: t1.revision, hit })}\n\n${evidenceMarkdown({ itemId: "bk_e2e_1", title: "배포 체크리스트", revision: t1.revision, hit: hit2 })}\n`;
    const saved = await call("PUT", `/api/notes/${noteId}`, { title: "배포 메모", body, project: null, baseVersion: 1 });
    expect(saved.status).toBe(200);
    // reopened from search by a body word; the links are found again in the saved body
    expect((await call("GET", `/api/notes?q=${encodeURIComponent(BODY_MARK)}`)).body.notes.map((x: any) => x.id)).toEqual([noteId]);
    const reread = (await call("GET", `/api/notes/${noteId}`)).body;
    const [e1, e2] = findEvidence(reread.body, url);
    expect(e1).toMatchObject({ itemId: "bk_e2e_1", start: hit.start, end: hit.end, quote: QUOTE, revision: t1.revision });
    expect(checkEvidence(t1.text, t1.revision, e1)).toMatchObject({ status: "same", hit: { line: 4 } });

    // the original is revised: a line inserted above, the second quoted sentence edited
    text = v2;
    modifiedAt = "2026-11-25T09:00:00.000Z";
    const t2 = (await call("GET", "/api/text/bk_e2e_1")).body;
    expect(t2.revision).not.toBe(t1.revision);
    const c1 = checkEvidence(t2.text, t2.revision, e1);
    expect(c1).toMatchObject({ status: "found", samePlace: false, hit: { line: 5 } });
    if (c1.status === "found") expect(t2.text.slice(c1.hit.start, c1.hit.end)).toBe(QUOTE);
    // the old range would now cover other words; the edited sentence is reported missing instead of painted
    expect(t2.text.slice(e2.start, e2.end)).not.toBe(EDITED);
    expect(checkEvidence(t2.text, t2.revision, e2)).toEqual({ status: "gone" });
  });

  it("a word matching more than one page shows 50 files and says there are more", async () => {
    const r = await fetch(url + "/api/items?q=" + encodeURIComponent("대량단어"));
    expect((await r.json()).length).toBe(50);
    expect(r.headers.get("x-refind-more")).toBe("1");
    const a = (await call("GET", "/api/ask?q=" + encodeURIComponent("대량단어"))).body;
    expect(a.items).toHaveLength(50);
    expect(a.evidence).toHaveLength(8);
    expect(a.more).toBe(true);
  });

  it("day-activity returns an old day's memo even with 501+ newer memos and respects midnight boundaries (C7)", async () => {
    const oldNote = (await call("POST", "/api/notes", { title: "아주 오래된 날 메모", body: "1월 15일 자정 직후" })).body;
    const prevEnd = (await call("POST", "/api/notes", { title: "전날 23:59:59 메모", body: "경계 직전" })).body;
    const nextStart = (await call("POST", "/api/notes", { title: "다음날 00:00:00 메모", body: "경계 직후" })).body;
    const db = new DatabaseSync(join(dataDir, "notes.db"));
    const dayStart = new Date("2026-01-15T00:00").getTime();
    const setTime = db.prepare("UPDATE notes SET created_at = ?, updated_at = ? WHERE id = ?");
    const iso = (ms: number) => new Date(ms).toISOString();
    setTime.run(iso(dayStart), iso(dayStart), oldNote.id);
    setTime.run(iso(dayStart - 1), iso(dayStart - 1), prevEnd.id);
    setTime.run(iso(dayStart + 86_400_000), iso(dayStart + 86_400_000), nextStart.id);
    // insert 505 newer notes directly so total exceeds the 500-row list() cap
    const ins = db.prepare("INSERT INTO notes (id, title, body, project, created_at, updated_at, version, revision) VALUES (?, ?, ?, NULL, ?, ?, 1, ?)");
    const nowIso = new Date().toISOString();
    db.exec("BEGIN");
    for (let i = 0; i < 505; i++) {
      const id = "nc7" + i.toString(16).padStart(18, "0");
      ins.run(id, `대량 메모 ${i}`, `내용 ${i}`, nowIso, nowIso, "rev" + i);
    }
    db.exec("COMMIT");
    db.close();

    const got = await call("GET", "/api/day-activity?day=2026-01-15");
    expect(got.status).toBe(200);
    expect(got.body.notes.map((n: any) => n.id)).toEqual([oldNote.id]);
    expect((await call("GET", "/api/day-activity?day=2026-01-14")).body.notes.map((n: any) => n.id)).toEqual([prevEnd.id]);
    expect((await call("GET", "/api/day-activity?day=2026-01-16")).body.notes.map((n: any) => n.id)).toEqual([nextStart.id]);
  });

  it("writes only to its temporary data folder and never prints note text", () => {
    expect(existsSync(join(dataDir, "notes.db"))).toBe(true);
    expect(existsSync(join(dataDir, "refind.db"))).toBe(true); // the store and NAS index follow REFIND_DATA_DIR too
    expect(existsSync(join(cwd, "server", "data", "refind.db"))).toBe(false);
    expect(output).not.toContain(BODY_MARK);
    expect(output).not.toContain(QUOTE);
  });
});
