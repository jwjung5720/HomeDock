// A real browser and a disposable NAS verify the two different drop destinations.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const work = await mkdtemp(join(tmpdir(), "refind-drag-"));
const share = join(work, "nas");
const port = process.env.TEST_PORT || "15229";
const url = "http://127.0.0.1:" + port;
const file = { name: "강의 자료.md", mimeType: "text/markdown", buffer: Buffer.from("# 새 강의 자료") };
let browser;
let server;
try {
  await mkdir(join(share, "빈 폴더"), { recursive: true });
  await symlink(resolve("dist"), join(work, "dist"));
  if (await fetch(url).then(() => true, () => false)) throw new Error("테스트 포트가 사용 중입니다");
  server = spawn(process.execPath, [resolve("build/server/index.js")], {
    cwd: work,
    env: { ...process.env, NODE_ENV: "production", HOST: "127.0.0.1", PORT: port,
      NAS_ROOTS: "테스트NAS=" + share, REFIND_DATA_DIR: join(work, "data"),
      KARAKEEP_API_KEY: "test", KARAKEEP_URL: "http://127.0.0.1:9" },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    const status = await fetch(url + "/api/nas/status").then(r => r.json(), () => null);
    if (status?.roots[0]?.online) break;
    if (i === 59 || server.exitCode !== null) throw new Error("테스트 NAS가 준비되지 않았습니다");
    await delay(100);
  }
  const created = await fetch(url + "/api/notes", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "폴더로 옮길 메모", body: "본문은 유지합니다." }) });
  assert.equal(created.status, 201);
  const note = await created.json();
  browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  await page.goto(url);
  const side = page.getByRole("complementary", { name: "사이드바" });
  await side.getByRole("button", { name: "메모 폴더 만들기" }).click();
  const folderName = side.getByRole("textbox", { name: "폴더 이름" });
  await folderName.fill("회의 노트");
  await folderName.press("Enter");
  const folder = side.locator(".rf-note-folder").filter({ hasText: "회의 노트" });
  const row = side.getByRole("button", { name: "폴더로 옮길 메모", exact: true });
  await row.dragTo(folder.getByRole("button", { name: /^회의 노트/ }).first());
  await folder.getByRole("button", { name: "폴더로 옮길 메모", exact: true }).waitFor();
  const moved = await fetch(url + "/api/notes/" + note.id).then(r => r.json());
  assert.ok(moved.folderId);
  assert.equal(moved.body, note.body);
  await page.reload();
  await folder.getByRole("button", { name: /^회의 노트/ }).first().click();
  await folder.getByRole("button", { name: "폴더로 옮길 메모", exact: true }).waitFor();
  console.log("PASS: create note folder, drag note, reload and confirm membership");

  await side.getByRole("button", { name: /^NAS/ }).click();
  const nas = page.getByLabel("NAS 파일 탐색기");
  await nas.getByRole("button", { name: /^빈 폴더/ }).first().click();
  const drop = nas.locator(".folder-main");
  await drop.drop({ files: file });
  await nas.getByRole("status").filter({ hasText: "1개 저장했어요" }).waitFor();
  await nas.getByRole("button", { name: /^강의 자료\.md/ }).waitFor();
  assert.deepEqual(await readFile(join(share, "빈 폴더", file.name)), file.buffer);
  await drop.drop({ files: { ...file, buffer: Buffer.from("덮어쓰면 안 됩니다") } });
  await nas.getByRole("alert").filter({ hasText: "같은 이름의 파일이 이미 있어요" }).waitFor();
  assert.deepEqual(await readFile(join(share, "빈 폴더", file.name)), file.buffer);
  console.log("PASS: drop in empty nested NAS folder, list saved file, prevent same-name overwrite");

  await page.goto(url + "/#view=notes&note=" + note.id);
  const editor = page.getByRole("textbox", { name: "본문 (Markdown)" });
  const shortcuts = page.locator("summary").filter({ hasText: /^단축키$/ });
  await shortcuts.click();
  await page.getByText("줄 위아래로 옮기기", { exact: true }).waitFor();
  await page.getByText("취소선", { exact: true }).waitFor();
  await page.getByText("메모 즉시 저장", { exact: true }).waitFor();
  await page.getByText("다음 셀 · 이전 셀로 이동", { exact: true }).waitFor();
  assert.equal(await page.locator("summary + dl kbd").filter({ hasText: /^Ctrl U$/ }).count(), 0);
  assert.equal(await page.getByText("Claude가 이 메모를 읽은 기록", { exact: true }).count(), 0);
  await shortcuts.click();
  console.log("PASS: the inline memo footer opens keyboard shortcuts in place of Claude read history");
  await editor.fill("NAS에도 저장할 **최신 메모**");
  await page.getByRole("button", { name: "NAS에 저장", exact: true }).click();
  await page.getByRole("menuitem", { name: "테스트NAS에 .md로 저장" }).click();
  await page.getByRole("status").filter({ hasText: "저장했어요" }).waitFor();
  const exported = join(share, "ReFind 메모", note.title + ".md");
  assert.match(await readFile(exported, "utf8"), /NAS에도 저장할 \*\*최신 메모\*\*/);
  await side.getByRole("button", { name: /^NAS/ }).click();
  await nas.getByRole("button", { name: "NAS · 테스트NAS", exact: true }).click();
  await nas.getByRole("button", { name: /^ReFind 메모/ }).first().click();
  const copy = nas.getByRole("link", { name: note.title + ".md", exact: true });
  const response = await page.request.get(new URL(await copy.getAttribute("href"), url).href);
  assert.equal(response.status(), 200);
  assert.equal(await response.text(), await readFile(exported, "utf8"));
  console.log("PASS: save current memo to NAS and open the exported Markdown from the NAS browser");

  const anchor = "note:" + note.id;
  const source = "nas:map-source";
  const itemPath = "**/api/items?q=*";
  await page.route(itemPath, (route) => route.fulfill({ json: [
    { id: source, passage: { segs: [{ t: "축적된 실험 결과", hit: true }], page: 3 } },
  ] }));
  await page.route("**/api/map", (route) => route.fulfill({ json: {
    basis: "project", groups: [], nodes: [
      { id: anchor, title: note.title, kind: "note", date: "2026-12-02", group: "메모", where: { label: "메모" } },
      { id: "same-month", title: "같은 달 두 번째 자료", kind: "text", date: "2026-12-01", group: "자료함", where: { label: "자료함" } },
      { id: source, title: "지도 테스트 PDF", kind: "pdf", date: "2026-11-01", group: "NAS", where: { label: "NAS" }, preview: "프로젝트 실험의 원문 데이터" },
      { id: "other", title: "연결 없는 자료", kind: "link", date: "2026-10-30", group: "자료함", where: { label: "자료함" } },
    ], links: [{ a: anchor, b: source, type: "evidence", score: 1 }],
  } }));
  await page.goto(url + "/#view=map");
  const map = page.getByRole("region", { name: "3D 자료 지도" });
  const periods = map.locator(".rf-time-periods");
  const canvas = map.getByLabel("회전 가능한 3D 지도");
  const details = map.getByRole("complementary", { name: "중심 자료 미리보기" });
  await canvas.waitFor();
  assert.equal(await canvas.evaluate((element) => !!element.getContext("webgl2")), true);
  await details.getByRole("heading", { name: "자료를 골라 보세요" }).waitFor();
  const currentDoc = map.getByRole("button", { name: "같은 달 두 번째 자료 선택" });
  await currentDoc.waitFor();
  const beforePan = await currentDoc.boundingBox();
  await page.mouse.move(beforePan.x + beforePan.width / 2, beforePan.y + beforePan.height / 2);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(beforePan.x + beforePan.width / 2 + 52, beforePan.y + beforePan.height / 2 + 32, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  const panned = await currentDoc.boundingBox();
  assert(panned.x - beforePan.x > 25 && panned.y - beforePan.y > 15, "middle drag did not pan horizontally and vertically");
  assert.equal(await periods.getByRole("button", { name: /2026년 12월/ }).getAttribute("aria-pressed"), "true");
  await map.getByRole("button", { name: "시점 초기화" }).click();
  console.log("PASS: middle drag pans both axes without changing the period");
  const original = await currentDoc.boundingBox();
  await currentDoc.click();
  await details.getByRole("heading", { name: "같은 달 두 번째 자료" }).waitFor();
  const afterSelection = await currentDoc.boundingBox();
  assert(Math.hypot(afterSelection.x - original.x, afterSelection.y - original.y) < 3, "same-period selection moved the document");
  await details.getByRole("button", { name: "미리보기 닫기" }).click();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await canvas.dispatchEvent("wheel", { deltaY: 85, deltaMode: 0 });
  await page.waitForFunction((y) => Math.abs(document.querySelector('[aria-label="같은 달 두 번째 자료 선택"]').getBoundingClientRect().top - y) > 2, original.y);
  assert.equal(await periods.getByRole("button", { name: /2026년 12월/ }).getAttribute("aria-pressed"), "true", "a small scroll jumped an entire period");
  for (let i = 0; i < 3; i++) await canvas.dispatchEvent("wheel", { deltaY: 180, deltaMode: 0 });
  await page.waitForFunction(() => [...document.querySelectorAll(".rf-time-periods button")].some((b) => b.getAttribute("aria-pressed") === "true" && b.textContent.includes("2026년 11월")));
  await canvas.dispatchEvent("wheel", { deltaY: -160, deltaMode: 0 });
  await canvas.dispatchEvent("wheel", { deltaY: -160, deltaMode: 0 });
  await page.waitForFunction(() => [...document.querySelectorAll(".rf-time-periods button")].some((b) => b.getAttribute("aria-pressed") === "true" && b.textContent.includes("2026년 12월")));
  console.log("PASS: selecting a document preserves its screen position; wheel travels smoothly in both directions");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const search = map.getByRole("textbox", { name: "지도에서 시작할 자료 찾기" });
  await search.fill("실험 결과");
  await search.press("Enter");
  await map.getByRole("list", { name: "지도 검색 결과" }).getByRole("button", { name: /지도 테스트 PDF/ }).click();
  await details.getByText("축적된 실험 결과", { exact: true }).waitFor();
  await details.getByText("NAS · 3쪽", { exact: true }).waitFor();
  assert.equal(await periods.getByRole("button", { name: /2026년 11월/ }).getAttribute("aria-pressed"), "true");
  if (process.env.REFIND_MAP_SHOT) await page.screenshot({ path: process.env.REFIND_MAP_SHOT });
  await details.getByRole("button", { name: note.title + " 중심으로 보기" }).click();
  await details.getByRole("heading", { name: note.title }).waitFor();
  assert.equal(await periods.getByRole("button", { name: /2026년 12월/ }).getAttribute("aria-pressed"), "true");
  await details.getByRole("button", { name: "이전 자료" }).click();
  await details.getByRole("heading", { name: "지도 테스트 PDF" }).waitFor();
  await map.getByRole("button", { name: "이전 시기로" }).click();
  assert.equal(await periods.getByRole("button", { name: /2026년 10월/ }).getAttribute("aria-pressed"), "true");
  await page.setViewportSize({ width: 390,height: 844 });
  await periods.getByRole("button", { name: /2026년 11월/ }).click();
  assert.equal(await periods.getByRole("button", { name: /2026년 11월/ }).getAttribute("aria-pressed"), "true");
  await page.goto(url + "/#view=map&focus=" + encodeURIComponent(anchor));
  await details.getByRole("heading", { name: note.title }).waitFor();
  console.log("PASS: WebGL time layers, real search passage and page, cross-month links, back and mobile navigation");
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { const exited = once(server, "exit"); server.kill(); await exited; }
  await rm(work, { recursive: true, force: true });
}
