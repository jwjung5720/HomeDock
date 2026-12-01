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
    id: "kkm" + index, kind: "pdf", title: title(index), where: { type: "stored", state: "ok" },
    createdAt: "2026-11-01T00:00:00Z", tags: [], passage: { segs: [{ t: "정규화", hit: true }], page: 1 },
  });
  await page.route("**/api/library?*", (route) => {
    const cursor = Number(new URL(route.request().url()).searchParams.get("cursor") || "0");
    const total = 32;
    const end = Math.min(cursor + 25, total);
    return route.fulfill({ json: { items: Array.from({ length: end - cursor }, (_, i) => item(cursor + i)), next: end < total ? String(end) : null } });
  });
  await page.goto(base + "/#view=all&q=" + encodeURIComponent("정규화"));
  const list = page.getByLabel("자료 목록", { exact: true });
  await list.getByText(title(24), { exact: true }).waitFor();
  assert.equal(await list.locator("[data-source-id]").count(), 25);
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await list.getByText(title(31), { exact: true }).waitFor();
  assert.equal(await list.locator("[data-source-id]").count(), 7);
  assert.ok(await page.getByRole("button", { name: "다음", exact: true }).isDisabled());
  await page.getByRole("button", { name: "이전", exact: true }).click();
  await list.getByText(title(0), { exact: true }).waitFor();
  assert.deepEqual(problems, []);
  console.log("library: all 32 results across two pages, next/previous, last page controls");
} finally {
  await context.close();
  await browser.close();
}
