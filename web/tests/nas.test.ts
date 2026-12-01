import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkText, decodeText, kindOfName, pdfText, readableLength } from "../server/extract.ts";
import { Nas, parseRoots } from "../server/nas.ts";

let calls: { m: string; url: string; body: any }[] = [];
let n = 0;
beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const m = init.method || "GET";
    calls.push({ m, url, body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(m === "POST" ? { id: "kk" + ++n } : {}), { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "rf-nas-"));
  const share = join(dir, "share");
  mkdirSync(join(share, "학교/3주차"), { recursive: true });
  mkdirSync(join(share, ".hidden"));
  mkdirSync(join(share, "@eaDir"));
  writeFileSync(join(share, "학교/3주차/과제안내.md"), "# 과제\n11월 26일 제출 마감\n");
  writeFileSync(join(share, "학교/옛날메모.txt"), new Uint8Array([0xb0, 0xa1, 0xb3, 0xaa])); // "가나" in EUC-KR
  writeFileSync(join(share, "학교/발표.hwp"), "HWP bytes");
  writeFileSync(join(share, ".hidden/secret.txt"), "x");
  writeFileSync(join(share, "@eaDir/thumb.txt"), "x");
  const nas = new Nas(new DatabaseSync(":memory:"), { base: "http://kk", key: "k" }, [{ name: "학교NAS", path: share }], join(dir, "data"));
  return { dir, share, nas };
}
const fingerprint = (p: string) => {
  const st = statSync(p);
  return [createHash("sha256").update(readFileSync(p)).digest("hex"), st.mtimeMs, st.size].join("|");
};

