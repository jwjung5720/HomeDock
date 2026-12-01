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
const noteId = "n" + "4".repeat(20);
let note = { id: noteId, title: "편집 검증 메모", body: "첫 문장\n둘째 문장", createdAt: iso, updatedAt: iso, project: null, version: 1, revision: "r1", mcp: true };
try {
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/notes/" + noteId) {
      if (request.method() === "PUT") {
        const { title, body, project } = request.postDataJSON();
        note = { ...note, title, body, project, version: note.version + 1, revision: "r" + (note.version + 1) };
      }
      return route.fulfill({ json: note });
    }
    if (path === "/api/opens") return route.fulfill({ json: [{ itemId: id, itemTitle: title, lastOpened: iso }] });
    if (path === "/api/items/plain-fixture") return route.fulfill({ json: { ...item, id: "plain-fixture", title: "계획.txt", text: "**TXT**" } });
    if (path === "/api/text/plain-fixture") return route.fulfill({ json: { text: "**TXT**", revision: "kk:txt" } });
    if (path === "/api/items/" + id) return route.fulfill({ json: { ...item, text } });
    if (path === "/api/library/all") return route.fulfill({ json: { items: [{ ...item, cited: 0, lastOpened: null }] } });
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
  await page.getByRole("tab", { name: /새로 들어옴/ }).click(); // the home lists new materials under their own tab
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
  await page.keyboard.press("Control+Shift+x");
  await reader.locator(".cm-strike").waitFor();
  assert.equal(await reader.getByRole("button", { name: "글자색" }).count(), 0);
  await page.keyboard.press("Control+s");
  await reader.getByText("저장됨", { exact: true }).waitFor();
  assert.equal(text, '# 회의 기록\r\n\r\n**강조할** ~~단서~~\r\n');
  await editor.waitFor();
  await page.getByRole("button", { name: "돌아가기" }).click();
  await page.getByLabel("작업 공간").getByRole("button", { name: "자료함" }).click();
  // the library: choose the row, Enter opens it (a double click does too)
  await page.getByRole("listbox", { name: "자료 목록" }).getByRole("option", { name: new RegExp(title) }).click();
  await page.keyboard.press("Enter");
  await editor.waitFor();
  await reader.locator(".cm-strong").waitFor();
  assert.equal(writes, 1, "파일을 여는 것만으로 저장하면 안 됩니다");
  await reader.getByRole("button", { name: "Markdown 원문" }).click();
  assert.equal(await reader.locator(".cm-strike").count(), 0);
  await reader.getByRole("button", { name: "서식 보기" }).click();
  await reader.locator(".cm-strike").waitFor();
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
  // the library: choose the row, Enter opens it (a double click does too)
  await page.getByRole("listbox", { name: "자료 목록" }).getByRole("option", { name: new RegExp(title) }).click();
  await page.keyboard.press("Enter");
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
    await page.getByRole("tab", { name: /새로 들어옴/ }).click();
    await page.getByRole("button", { name: new RegExp(title) }).first().click();
    await editor.waitFor();
    assert.ok((await reader.boundingBox()).width > width * .75);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const typeAtEnd = async (target, command) => {
    await target.focus();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText(command);
    await page.getByRole("option", { name: new RegExp(command.slice(1)) }).first().waitFor();
    await page.keyboard.press("Enter");
  };
  const value = (target) => target.evaluate((node) => node.view.state.doc.toString());
  const table = async (target) => {
    await typeAtEnd(target, "/표");
    await page.keyboard.insertText("첫칸");
    await page.keyboard.press("Tab");
    await page.keyboard.insertText("둘째칸");
    assert.match(await value(target), /\| 첫칸 \| 둘째칸 \|/);
    await page.keyboard.press("Tab");
    await page.keyboard.insertText("다음줄");
    assert.match(await value(target), /\| 첫칸 \| 둘째칸 \|\n\| 다음줄 /);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.insertText("다시");
    assert.match(await value(target), /\| 첫칸 \| 다시둘째칸 \|/);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    assert.equal(await target.evaluate((node) => document.activeElement === node), false);
    assert.equal((await value(target)).match(/다음줄/g).length, 1);
  };
  await table(editor);
  await typeAtEnd(editor, "/링크");
  await page.keyboard.insertText("https://example.com");
  assert.match(await value(editor), /\[링크 제목\]\(https:\/\/example\.com\)/);
  await typeAtEnd(editor, "/코드");
  await page.keyboard.insertText("const 답 = 1");
  assert.ok((await value(editor)).includes("```\nconst 답 = 1\n```"));
  await page.keyboard.press("Control+s");
  await reader.getByText("저장됨", { exact: true }).waitFor();
  assert.match(text, /\| 첫칸 \| 다시둘째칸 \|\r\n\| 다음줄/);
  await page.goto(base + "/#view=notes&note=" + noteId);
  const memo = page.getByRole("textbox", { name: "본문 (Markdown)" });
  await memo.waitFor();
  await memo.evaluate((node) => node.setSelectionRange(0, node.value.length));
  await memo.focus();
  await page.keyboard.press("Control+Shift+x");
  assert.equal(await value(memo), "~~첫 문장~~\n~~둘째 문장~~");
  await page.keyboard.press("Control+Shift+x");
  assert.equal(await value(memo), "첫 문장\n둘째 문장");
  assert.equal(await page.getByRole("button", { name: "밑줄", exact: true }).count(), 0);
  await table(memo);
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => document.querySelector("[data-save='saved'],[data-save='idle']") !== null);
  assert.match(note.body, /첫칸.*다시둘째칸/);
  note = { ...note, body: '첫 줄\n둘째 줄\n\n<u>**굵게**</u> <span data-refind-color="blue">글자</span> <mark>강조</mark>',
    version: note.version + 1, revision: "legacy" };
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[aria-label="본문 (Markdown)"]')?.value.includes("data-refind-color"));
  const memoMenu = page.getByRole("button", { name: "이 메모 메뉴", exact: true });
  await memoMenu.click();
  await page.getByRole("menuitem", { name: "읽기 화면으로 보기" }).click();
  const preview = page.locator("article.rf-note-preview");
  await preview.getByText("굵게", { exact: true }).waitFor();
  assert.equal(await preview.locator("br, u, mark, [data-refind-color]").count(), 0);
  await memoMenu.click();
  await page.getByRole("menuitem", { name: "내보내기" }).click();
  await page.evaluate(() => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) window.exportedMarkdown = fetch(this.href).then((response) => response.text());
      return click.call(this);
    };
  });
  await page.getByRole("menuitem", { name: "Markdown(.md)으로 저장" }).click();
  assert.equal(await page.evaluate(() => window.exportedMarkdown),
    "# 편집 검증 메모\n\n첫 줄\n둘째 줄\n\n**굵게** 글자 강조\n");
  assert.deepEqual(errors, []);
  console.log("home and library → full-width editable Markdown, shared inline formats, slash templates, table navigation, Korean IME and CRLF save");
} finally {
  await context.close();
  await browser.close();
}
