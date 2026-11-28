// Run against a built ReFind instance. Point CDP_URL at a test Chromium instance,
// or set CHROME_PATH to launch a temporary browser. All API writes are intercepted.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = process.env.CDP_URL
  ? await chromium.connectOverCDP(process.env.CDP_URL)
  : await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const context = await browser.newContext();
try {
  const page = await context.newPage();
  const base = process.env.REFIND_URL || "http://127.0.0.1:5180";
  const detail = {
    id: "fixture", title: "원문 이동 검증", kind: "text", tags: [],
    where: { type: "stored", label: "테스트", detail: "", state: "ok" },
    createdAt: "2026-01-01", text: "ABCD", textSource: "note",
  };
  const sourceRequest = Promise.withResolvers();
  const release = Promise.withResolvers();
  const finished = Promise.withResolvers();
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") return route.fulfill({ json: { ok: true } });
    if (path === "/api/items/fixture") return route.fulfill({ json: detail });
    if (path === "/api/text/fixture") {
      sourceRequest.resolve();
      await release.promise;
      try { await route.fulfill({ json: { text: "ABCD", revision: "r1" } }); }
      finally { finished.resolve(); }
      return;
    }
    return route.continue();
  });

  const address = value => page.evaluate(hash => { location.hash = hash; }, value);
  const viewer = page.getByRole("button", { name: "돌아가기", exact: true });
  const calendar = page.getByRole("button", { name: "오늘", exact: true });
  await page.goto(base);
  await page.getByRole("textbox", { name: "빠른 메모" }).waitFor();
  await address("view=all&open=fixture");
  await viewer.waitFor();
  await address("view=calendar");
  await viewer.waitFor({ state: "hidden" });
  await calendar.first().waitFor();
  assert.equal(new URL(page.url()).hash, "#view=calendar");
  await page.goBack();
  await viewer.waitFor();
  await page.goForward();
  await viewer.waitFor({ state: "hidden" });
  await calendar.first().waitFor();

  await address("open=fixture&at=0-2&rev=r1&quote=AB");
  await sourceRequest.promise;
  await address("view=calendar");
  await calendar.first().waitFor();
  release.resolve();
  await finished.promise;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await viewer.count(), 0);
  assert.equal(new URL(page.url()).hash, "#view=calendar");

  await address("view=all&open=fixture");
  await viewer.click();
  await viewer.waitFor({state: "hidden"});
  assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).has("open"), false);
  assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("view"), "all");
  console.log("Original → calendar, Back/Forward, stale citation, and viewer close passed.");
} finally {
  await context.close();
  await browser.close();
}
