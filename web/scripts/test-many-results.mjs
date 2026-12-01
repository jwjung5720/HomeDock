// Browser check with small fixture pages. No writes to the application.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const base = process.env.BASE || "http://127.0.0.1:5180";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
try {
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  const title = (index) => `정규화 강의 ${index + 1}주차.pdf`;
  const item = (index) => ({
    id: "kkm" + index, kind: "pdf", title: title(index), fileName: null, url: null, site: null, summary: null, thumb: null, original: null, passage: null, processing: false,
    where: { type: "stored", label: "이 PC에서 넣음", detail: "", state: "ok" }, createdAt: new Date(Date.UTC(2026, 10, 1 + (index % 28))).toISOString(), tags: [], cited: 0, lastOpened: null,
  });
  // the library loads every item at once and filters on the page; the server's text search is stubbed empty
  await page.route("**/api/library/all*", (route) => route.fulfill({ json: { items: Array.from({ length: 32 }, (_, i) => item(i)) } }));
  await page.route("**/api/items?q=*", (route) => route.fulfill({ json: [] }));
  await page.goto(base + "/#view=all");
  const list = page.getByRole("listbox", { name: "자료 목록" });
  await list.getByText(title(31), { exact: true }).waitFor();
  assert.equal(await list.locator("[data-row]").count(), 32, "every item in one list, no pages");
  assert.equal(await page.getByRole("button", { name: "다음", exact: true }).count(), 0);
  // typing narrows at once; the header says how many of how many
  await page.getByRole("searchbox", { name: "자료함에서 찾기" }).fill("3주차");
  await page.waitForFunction(() => document.querySelectorAll("[data-row]").length === 3); // 3주차, 13주차, 23주차
  assert.match(await page.locator(".rf-lib-head h1").innerText(), /3 \/ 32개/);
  assert.deepEqual(problems, []);
  console.log("library: all 32 items in one list, instant narrowing, count of shown / all");
} finally {
  await context.close();
  await browser.close();
}
