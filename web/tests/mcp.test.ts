// End to end with synthetic Markdown: a real stdio MCP process (compiled server, its own data folder)
// is searched and read like Claude Code would, then the web API shows those reads next to today's files.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOG_STATE_TEXT, logState, type LogView } from "../shared/projects.ts";
import { AccessLog } from "../server/mcplog.ts";
import { addProject, DocIndex } from "../server/projects.ts";
import { projectRoutes } from "../server/projectsapi.ts";
import { NoteStore } from "../server/notes.ts";

const KEYWORD = "해파리무늬배포절차"; // appears in a document and in the query, must never reach the log
const SECRET_LINE = "본문표식-줄내용-로그금지";

const base = mkdtempSync(join(tmpdir(), "rf-mcp-"));
const out = join(base, "build");
const dataDir = join(base, "data");
const proj = join(base, "work", "synth-project");
const guide = join(proj, "docs", "guide.md");
const readme = join(proj, "README.md");
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

function guideText(shift: number) {
  const lines = Array.from({ length: 300 }, (_, i) => `줄 ${i + 1} 일반 내용`);
  lines[0] = "# 배포 가이드";
  lines[149] = `${KEYWORD} 는 150번째 줄에 있다 ${SECRET_LINE}`;
  return [...Array.from({ length: shift }, (_, i) => `새로 끼운 줄 ${i + 1}`), ...lines].join("\n") + "\n";
}

class Client {
  private buf = "";
  private waiting = new Map<number, (m: any) => void>();
  private next = 1;
  stray: string[] = [];
  private p: ChildProcessWithoutNullStreams;
  constructor(p: ChildProcessWithoutNullStreams) {
    this.p = p;
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (c: string) => {
      this.buf += c;
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        let m: any;
        try {
          m = JSON.parse(line);
        } catch {
          this.stray.push(line);
          continue;
        }
        const w = this.waiting.get(m.id);
        if (w) {
          this.waiting.delete(m.id);
          w(m);
        } else this.stray.push(line);
      }
    });
  }
  raw(line: string, id: number | null) {
    return new Promise<any>((res) => {
      if (id !== null) this.waiting.set(id, res);
      this.p.stdin.write(line + "\n");
      if (id === null) res(null);
    });
  }
  req(method: string, params?: unknown) {
    const id = this.next++;
    return this.raw(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }), id);
  }
  notify(method: string) {
    this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
  }
  async call(name: string, args: unknown) {
    const r = await this.req("tools/call", { name, arguments: args });
    return { isError: !!r.result?.isError, body: r.result ? JSON.parse(r.result.content[0].text) : null, rpc: r };
  }
}

let proc: ChildProcessWithoutNullStreams;
let client: Client;
let web: Server;
let url: string;
let readmeBefore: { sha: string; mode: number; mtimeMs: number };

