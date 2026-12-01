// Read-only browser fixture for the app; the simulated upload is stored in this process.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.BASE || "http://127.0.0.1:5180";
const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9333");
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ko-KR" });
const id = "doc-regression", title = "회의 기록.md";
const iso = "2026-11-28T08:00:00.000Z";
const item = {
  id, title, kind: "text", createdAt: iso, tags: [], passage: null,
  where: { type: "stored", label: "자료함", state: "ok" }, textSource: "note",
};
let text = "# 회의 기록\r\n\r\n강조할 단서\r\n";
let revision = "kk:1", writes = 0;
try {
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/opens") return route.fulfill({ json: [{ itemId: id, itemTitle: title, lastOpened: iso }] });
    if (path === "/api/items/plain-fixture") return route.fulfill({ json: { ...item, id: "plain-fixture", title: "계획.txt", text: "**TXT**" } });
    if (path === "/api/text/plain-fixture") return route.fulfill({ json: { text: "**TXT**", revision: "kk:txt" } });
    if (path === "/api/items/" + id) return route.fulfill({ json: { ...item, text } });
    if (path === "/api/library") return route.fulfill({ json: { items: [item], next: null } });
    if (path === "/api/items") return route.fulfill({ json: [item] });
    if (path === "/api/text/" + id) {
      if (request.method() === "PUT") {
        const change = request.postDataJSON();
        assert.equal(change.revision, revision);
        text = change.text;
        revision = "kk:" + (++writes + 1);
        return route.fulfill({ json: { ok: true, revision } });
      }
      return route.fulfill({ json: { text, revision } });
    }
    if (request.method() !== "GET") return route.fulfill({ json: { ok: true } });
    return route.continue();
  });
  const reader = page.getByRole("complementary", { name: title });
  const editor = reader.getByRole("textbox", { name: "Markdown 파일 본문" });
  await page.goto(base + "/#view=home");
  await page.getByRole("button", { name: new RegExp(title) }).first().click();
  await reader.waitFor();
  assert.ok((await reader.boundingBox()).width > 1000, "메인 화면에서 열어도 전체 영역을 써야 합니다");
  await editor.waitFor();
  assert.equal(await reader.getByRole("button", { name: "본문 편집" }).count(), 0);
  const { x, y } = await editor.boundingBox();
  await page.mouse.click(x + 30, y + 15);
  const select = (word) => editor.evaluate((node, word) => {
    const v = node.view;
    const at = v.state.doc.toString().indexOf(word);
    v.dispatch({ selection: { anchor: at, head: at + word.length } });
    v.focus();
  }, word);
  await select("강조할");
  await page.keyboard.press("Control+b");
  await reader.locator(".cm-strong").waitFor();
  await select("단서");
  await page.keyboard.press("Control+u");
  await reader.locator(".rf-md-underline").waitFor();
  await page.keyboard.press("Control+Alt+c");
  const color = reader.getByRole("listbox", { name: "글자색 선택" });
  await color.waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await reader.locator(".rf-md-color-blue").waitFor();
  await page.keyboard.press("Control+s");
  await reader.getByText("저장됨", { exact: true }).waitFor();
  assert.equal(text, '# 회의 기록\r\n\r\n**강조할** <u><span data-refind-color="blue">단서</span></u>\r\n');
  await editor.waitFor();
  await page.getByRole("button", { name: "돌아가기" }).click();
  await page.getByLabel("작업 공간").getByRole("button", { name: "자료함" }).click();
  await page.getByLabel("자료 목록").getByRole("button", { name: new RegExp(title) }).click();
  await editor.waitFor();
  await reader.locator(".cm-strong").waitFor();
  assert.equal(writes, 1, "파일을 여는 것만으로 저장하면 안 됩니다");
  await reader.getByRole("button", { name: "Markdown 원문" }).click();
  assert.equal(await reader.locator(".rf-md-color-blue").count(), 0);
  await reader.getByRole("button", { name: "서식 보기" }).click();
  await reader.locator(".rf-md-color-blue").waitFor();
  const cdp = await context.newCDPSession(page);
  await editor.evaluate((node) => {
    const view = node.view;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.focus();
  });
  await cdp.send("Input.imeSetComposition", { text: "ㅎ", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "한글" });
  await reader.getByText("저장 전", { exact: true }).waitFor();
  await page.getByRole("button", { name: "돌아가기" }).click();
  await page.getByLabel("자료 목록").getByRole("button", { name: new RegExp(title) }).click();
  assert.match(await editor.evaluate((node) => node.view.state.doc.toString()), /\n한글$/);
  assert.equal(writes, 1, "탭을 닫아도 초안은 로컬에 있고 서버의 본문은 그대로여야 합니다");
  await editor.focus();
  await page.keyboard.press("Control+s");
  await reader.getByText("저장됨", { exact: true }).waitFor();
  await page.goto(base + "/#view=all&q=" + encodeURIComponent("강조할") + "&open=" + id);
  await reader.locator(".rf-resource-match").waitFor();
  assert.match(await reader.locator(".rf-resource-match").first().textContent(), /강조할/);
  await page.goto(base + "/#view=all&open=plain-fixture");
  const txt = page.getByRole("complementary", { name: "계획.txt" });
  await txt.getByRole("textbox", { name: "텍스트 파일 본문" }).waitFor();
  assert.equal(await txt.locator(".cm-strong").count(), 0);
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto(base + "/#view=home");
    await page.getByRole("button", { name: new RegExp(title) }).first().click();
    await editor.waitFor();
    assert.ok((await reader.boundingBox()).width > width * .75);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  assert.deepEqual(errors, []);
  console.log("home and library → full-width editable Markdown, formatting and CRLF save through two entry points");
} finally {
  await context.close();
  await browser.close();
}