describe("NAS indexing", () => {
  it("ranks its own search: the file named after the words first, then the folder, then how often", async () => {
    const { nas, share } = setup();
    mkdirSync(join(share, "데이터베이스/읽기자료"), { recursive: true });
    mkdirSync(join(share, "데이터베이스/강의노트"), { recursive: true });
    writeFileSync(join(share, "데이터베이스/읽기자료/읽기_9.txt"), "이 글은 고립 수준의 정의를 소개한다.");
    writeFileSync(join(share, "데이터베이스/강의노트/10주차_고립_수준.md"), "# 고립 수준\n고립 수준은 네 가지. 고립 수준마다 막는 현상이 다르다.");
    writeFileSync(join(share, "데이터베이스/읽기자료/읽기_3.txt"), "고립 수준, 고립 수준, 고립 수준을 여러 번 말하는 글.");
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    await nas.scanAll();
    expect(nas.searchLocal("고립 수준").map((x) => x.title)).toEqual(["10주차_고립_수준.md", "읽기_3.txt", "읽기_9.txt"]);
    expect(nas.searchLocal("고립 수준", 1)).toHaveLength(1);
  });

  it("keeps the text searchable while Karakeep is down, and hands it over once Karakeep is back", async () => {
    const { nas } = setup();
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    await nas.scanAll();
    // the two readable files are searchable here (waiting only for Karakeep); the HWP could not be sent at all
    expect(nas.status().roots[0]).toMatchObject({ indexed: 0, waiting: 2, failed: 1 });
    expect(nas.searchLocal("제출 마감").map((x) => x.title)).toEqual(["과제안내.md"]);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => new Response(JSON.stringify((init.method || "GET") === "POST" ? { id: "kk" + ++n } : {}), { status: 200 }));
    await nas.scanAll();
    expect(nas.status().roots[0]).toMatchObject({ indexed: 2, unsupported: 1, failed: 0 });
  });

  it("indexes readable files, skips hidden/system folders, never changes originals", async () => {
    const { share, nas } = setup();
    const f = join(share, "학교/3주차/과제안내.md");
    const before = fingerprint(f);
    await nas.scanAll();
    expect(fingerprint(f)).toBe(before);
    const st = nas.status().roots[0];
    expect(st).toMatchObject({ online: true, files: 3, indexed: 2, unsupported: 1, missing: 0 });
    const v = nas.folder("학교NAS", "학교");
    expect(v.dirs).toEqual([{ name: "3주차", path: "학교/3주차", count: 1 }]);
    expect(v.files.map((x) => [x.name, x.state])).toEqual([["발표.hwp", "unsupported"], ["옛날메모.txt", "indexed"]]);
    // Karakeep only got text, with the path in the note
    const created = calls.filter((c) => c.m === "POST").map((c) => c.body);
    expect(created.every((b) => b.type === "text")).toBe(true);
    expect(created.map((b) => b.text)).toContain("가나");
    expect(created.find((b) => b.title === "과제안내.md").note).toContain("학교NAS/학교/3주차/과제안내.md");
    // unreadable formats are findable by name only
    expect(created.find((b) => b.title === "발표.hwp").text).toBe("발표.hwp");
  });

  it("keeps the same document id when a file is renamed or moved", async () => {
    const { share, nas } = setup();
    await nas.scanAll();
    const id = nas.folder("학교NAS", "학교/3주차").files[0].id;
    renameSync(join(share, "학교/3주차/과제안내.md"), join(share, "학교/과제안내_최종.md"));
    await nas.scanAll();
    const moved = nas.folder("학교NAS", "학교").files.find((x) => x.name === "과제안내_최종.md")!;
    expect(moved.id).toBe(id);
    expect(nas.status().roots[0].missing).toBe(0);
  });

  it("marks a deleted file 사라짐 but keeps it, and an unreachable NAS only as offline", async () => {
    const { dir, share, nas } = setup();
    await nas.scanAll();
    writeFileSync(join(share, "학교/옛날메모.txt"), ""); // touch so we can delete via rename away
    renameSync(join(share, "학교/옛날메모.txt"), join(dir, "outside.txt"));
    await nas.scanAll();
    expect(nas.folder("학교NAS", "학교").files.find((x) => x.name === "옛날메모.txt")!.state).toBe("missing");
    renameSync(share, share + "_off"); // NAS goes away
    await nas.scanAll();
    const st = nas.status().roots[0];
    expect(st.online).toBe(false);
    expect(st.files).toBe(2); // nothing dropped
    const row = nas.folder("학교NAS", "학교/3주차").files[0];
    await expect(nas.resolve(nas.row(row.id.slice(4))!)).rejects.toMatchObject({ status: 503 });
  });

  it("refuses paths that leave the shared folder", async () => {
    const { nas } = setup();
    await expect(nas.resolve({ root: "학교NAS", rel: "../../etc/passwd" })).rejects.toMatchObject({ status: 400 });
    await expect(nas.resolve({ root: "없는곳", rel: "a.txt" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("Korean names in decomposed form (NFD, as macOS/SMB often stores them)", () => {
  it("indexes and opens them next to normal files, and a rescan adds nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rf-nfd-"));
    const share = join(dir, "share");
    const nfdDir = "회의록".normalize("NFD");
    mkdirSync(join(share, nfdDir), { recursive: true });
    writeFileSync(join(share, "발표.txt".normalize("NFD")), "11월 26일 발표");
    writeFileSync(join(share, nfdDir, "정리.txt".normalize("NFD")), "회의 정리");
    writeFileSync(join(share, "보통.txt"), "보통 파일");
    const db = new DatabaseSync(":memory:");
    const nas = new Nas(db, { base: "http://kk", key: "k" }, [{ name: "N", path: share }], join(dir, "data"));
    await nas.scanAll();
    expect(nas.status().roots[0]).toMatchObject({ files: 3, indexed: 3, failed: 0 });
    // shown and grouped under the normal (NFC) name
    expect(nas.folder("N", "").files.map((f) => f.name).sort()).toEqual(["발표.txt", "보통.txt"]);
    expect(nas.folder("N", "회의록").files.map((f) => f.name)).toEqual(["정리.txt"]);
    // the original opens from the name the NAS gave
    for (const f of [...nas.folder("N", "").files, ...nas.folder("N", "회의록").files]) {
      const row = nas.row(f.id.slice(4))!;
      expect(readFileSync(await nas.resolve(row), "utf8").length).toBeGreaterThan(0);
    }
    const ids = (db.prepare("SELECT doc_id FROM nas_files ORDER BY doc_id").all() as any[]).map((r) => r.doc_id);
    await nas.scanAll();
    expect((db.prepare("SELECT doc_id FROM nas_files ORDER BY doc_id").all() as any[]).map((r) => r.doc_id)).toEqual(ids);
  });
  it("an index made before the fix keeps its document ids and learns the real path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rf-nfd-"));
    const share = join(dir, "share");
    mkdirSync(share);
    writeFileSync(join(share, "발표.txt".normalize("NFD")), "발표");
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE nas_files (
        doc_id TEXT PRIMARY KEY, root TEXT NOT NULL, rel TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
        size INTEGER NOT NULL, mtime TEXT NOT NULL, hash TEXT NOT NULL, state TEXT NOT NULL, present INTEGER NOT NULL DEFAULT 1,
        text TEXT, text_len INTEGER, error TEXT, indexed_at TEXT, first_seen TEXT NOT NULL, UNIQUE(root, rel))`);
    const st = statSync(join(share, "발표.txt".normalize("NFD")));
    db.prepare("INSERT INTO nas_files VALUES ('old-id','N','발표.txt','발표.txt','text',?,?,'h','indexed',1,'발표',2,NULL,NULL,'x')").run(st.size, st.mtime.toISOString());
    const nas = new Nas(db, { base: "http://kk", key: "k" }, [{ name: "N", path: share }], join(dir, "data"));
    await nas.scanRoot({ name: "N", path: share });
    const row = nas.row("old-id")!;
    expect(row.rel).toBe("발표.txt");
    expect(readFileSync(await nas.resolve(row), "utf8")).toBe("발표");
  });
});

describe("helpers", () => {
  it("parses NAS_ROOTS", () => {
    expect(parseRoots("학교=/mnt/a; /mnt/작업 ")).toEqual([{ name: "학교", path: "/mnt/a" }, { name: "작업", path: "/mnt/작업" }]);
    expect(parseRoots(undefined)).toEqual([]);
  });
  it("splits long text at line ends and tracks the page each piece starts on", () => {
    const page = (i: number) => "줄\n".repeat(5000) + `----------------Page (${i}) Break----------------\n`;
    const t = page(0) + page(1) + page(2) + page(3);
    const cs = chunkText(t, 30_000);
    expect(cs.length).toBeGreaterThan(1);
    expect(cs.map((c) => c.text).join("")).toBe(t);
    expect(cs.every((c) => c.text.endsWith("\n"))).toBe(true);
    expect(cs[1].pageStart).toBeGreaterThan(1);
  });
  it("decodes UTF-8 and EUC-KR, rejects binary", () => {
    expect(decodeText(new TextEncoder().encode("﻿안녕"))).toBe("안녕");
    expect(decodeText(new Uint8Array([0xbe, 0xc8, 0xb3, 0xe7]))).toBe("안녕");
    expect(kindOfName("사진.JPG")).toBe("image");
    expect(kindOfName("보고서.hwp")).toBe("other");
  });
});

/** A minimal PDF; each entry is one page's text, "" for a page with no text layer (like a scan). */
function makePdf(pages: string[]): Buffer {
  const objs: string[] = [];
  const n = pages.length;
  const fontId = 3 + 2 * n;
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + 2 * i} 0 R`).join(" ")}] /Count ${n} >>`);
  pages.forEach((t, i) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${4 + 2 * i} 0 R >>`);
    const s = t ? `BT /F1 12 Tf 20 150 Td (${t}) Tj ET` : "";
    objs.push(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("PDF with no text layer", () => {
  it("pdftotext returns only a page separator for it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rf-pdf-"));
    writeFileSync(join(dir, "scan.pdf"), makePdf([""]));
    const t = await pdfText(join(dir, "scan.pdf"));
    expect(t.trim()).toBe("----------------Page (0) Break----------------"); // the 46 characters Codex reproduced
    expect(readableLength(t)).toBe(0);
  });

  it("is shown as 글자 없음 in the folder and stays findable by name; mixed PDFs keep their page numbers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rf-pdf-"));
    const share = join(dir, "share");
    mkdirSync(share);
    writeFileSync(join(share, "scan.pdf"), makePdf(["", ""]));
    writeFileSync(join(share, "mixed.pdf"), makePdf(["", "jellyfish pattern", ""]));
    const nas = new Nas(new DatabaseSync(":memory:"), { base: "http://kk", key: "k" }, [{ name: "N", path: share }], join(dir, "data"));
    const seen: string[] = [];
    nas.onIndexed = (_id, name) => seen.push(name);
    await nas.scanAll();
    expect(nas.status().roots[0]).toMatchObject({ files: 2, indexed: 2, failed: 0 });
    const files = Object.fromEntries(nas.folder("N", "").files.map((f) => [f.name, f]));
    expect(files["scan.pdf"].textLen).toBe(0);
    expect(files["mixed.pdf"].textLen).toBe("jellyfish pattern".length);
    const created = calls.filter((c) => c.m === "POST").map((c) => c.body);
    // Karakeep gets the file name, not the separators
    expect(created.find((b) => b.title === "scan.pdf").text).toBe("scan.pdf");
    expect(created.find((b) => b.title === "mixed.pdf").text).toContain("jellyfish pattern");
    expect(seen).toEqual(["mixed.pdf"]); // no to-do lookup on an empty body
    expect(nas.item(files["mixed.pdf"].id.slice(4), "jellyfish")!.passage!.page).toBe(2);
  });

  it("an index made before the fix gets the right count without re-indexing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rf-pdf-"));
    const share = join(dir, "share");
    mkdirSync(share);
    const db = new DatabaseSync(":memory:");
    new Nas(db, { base: "http://kk", key: "k" }, [{ name: "N", path: share }], join(dir, "data"));
    const sep = "\n----------------Page (0) Break----------------\n";
    db.prepare("INSERT INTO nas_files (doc_id, root, rel, name, kind, size, mtime, hash, state, present, text, text_len, first_seen) VALUES ('old','N','s.pdf','s.pdf','pdf',1,'2026-01-01','h','indexed',1,?,46,'x')").run(sep);
    db.prepare("INSERT INTO nas_files (doc_id, root, rel, name, kind, size, mtime, hash, state, present, text, text_len, first_seen) VALUES ('txt','N','t.pdf','t.pdf','pdf',1,'2026-01-01','h2','indexed',1,?,?,'x')").run("본문" + sep, ("본문" + sep).trim().length);
    db.prepare("INSERT INTO nas_chunks VALUES ('old', 0, 'kk-old', 1)").run();
    const nas = new Nas(db, { base: "http://kk", key: "k" }, [{ name: "N", path: share }], join(dir, "data"));
    expect(nas.row("old")).toMatchObject({ state: "indexed", text_len: 0 });
    expect(nas.row("txt")!.text_len).toBe(2);
    expect(db.prepare("SELECT karakeep_id FROM nas_chunks WHERE doc_id='old'").get()).toEqual({ karakeep_id: "kk-old" });
    expect(calls).toEqual([]);
  });
});

