// Project Markdown: registration limits, what a scan leaves out, line ranges, summaries. Synthetic files only.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRange, LOG_STATE_TEXT, logState, MAX_CHARS, MAX_LINE_CHARS, MAX_SPAN, sliceLines, splitLines, summarize } from "../shared/projects.ts";
import { AccessLog } from "../server/mcplog.ts";
import { addProject, checkRoot, DocIndex, legalName, MAX_FILE_BYTES, readConfig, removeProject } from "../server/projects.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "rf-proj-"));
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

describe("lines", () => {
  it("splits without changing any line", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitLines("a\r\nb  \r\n\tc")).toEqual(["a", "b  ", "\tc"]);
    expect(splitLines("a\n\n")).toEqual(["a", ""]);
    expect(splitLines("﻿# 제목\rx")).toEqual(["﻿# 제목", "x"]);
  });
  it("checks and limits ranges", () => {
    expect(checkRange(1, 5, 10)).toEqual({ from: 1, to: 5, clamped: false });
    expect(checkRange(8, 50, 10)).toEqual({ from: 8, to: 10, clamped: true });
    expect(checkRange(1, 1000, 5000)).toEqual({ from: 1, to: MAX_SPAN, clamped: true });
    for (const [f, t] of [[0, 3], [5, 4], [1.5, 3], ["1", 3], [11, 12], [NaN, 2], [-1, 2], [1, Infinity]] as const) expect(typeof checkRange(f, t, 10)).toBe("string");
    expect(typeof checkRange(1, 1, 0)).toBe("string");
  });
  it("keeps the answer under the character budget and flags cut lines", () => {
    const long = "가".repeat(MAX_LINE_CHARS + 10);
    const lines = Array.from({ length: 100 }, () => long);
    const s = sliceLines(lines, { from: 1, to: 100 });
    expect(s.lines[0]).toEqual({ n: 1, text: "가".repeat(MAX_LINE_CHARS), cut: true });
    expect(s.lines.reduce((a, l) => a + l.text.length, 0)).toBeLessThanOrEqual(MAX_CHARS);
    expect(s.nextFrom).toBe(s.to + 1);
  });
});

describe("summarize", () => {
  it("finds title, first description, headings and open to-dos outside code", () => {
    const md = [
      "---",
      "title: front matter title",
      "---",
      "# 합성 프로젝트",
      "",
      "![로고](logo.png)",
      "",
      "이 문서는 **합성** 설명이고 [링크](http://example.invalid)와 `코드`가 있다.",
      "둘째 줄도 같은 문단이다.",
      "",
      "## 설치",
      "```sh",
      "# 이건 제목이 아니다",
      "TODO: 코드 안의 할 일",
      "```",
      "### 세부",
      "#### 너무 깊은 제목",
      "- [ ] 배포 스크립트 정리",
      "- [x] 끝난 일",
      "1. [ ] 번호 할 일",
      "TODO: 테스트 보강",
      "<!-- TODO: 주석 속 할 일",
      "-->",
    ].join("\n");
    const s = summarize(md, "fallback");
    expect(s.title).toBe("합성 프로젝트");
    expect(s.description).toEqual({ line: 8, text: "이 문서는 합성 설명이고 링크와 코드가 있다. 둘째 줄도 같은 문단이다." });
    expect(s.toc).toEqual([
      { line: 4, level: 1, text: "합성 프로젝트" },
      { line: 11, level: 2, text: "설치" },
      { line: 16, level: 3, text: "세부" },
    ]);
    expect(s.todos).toEqual([
      { line: 18, text: "배포 스크립트 정리" },
      { line: 20, text: "번호 할 일" },
      { line: 21, text: "테스트 보강" },
    ]);
    expect(s.done).toBe(1);
    expect(summarize("본문만", "이름").title).toBe("이름");
  });
});

