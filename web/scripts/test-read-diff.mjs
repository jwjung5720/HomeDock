// Browser check (mocked API, writes nothing): a memo Claude read and that changed since opens
// with only the changed lines marked (removed / added), and 따로 보기 shows then and now separately.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const base = process.env.BASE || "http://127.0.0.1:5180";
const doc = "n" + "a".repeat(20), r1 = "1".repeat(16), r2 = "2".repeat(16);
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
try {
  const p = await ctx.newPage(); p.setDefaultTimeout(7000);
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  const now = new Date().toISOString();
  await p.route(`**/api/notes/${doc}`, (r) => r.fulfill({ json: { id: doc, title: "스펙 정리", body: "# 스펙\n마감은 금요일\n끝", project: null, createdAt: now, updatedAt: now, revision: r2, version: 2, mcp: true } }));
  await p.route(`**/api/notes/${doc}/reads`, (r) => r.fulfill({ json: [{ id: 1, at: now, project: "proj", docId: doc, kind: "note", revision: r1, staleAgainst: null, from: 1, to: 3, status: "ok", path: "메모 · 스펙 정리", currentRevision: r2 }] }));
  await p.route(`**/api/docs/${doc}/lines*`, (r) => r.fulfill({ json: { status: "ok", docId: doc, project: "proj", path: "메모 · 스펙 정리", revision: r2, lineCount: 3, from: 1, to: 3, clamped: false, nextFrom: null, lines: [{ n: 1, text: "# 스펙" }, { n: 2, text: "마감은 금요일" }, { n: 3, text: "끝" }] } }));
  await p.route(`**/api/notes/${doc}/snapshot*`, (r) => r.fulfill({ json: { docId: doc, revision: r1, at: new Date().toISOString(), lineCount: 3, from: 1, to: 3, clamped: false, nextFrom: null, lines: [{ n: 1, text: "# 스펙" }, { n: 2, text: "마감은 목요일" }, { n: 3, text: "끝" }] } }));
  await p.goto(base + "/#view=notes&note=" + doc);
  await p.getByText("Claude가 이 메모를 읽은 기록", { exact: true }).click();
  await p.getByRole("region", { name: "Claude가 읽은 기록" }).getByText("메모 · 스펙 정리", { exact: true }).click();
  const dlg = p.getByRole("dialog", { name: "원문 줄" });
  await dlg.getByText(/1줄 빠짐 · 1줄 생김/).waitFor();
  const rows = await dlg.locator("[data-block=diff] pre > div").allTextContents();
  assert.ok(rows.some((t) => t.includes("−") && t.includes("마감은 목요일")) && rows.some((t) => t.includes("+") && t.includes("마감은 금요일")), rows.join(" | "));
  await dlg.getByRole("button", { name: "따로 보기" }).click();
  await dlg.locator("[data-block=read]").waitFor();
  assert.deepEqual(errs, []);
  console.log("changed memo: diff of what Claude read vs now, and 따로 보기");
} finally { await ctx.close(); await browser.close(); }