describe("page of a match in a long, chunked PDF", () => {
  it("uses absolute page numbers", async () => {
    const { share, nas } = setup();
    const pages = Array.from({ length: 40 }, (_, i) => (i === 34 ? "해파리무늬 사례\n" : "") + "가 ".repeat(1500) + `\n----------------Page (${i}) Break----------------\n`);
    const db = (nas as any).db as DatabaseSync;
    db.prepare("INSERT INTO nas_files (doc_id, root, rel, name, kind, size, mtime, hash, state, present, text, first_seen) VALUES ('d1','학교NAS','a.pdf','a.pdf','pdf',1,'2026-01-01','h','indexed',1,?, '2026-01-01')").run(pages.join(""));
    void share;
    const chunk = pages.slice(18, 36).join(""); // the piece Karakeep matched
    expect(nas.item("d1", "해파리무늬", chunk, 19)!.passage!.page).toBe(35);
  });
});

describe("NAS file upload", () => {
  it("saves a new file in the chosen folder, shows it after indexing, and preserves an existing file", async () => {
    const { nas, share } = setup();
    const bytes = Buffer.from("새 파일의 본문");
    await nas.upload("학교NAS", "학교/3주차", "실습.md", bytes);
    expect(readFileSync(join(share, "학교/3주차/실습.md"))).toEqual(bytes);
    await expect(nas.upload("학교NAS", "학교/3주차", "실습.md", Buffer.from("덮어쓰기"))).rejects.toMatchObject({ status: 409 });
    expect(readFileSync(join(share, "학교/3주차/실습.md"))).toEqual(bytes);
    await nas.scanAll();
    expect(nas.folder("학교NAS", "학교/3주차").files.map((file) => file.name)).toContain("실습.md");
  });

  it("rejects unsafe paths and linked folders, and resolves decomposed Hangul on disk", async () => {
    const { nas, dir, share } = setup();
    const { symlink } = await import("node:fs/promises");
    await symlink(dir, join(share, "링크"));
    await expect(nas.upload("학교NAS", "링크", "a.txt", Buffer.alloc(0))).rejects.toMatchObject({ status: 404 });
    await expect(nas.upload("학교NAS", "../share", "a.txt", Buffer.alloc(0))).rejects.toMatchObject({ status: 400 });
    await expect(nas.upload("학교NAS", "", "다른폴더\\a.txt", Buffer.alloc(0))).rejects.toMatchObject({ status: 400 });
    mkdirSync(join(share, "한글".normalize("NFD")));
    await nas.upload("학교NAS", "한글", "자료.txt", Buffer.from("ok"));
    expect(readFileSync(join(share, "한글".normalize("NFD"), "자료.txt"), "utf8")).toBe("ok");
  });
});
