// Cross-feature browser coverage using stubbed writes and a reused local Chromium.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.BASE || "http://127.0.0.1:5180";
const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9333");
const date = "2026-11-29T12:00:00Z";
const title = "현장 기록.md";
const id = "nas:scope";
const body = "# 현장 기록\n첫 단서\n\n마지막 단서";
const item = { id, title, kind: "text", createdAt: date, tags: [], passage: null, text: body, textSource: "note",
  where: { type: "nas", label: "NAS · 테스트", detail: "테스트/현장 기록.md", state: "ok" } };
const roots = [{ name: "테스트", online: true, files: 1, indexed: 1 }];
const plan = { terms: ["단서"], kind: null, nas: false, from: null, to: null, when: null };
const scope = "단서";
const failures = [];

async function check(name, run) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "ko-KR" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(2800);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (r) => {
      const url = new URL(r.request().url());
      if (url.pathname === "/api/health") return r.fulfill({ json: { karakeep: true, ai: true } });
      if (url.pathname === "/api/nas/status") return r.fulfill({ json: { configured: true, working: null, roots } });
      if (url.pathname === "/api/folders") return r.fulfill({ json: { root: "테스트", dir: "", dirs: [], files: [], tree: [], online: true } });
      if (url.pathname === "/api/ask") return r.fulfill({ json: { plan, items: [item], evidence: [], ai: "off" } });
      if (url.pathname === "/api/library") return r.fulfill({ json: { items: [], next: null } });
      if (url.pathname === "/api/items") return r.fulfill({ json: [item] });
      if (url.pathname === "/api/items/" + id) return r.fulfill({ json: item });
      if (url.pathname === "/api/text/" + id) return r.fulfill({ json: { text: body, revision: "nas:1" } });
      if (r.request().method() !== "GET") return r.fulfill({ json: { ok: true } });
      return r.continue();
    });
    await run(page);
    assert.deepEqual(errors, []);
    console.log("PASS " + name);
  } catch (error) {
    failures.push(name);
    console.error("FAIL " + name + "\n" + String(error).slice(0, 1250));
  } finally {
    await context.close();
  }
}