describe("registering a folder", () => {
  it("refuses home, its parents, system folders, links, hidden and sensitive folders", async () => {
    const base = tmp();
    const home = join(base, "home");
    const proj = join(home, "work", "proj");
    mkdirSync(proj, { recursive: true });
    mkdirSync(join(home, ".hidden", "p"), { recursive: true });
    mkdirSync(join(home, "credentials"), { recursive: true });
    mkdirSync(join(home, "개인자료"), { recursive: true });
    symlinkSync(proj, join(home, "link"));
    symlinkSync(join(home, "work"), join(home, "worklink"));
    writeFileSync(join(home, "file.md"), "x");
    const o = { home, dataDir: join(base, "data") };
    expect(await checkRoot(proj, o)).toBe(proj);
    for (const bad of ["work/proj", "", home, base, "/", "/etc", join(home, "nope"), join(home, "file.md"), join(home, "link"), join(home, "worklink", "proj"), join(home, ".hidden", "p"), join(home, "credentials"), join(home, "개인자료")])
      await expect(checkRoot(bad, o), bad).rejects.toThrow();
    mkdirSync(join(base, "data", "x"), { recursive: true });
    await expect(checkRoot(join(base, "data", "x"), { home })).resolves.toBeTruthy();
    await expect(checkRoot(join(base, "data", "x"), o)).rejects.toThrow(/데이터 폴더/);
  });
  it("keeps the list in a private file and validates names", async () => {
    const base = tmp();
    const home = join(base, "home");
    mkdirSync(join(home, "a"), { recursive: true });
    const cfg = join(base, "data", "projects.json");
    expect((await readConfig(cfg)).projects).toEqual([]);
    await expect(addProject(cfg, "../x", join(home, "a"), { home })).rejects.toThrow();
    await addProject(cfg, "알파", join(home, "a"), { home });
    expect(statSync(cfg).mode & 0o777).toBe(0o600);
    await expect(addProject(cfg, "알파", join(home, "a"), { home })).rejects.toThrow(/이미/);
    expect((await readConfig(cfg)).projects).toEqual([{ name: "알파", root: join(home, "a") }]);
    expect(await removeProject(cfg, "알파")).toBe(true);
    expect((await readConfig(cfg)).projects).toEqual([]);
  });
});