beforeAll(async () => {
  // the same compile step as `npm run build`, into a temporary folder
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.server.json", "--outDir", out], { stdio: "pipe" });
  mkdirSync(join(proj, "docs"), { recursive: true });
  writeFileSync(readme, "# 합성 프로젝트\n\n합성 Markdown으로 만든 테스트 프로젝트.\n\n## 할 일\n- [ ] 첫 할 일\n");
  writeFileSync(guide, guideText(0));
  writeFileSync(join(proj, ".private-notes.md"), `# hidden ${KEYWORD}`);
  writeFileSync(join(proj, "credentials.md"), `# creds ${KEYWORD}`);
  mkdirSync(join(base, "outside"));
  writeFileSync(join(base, "outside", "o.md"), `# outside ${KEYWORD}`);
  symlinkSync(join(base, "outside", "o.md"), join(proj, "linked.md"));
  chmodSync(readme, 0o640);
  const st = statSync(readme);
  readmeBefore = { sha: sha(readme), mode: st.mode, mtimeMs: st.mtimeMs };
  await addProject(join(dataDir, "projects.json"), "synth", proj, { dataDir });

  proc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(out, "server", "mcp.js")], {
    cwd: base, // Claude Code starts it from some other folder
    env: { PATH: process.env.PATH, HOME: process.env.HOME, REFIND_DATA_DIR: dataDir },
  });
  client = new Client(proc);

  const routes = projectRoutes(new DocIndex(join(dataDir, "projects.json"), { dataDir }), new AccessLog(join(dataDir, "mcp-log.db")));
  web = createServer((req, res) => {
    const u = new URL(req.url || "/", "http://x");
    void routes(req, res, u).then((done) => {
      if (!done) res.writeHead(404).end();
    });
  });
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(web.address() as any).port}`;
}, 120_000);

afterAll(async () => {
  proc?.stdin.end();
  proc?.kill();
  await new Promise((r) => web?.close(r));
});

const get = async (p: string) => {
  const r = await fetch(url + p);
  return { status: r.status, body: (await r.json()) as any };
};

describe("stdio MCP server + web read log", () => {
  let docId = "";
  let rev1 = "";
  let rev2 = "";

  it("initializes and lists exactly the two tools", async () => {
    const init = await client.req("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    expect(init.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "refind-docs" } });
    client.notify("notifications/initialized");
    expect((await client.req("ping")).result).toEqual({});
    const old = await client.req("initialize", { protocolVersion: "1999-01-01", capabilities: {} });
    expect(old.result.protocolVersion).toBe("2025-06-18");
    const list = await client.req("tools/list");
    expect(list.result.tools.map((t: any) => t.name)).toEqual(["search_docs", "read_lines"]);
  });

  it("searches, then reads only the needed lines", async () => {
    const s = await client.call("search_docs", { query: KEYWORD });
    expect(s.isError).toBe(false);
    expect(s.body.results.map((r: any) => r.path)).toEqual(["docs/guide.md"]); // not hidden, credentials or linked files
    const hit = s.body.results[0];
    expect(hit.matches[0].line).toBe(150);
    docId = hit.docId;
    rev1 = hit.revision;
    const r = await client.call("read_lines", { docId, revision: rev1, from: 149, to: 151 });
    expect(r.isError).toBe(false);
    expect(r.body).toMatchObject({ status: "ok", path: "docs/guide.md", from: 149, to: 151, revision: rev1, lineCount: 300 });
    expect(r.body.lines.map((l: any) => l.text)).toEqual(["줄 149 일반 내용", `${KEYWORD} 는 150번째 줄에 있다 ${SECRET_LINE}`, "줄 151 일반 내용"]);
  });

  it("limits ranges and rejects bad arguments without logging them", async () => {
    const big = await client.call("read_lines", { docId, revision: rev1, from: 1, to: 1000 });
    expect(big.body).toMatchObject({ status: "ok", from: 1, to: 200, clamped: true, nextFrom: 201 });
    for (const args of [
      { docId, revision: rev1, from: 0, to: 3 },
      { docId, revision: rev1, from: 5, to: 4 },
      { docId, revision: rev1, from: "1", to: 3 },
      { docId, revision: rev1, from: 301, to: 302 },
      { docId: "../../etc/passwd", revision: rev1, from: 1, to: 1 },
      { docId: "d" + "0".repeat(20), revision: rev1, from: 1, to: 1 },
      { docId, revision: "../x", from: 1, to: 1 },
      { docId, from: 1, to: 1 },
      { docId, revision: rev1, from: 1, to: 1, path: "/etc/passwd" },
    ]) {
      const r = await client.call("read_lines", args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(r.body.lines).toBeUndefined();
    }
    expect((await client.call("search_docs", { query: "" })).isError).toBe(true);
    expect((await client.req("tools/call", { name: "write_file", arguments: {} })).error.code).toBe(-32602);
    expect((await client.req("resources/list")).error.code).toBe(-32601);
    expect((await client.raw("{not json", null)) ?? null).toBeNull();
  });

  it("answers stale when the document changed after the search", async () => {
    writeFileSync(guide, guideText(3)); // three lines inserted: line 150 now holds different text
    const r = await client.call("read_lines", { docId, revision: rev1, from: 149, to: 151 });
    expect(r.isError).toBe(true);
    expect(r.body).toMatchObject({ status: "stale", requestedRevision: rev1 });
    expect(r.body.lines).toBeUndefined();
    rev2 = r.body.currentRevision;
    expect(rev2).not.toBe(rev1);
    const s = await client.call("search_docs", { query: KEYWORD, project: "synth" });
    expect(s.body.results[0]).toMatchObject({ docId, revision: rev2, matches: [{ line: 153 }] });
    const ok = await client.call("read_lines", { docId, revision: rev2, from: 153, to: 153 });
    expect(ok.body.lines[0].text).toContain(KEYWORD);
    expect(client.stray).toEqual(["{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"Parse error\"}}"]);
  });

  it("logs time, document, revision and range only", async () => {
    const log = new AccessLog(join(dataDir, "mcp-log.db"));
    const rows = log.list();
    log.close();
    expect(rows.map((r) => [r.status, r.revision, r.staleAgainst, r.from, r.to])).toEqual([
      ["ok", rev2, null, 153, 153],
      ["stale", rev1, rev2, 149, 151],
      ["ok", rev1, null, 1, 200],
      ["ok", rev1, null, 149, 151],
    ]);
    for (const f of ["mcp-log.db", "mcp-log.db-wal"]) {
      const p = join(dataDir, f);
      if (!existsSync(p)) continue;
      const bytes = readFileSync(p).toString("utf8");
      expect(bytes).not.toContain(KEYWORD);
      expect(bytes).not.toContain(SECRET_LINE);
      expect(bytes).not.toContain("guide.md");
    }
  });

  it("shows the reads on the web, never passing today's lines off as what was read", async () => {
    const ps = await get("/api/projects");
    expect(ps.body).toEqual({ configured: true, projects: [{ name: "synth", available: true, problem: null }], error: null });
    const docs = await get("/api/projects/synth/docs");
    expect(docs.body.docs.map((d: any) => d.path)).toEqual(["README.md", "docs/guide.md"]);
    expect(docs.body.docs[0]).toMatchObject({ title: "합성 프로젝트", description: { text: "합성 Markdown으로 만든 테스트 프로젝트." }, todos: [{ line: 6, text: "첫 할 일" }] });
    expect(docs.body.excluded).toMatchObject({ hidden: 1, sensitiveName: 1, symlink: 1 });

    const log = (await get("/api/mcp/log")).body as LogView[];
    expect(log.map((e) => logState(e))).toEqual(["same", "stale", "changed", "changed"]);
    expect(log[3]).toMatchObject({ path: "docs/guide.md", revision: rev1, currentRevision: rev2, from: 149, to: 151 });
    expect(LOG_STATE_TEXT[logState(log[3])].linesAreRead).toBe(false);
    // the viewer asks for today's lines; at 150 they no longer hold what Claude read
    const now = await get(`/api/docs/${log[3].docId}/lines?from=149&to=151`);
    expect(now.body.revision).toBe(rev2);
    expect(now.body.lines[1].text).not.toContain(KEYWORD);

    expect((await get(`/api/docs/${docId}/lines?from=abc&to=2`)).status).toBe(400);
    expect((await get(`/api/docs/${docId}/lines?from=1e2&to=200`)).status).toBe(400);
    expect((await get(`/api/docs/..%2F..%2Fetc%2Fpasswd/lines?from=1&to=2`)).status).toBe(400);
    expect((await get(`/api/projects/..%2F/docs`)).status).toBe(400);
    expect((await get(`/api/projects/nope/docs`)).status).toBe(404);
    expect((await get(`/api/mcp/log?project=a%20b`)).status).toBe(400);
  });

  it("left the project files and permissions as they were", () => {
    const st = statSync(readme);
    expect({ sha: sha(readme), mode: st.mode, mtimeMs: st.mtimeMs }).toEqual(readmeBefore);
  });

  it("finds and reads notes written in ReFind over stdio, without logging their text", async () => {
    const NOTE_KEY = "메모전용키워드큐설계";
    // before any note exists the server has no notes file and simply finds none
    expect((await client.call("search_docs", { query: NOTE_KEY })).body.results).toEqual([]);
    expect(existsSync(join(dataDir, "notes.db"))).toBe(false);
    const store = new NoteStore(join(dataDir, "notes.db")); // what the web app does on its first note
    const n = store.create({ title: "큐 설계 메모", body: `# 큐\n\n둘째 줄\n${NOTE_KEY} 셋째 줄 본문\n`, project: "synth" });
    const s = await client.call("search_docs", { query: NOTE_KEY });
    expect(s.body.results).toEqual([expect.objectContaining({ kind: "note", docId: n.id, project: "synth", title: "큐 설계 메모", revision: n.revision, matches: [{ line: 4, text: `${NOTE_KEY} 셋째 줄 본문` }] })]);
    const r = await client.call("read_lines", { docId: n.id, revision: n.revision, from: 3, to: 4 });
    expect(r.body).toMatchObject({ status: "ok", kind: "note", revision: n.revision, from: 3, to: 4 });
    expect(r.body.lines.map((l: any) => l.text)).toEqual(["둘째 줄", `${NOTE_KEY} 셋째 줄 본문`]);
    store.update(n.id, { title: n.title, body: "앞줄\n" + n.body, project: "synth" }, n.version);
    const st = await client.call("read_lines", { docId: n.id, revision: n.revision, from: 3, to: 4 });
    expect(st).toMatchObject({ isError: true, body: { status: "stale", kind: "note", requestedRevision: n.revision } });
    expect(st.body.lines).toBeUndefined();
    // project Markdown answers are unchanged
    const g = await client.call("search_docs", { query: KEYWORD });
    expect(g.body.results.map((x: any) => x.path)).toEqual(["docs/guide.md"]);
    // the web log (with notes) shows the note reads; the log file holds no note text, title or query
    const routes = projectRoutes(new DocIndex(join(dataDir, "projects.json"), { dataDir }), new AccessLog(join(dataDir, "mcp-log.db")), store);
    const s2 = createServer((req, res) => void routes(req, res, new URL(req.url || "/", "http://x")));
    await new Promise<void>((ok) => s2.listen(0, "127.0.0.1", ok));
    const log = (await fetch(`http://127.0.0.1:${(s2.address() as any).port}/api/mcp/log?project=synth`).then((x) => x.json())) as LogView[];
    await new Promise((ok) => s2.close(ok));
    const mine = log.filter((e) => e.docId === n.id);
    expect(mine.map((e) => [e.kind, logState(e), e.from, e.to])).toEqual([
      ["note", "stale", 3, 4],
      ["note", "changed", 3, 4],
    ]);
    expect(store.hasRead(n.id, n.revision)).toBe(true); // the exact body Claude got is kept with the note
    for (const f of ["mcp-log.db", "mcp-log.db-wal"]) {
      const p = join(dataDir, f);
      if (!existsSync(p)) continue;
      const bytes = readFileSync(p).toString("utf8");
      expect(bytes).not.toContain(NOTE_KEY);
      expect(bytes).not.toContain("큐 설계");
    }
    store.close();
  });

  it("an empty private config asks for registration", async () => {
    const routes = projectRoutes(new DocIndex(join(base, "empty", "projects.json")), new AccessLog(":memory:"));
    const s = createServer((req, res) => void routes(req, res, new URL(req.url || "/", "http://x")));
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const r = await fetch(`http://127.0.0.1:${(s.address() as any).port}/api/projects`).then((x) => x.json());
    await new Promise((r2) => s.close(r2));
    expect(r).toEqual({ configured: false, projects: [], error: null });
  });
});