try {
  await check("자료함에서 찾은 것과 같은 단서를 Ctrl+K로 검색하고 새로고침해도 NAS 결과 유지", async (page) => {
    await page.goto(base + "/#view=all");
    const local = page.getByRole("searchbox", { name: "자료함에서 찾기" });
    await local.fill(scope); // narrows as you type; nothing in the library matches the NAS-only word
    await page.getByText("조건에 맞는 자료가 없어요.").waitFor();
    await page.keyboard.press("Control+k");
    const search = page.getByRole("textbox", { name: "검색", exact: true });
    await search.fill(scope);
    await search.press("Enter");
    const nas = page.getByLabel("NAS 검색 결과");
    await nas.getByRole("button", { name: new RegExp(title) }).waitFor();
    await page.reload();
    await nas.getByRole("button", { name: new RegExp(title) }).waitFor();
  });
  await check("앱 안에서 주소 해시의 원문 위치를 바꾸면 지정한 판본에서 검색 강조 복원", async (page) => {
    await page.goto(base + "/#view=all");
    await page.evaluate((itemId) => { location.hash = new URLSearchParams({ view: "all", open: itemId, hq: "마지막", line: "4" }).toString(); }, id);
    await page.getByRole("complementary", { name: title }).locator("mark[data-current]").filter({ hasText: "마지막" }).waitFor();
  });
  await check("업로드 실패를 업로드 창에서 파일명과 함께 확인하고 곧바로 다시 시도", async (page) => {
    let attempts = 0;
    await page.route("**/api/ingest/file", (r) => r.fulfill({ status: 202, json: ++attempts === 1
      ? { id: "job", state: "failed", step: "테스트 저장 실패" } : { id: "job", state: "done" } }));
    await page.goto(base + "/#view=all");
    await page.getByRole("button", { name: "자료 넣기" }).click();
    const add = page.getByRole("dialog", { name: "자료 넣기" });
    const file = { name: "가상.md", mimeType: "text/markdown", buffer: Buffer.from("시험") };
    await add.locator("input[type=file]").setInputFiles(file);
    await add.getByText(/가상\.md.*테스트 저장 실패/).waitFor();
    await add.locator("input[type=file]").setInputFiles(file);
    await add.waitFor({ state: "hidden" });
    assert.equal(attempts, 2);
  });
  await check("NAS 수동 갱신 오류가 화면에 보이고 같은 검색어로 본문 검색 재시도", async (page) => {
    let searchAttempts = 0;
    await page.route("**/api/nas/scan", (r) => r.fulfill({ status: 503, json: { error: "NAS 테스트 연결 오류" } }));
    await page.route("**/api/nas/search?*", (r) => ++searchAttempts === 1
      ? r.fulfill({ status: 503, json: { error: "잠시 검색 실패" } })
      : r.fulfill({ json: { items: [item], more: false } }));
    await page.goto(base + "/#view=folders");
    await page.getByRole("button", { name: "지금 다시 읽기" }).click();
    await page.getByRole("alert").filter({ hasText: "NAS 테스트 연결 오류" }).waitFor();
    await page.getByRole("combobox", { name: "NAS 검색 범위" }).selectOption("nas");
    const search = page.getByRole("searchbox", { name: "전체 NAS 파일명과 본문 검색" });
    await search.fill(scope);
    await search.press("Enter");
    await page.getByRole("alert").filter({ hasText: "잠시 검색 실패" }).waitFor();
    await search.press("Enter");
    await page.getByRole("button", { name: new RegExp(title) }).waitFor();
  });
  await check("홈 할 일 저장 실패 후 입력을 잃지 않고 같은 내용으로 재시도", async (page) => {
    let writes = 0;
    await page.route("**/api/todos?*", (r) => r.fulfill({ json: [] }));
    await page.route("**/api/todos", (r) => {
      if (r.request().method() !== "POST") return r.fulfill({ json: [] });
      assert.equal(r.request().postDataJSON().title, "복구할 할 일");
      return ++writes === 1
        ? r.fulfill({ status: 503, json: { error: "일정 저장 테스트 오류" } })
        : r.fulfill({ status: 201, json: { id: 12, title: "복구할 할 일", date: "2026-11-29", done: false } });
    });
    await page.goto(base + "/#view=home");
    const field = page.getByRole("textbox", { name: "오늘 할 일 추가" });
    await field.fill("복구할 할 일");
    await field.press("Enter");
    await page.getByRole("alert").filter({ hasText: "일정 저장 테스트 오류" }).waitFor();
    assert.equal(await field.inputValue(), "복구할 할 일");
    await field.press("Enter");
    await page.getByText("복구할 할 일", { exact: true }).waitFor();
    assert.equal(await field.inputValue(), "");
  });
  await check("일정을 빠르게 바꿔도 이전 응답과 다른 날짜의 미저장 할 일이 섞이지 않음", async (page) => {
    const oldDate = "2026-11-19", newDate = "2026-11-20";
    const older = Promise.withResolvers();
    const waiting = Promise.withResolvers();
    await page.route("**/api/todos?*", (r) => r.fulfill({ json: [] }));
    await page.route("**/api/suggestions", (r) => r.fulfill({ json: [] }));
    await page.route("**/api/days?*", (r) => r.fulfill({ json: {} }));
    await page.route("**/api/todos/upcoming?*", async (r) => {
      const selected = new URL(r.request().url()).searchParams.get("after");
      if (selected === oldDate) {
        waiting.resolve();
        await older.promise;
      }
      return r.fulfill({ json: [{ id: 43, title: selected === oldDate ? "이전 날짜 응답" : "새 날짜 일정", date: "2026-11-25", done: false }] });
    });
    await page.goto(base + "/#view=calendar&day=" + oldDate);
    await waiting.promise;
    const draft = page.getByRole("textbox", { name: "할 일 추가" });
    await draft.fill("19일에만 쓰는 초안");
    await page.getByRole("button", { name: /^11월 20일, 할 일/ }).click();
    await page.getByText("새 날짜 일정", { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), "");
    const response = page.waitForResponse((r) => r.url().includes("upcoming?after=" + oldDate));
    older.resolve();
    await (await response).finished();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await page.getByText("이전 날짜 응답", { exact: true }).count(), 0);
    await page.getByRole("button", { name: /^11월 19일, 할 일/ }).click();
    assert.equal(await draft.inputValue(), "19일에만 쓰는 초안");
  });
  await check("원문을 연 상태에서 자료 추가 팝업을 닫아도 원문 탭 유지", async (page) => {
    await page.goto(base + "/#view=all&open=" + id);
    const opened = page.getByRole("complementary", { name: title });
    await opened.waitFor();
    await page.keyboard.press("Control+k");
    const search = page.getByRole("textbox", { name: "검색", exact: true });
    await search.fill("");
    await page.getByRole("button", { name: "자료 넣기", exact: true }).click();
    const add = page.getByRole("dialog", { name: "자료 넣기" });
    await add.waitFor();
    await page.keyboard.press("Escape");
    await add.waitFor({ state: "hidden" });
    await opened.waitFor();
  });
  await check("모바일 AI 챗 스트리밍 답변에서 링크를 열면 전체 탭으로 이동", async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const source = { n: 1, item, page: null, line: 4, quote: "마지막 단서" };
    await page.route("**/api/chat", (r) => r.fulfill({ contentType: "application/x-ndjson", body: [
      { type: "sources", sources: [source] }, { type: "delta", text: "자료" }, { type: "done", text: "자료를 찾았어요. [1]" },
    ].map((event) => JSON.stringify(event)).join("\n") + "\n" }));
    await page.goto(base + "/#view=home");
    await page.getByRole("button", { name: "AI 챗 열기" }).click();
    const chat = page.getByRole("dialog", { name: "AI 챗" });
    const question = chat.getByRole("textbox", { name: "AI 질문" });
    await question.fill("기억나는 단서");
    await chat.getByRole("button", { name: "질문 보내기" }).click();
    await chat.getByText(/자료를 찾았어요/).waitFor();
    await chat.getByRole("list", { name: "원문 후보" }).getByRole("button", { name: new RegExp(title) }).click();
    const opened = page.getByRole("complementary", { name: title });
    await opened.waitFor();
    assert.ok((await opened.boundingBox()).width > 330);
    assert.equal(await chat.isVisible(), false);
    await page.getByRole("button", { name: "돌아가기" }).click();
    await page.getByRole("textbox", { name: "빠른 메모" }).waitFor();
  });

} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