describe("scanning a project", () => {
  it("serves only plain Markdown and never changes the files", async () => {
    const base = tmp();
    const home = join(base, "home");
    const proj = join(home, "proj");
    const outside = join(base, "outside");
    mkdirSync(join(proj, "docs", "deep"), { recursive: true });
    mkdirSync(join(proj, ".git"), { recursive: true });
    mkdirSync(join(proj, "settings"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    const w = (p: string, s: string | Uint8Array) => writeFileSync(join(proj, p), s);
    w("README.md", "# 합성\r\n\r\n설명 문단.  \r\n- [ ] 할 일\r\n");
    w("docs/deep/guide.markdown", "# 가이드\n본문\n");
    w("notes.txt", "not markdown");
    w(".hidden.md", "# hidden");
    w(".git/HEAD.md", "# git");
    w("settings/a.md", "# settings folder");
    w("credentials.md", "# creds");
    w("개인메모.md", "# 개인");
    w("api-token.md", "# token");
    w("keys.md", "# keys\n-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n");
    w("aws.md", "AKIAABCDEFGHIJKLMNOP");
    w("euckr.md", new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb]));
    w("big.md", "a".repeat(MAX_FILE_BYTES + 1));
    w("ctl\x01name.md", "# control char");
    writeFileSync(Buffer.concat([Buffer.from(proj + "/bad"), Buffer.from([0xff, 0xfe]), Buffer.from(".md")]), "# undecodable name");
    writeFileSync(join(outside, "secret.md"), "# OUTSIDE_MARKER");
    symlinkSync(join(outside, "secret.md"), join(proj, "link.md"));
    symlinkSync(outside, join(proj, "linkdir"));
    chmodSync(join(proj, "README.md"), 0o640);
    const before = { sha: sha(join(proj, "README.md")), st: statSync(join(proj, "README.md")) };

    const cfg = join(base, "data", "projects.json");
    await addProject(cfg, "synth", proj, { home });
    const idx = new DocIndex(cfg, { home });
    const { docs, excluded } = await idx.cards("synth");
    expect(docs.map((d) => d.path)).toEqual(["README.md", "docs/deep/guide.markdown"]);
    expect(excluded).toEqual({ hidden: 2, sensitiveName: 4, symlink: 1, badName: 2, tooLarge: 1, secretLike: 2, notUtf8: 1 });
    const readme = docs[0];
    expect(readme.docId).toMatch(/^d[0-9a-f]{20}$/);
    expect(readme).toMatchObject({ title: "합성", lineCount: 4, description: { line: 3, text: "설명 문단." }, todos: [{ line: 4, text: "할 일" }] });

    // exact lines (CR LF removed, trailing spaces kept)
    const r = await idx.lines(readme.docId, 1, 9);
    expect(r).toMatchObject({ status: "ok", from: 1, to: 4, clamped: true, revision: readme.revision });
    if (r.status === "ok") expect(r.lines.map((l) => l.text)).toEqual(["# 합성", "", "설명 문단.  ", "- [ ] 할 일"]);
    // ids, not paths
    for (const bad of ["../README.md", "README.md", "d" + "0".repeat(20) + "/..", "D" + "0".repeat(20)]) await expect(idx.lines(bad, 1, 1)).rejects.toThrow(/invalid docId/);
    await expect(idx.lines("d" + "0".repeat(20), 1, 1)).rejects.toThrow(/unknown docId/);
    await expect(idx.lines(readme.docId, 0, 1)).rejects.toThrow();
    await expect(idx.lines(readme.docId, 1, 1, "nothex")).rejects.toThrow(/revision/);
    expect(await idx.lines(readme.docId, 1, 1, "0".repeat(16))).toMatchObject({ status: "stale", currentRevision: readme.revision });

    expect(await idx.search("OUTSIDE_MARKER")).toEqual([]);
    expect(await idx.search("PRIVATE")).toEqual([]);
    expect((await idx.search("가이드 본문")).map((h) => h.path)).toEqual(["docs/deep/guide.markdown"]);

    const after = statSync(join(proj, "README.md"));
    expect(sha(join(proj, "README.md"))).toBe(before.sha);
    expect(after.mode).toBe(before.st.mode);
    expect(after.mtimeMs).toBe(before.st.mtimeMs);
  });
  it("legalName rejects control characters, separators and undecodable names", () => {
    expect(legalName("가이드.md")).toBe(true);
    for (const n of ["", ".", "..", "a/b.md", "a\\b.md", "a\x00.md", "a\x7f.md", "bad�.md", "x\uD800.md"]) expect(legalName(n), JSON.stringify(n)).toBe(false);
  });

  it("keeps distinct on-disk filenames addressable even when their display names normalize alike", async () => {
    const base = tmp();
    const folder = join(base, "project");
    const config = join(base, "projects.json");
    mkdirSync(folder);
    const name = "가이드.md";
    writeFileSync(join(folder, name), "first revision note");
    writeFileSync(join(folder, name.normalize("NFD")), "second revision note");
    await addProject(config, "demo", folder);
    const index = new DocIndex(config);
    const [first] = await index.search("first");
    const [second] = await index.search("second");
    expect(first.path).toBe(second.path);
    expect(first.docId).not.toBe(second.docId);
    expect(await index.lines(first.docId, 1, 1, first.revision)).toMatchObject({ status: "ok", lines: [{ n: 1, text: "first revision note" }] });
    expect(await index.lines(second.docId, 1, 1, second.revision)).toMatchObject({ status: "ok", lines: [{ n: 1, text: "second revision note" }] });
  });
});

describe("read log", () => {
  it("stores only ids, revisions and line numbers", () => {
    const log = new AccessLog(":memory:");
    const e = { project: "synth", docId: "d" + "a".repeat(20), revision: "b".repeat(16), staleAgainst: null, from: 1, to: 3, status: "ok" as const };
    log.add(e);
    expect(() => log.add({ ...e, docId: "d" + "a".repeat(20) + " 본문" })).toThrow();
    expect(() => log.add({ ...e, revision: "질문 내용" })).toThrow();
    expect(() => log.add({ ...e, project: "a b" })).toThrow();
    expect(() => log.add({ ...e, to: 0 })).toThrow();
    const cols = (log.db.prepare("PRAGMA table_info(reads)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(["id", "at", "project", "doc_id", "revision", "stale_against", "line_from", "line_to", "status"]);
    expect(log.list()).toMatchObject([{ ...e, id: 1 }]);
  });
  it("calls current lines Claude's only while the revision is unchanged", () => {
    expect(logState({ status: "ok", revision: "a", currentRevision: "a" })).toBe("same");
    expect(logState({ status: "ok", revision: "a", currentRevision: "b" })).toBe("changed");
    expect(logState({ status: "stale", revision: "a", currentRevision: "a" })).toBe("stale");
    expect(logState({ status: "ok", revision: "a", currentRevision: null })).toBe("gone");
    expect(Object.entries(LOG_STATE_TEXT).filter(([, v]) => v.linesAreRead).map(([k]) => k)).toEqual(["same"]);
  });
});
