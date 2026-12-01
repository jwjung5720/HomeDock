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
  await page.route("**/api/map", (route) => route.fulfill({ json: {
    basis: "project", groups: [], nodes: [
      { id: anchor, title: note.title, kind: "note", date: "2026-12-02", group: "메모", where: { label: "메모" } },
      { id: source, title: "지도 테스트 PDF", kind: "pdf", date: "2026-12-01", group: "NAS", where: { label: "NAS" }, preview: "프로젝트 실험의 원문 데이터" },
      { id: "similar", title: "연결된 참고 자료", kind: "pdf", date: "2026-11-30", group: "자료함", where: { label: "자료함" } },
      { id: "other", title: "연결 없는 자료", kind: "link", date: "2026-11-30", group: "자료함", where: { label: "자료함" } },
    ], links: [{ a: anchor, b: source, type: "evidence", score: 1 }, { a: anchor, b: "similar", type: "similar", score: 0.8 }],
  } }));
  await page.goto(url + "/#view=map");
  const map = page.getByRole("region", { name: "3D 자료 지도" });
  const starts = map.getByRole("region", { name: "출발 자료 선택" });
  await starts.getByRole("heading", { name: "어떤 자료에서 시작할까요?" }).waitFor();
  assert.equal(await map.getByLabel("회전 가능한 3D 지도").count(), 0);
  await starts.getByRole("button", { name: new RegExp(note.title) }).click();
  const branch = map.getByRole("button", { name: "지도 테스트 PDF 중심으로 보기" });
  await branch.waitFor();
  const canvas = map.getByLabel("회전 가능한 3D 지도");
  assert.equal(await canvas.evaluate((el) => el instanceof HTMLCanvasElement && !!el.getContext("webgl2")), true);
  const area = await canvas.boundingBox();
  const before = await branch.boundingBox();
  await page.mouse.move(area.x + area.width * .5, area.y + area.height * .75);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * .65, area.y + area.height * .74, { steps: 8 });
  await page.mouse.up();
  const rotated = await branch.boundingBox();
  assert(rotated && Math.hypot(rotated.x - before.x, rotated.y - before.y) > 5, "projected labels must move when orbiting");
  await map.getByRole("button", { name: "시점 초기화" }).click();
  if (process.env.REFIND_MAP_SHOT) await page.screenshot({ path: process.env.REFIND_MAP_SHOT });
  await map.getByRole("button", { name: "인용", exact: true }).click();
  assert.equal(await map.getByRole("button", { name: "연결된 참고 자료 중심으로 보기" }).count(), 0);
  assert.equal(await map.getByRole("button", { name: "연결 없는 자료 중심으로 보기" }).count(), 0);
  await branch.click();
  await map.getByRole("button", { name: note.title + " 중심으로 보기" }).waitFor();
  await map.getByText("프로젝트 실험의 원문 데이터", { exact: true }).waitFor();
  await map.getByText(/이 메모가 인용한 원문/).last().waitFor();
  await map.locator(".rf-float-stage").click({ button: "right", position: { x: 12, y: 12 } });
  await branch.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await branch.waitFor();
  const small = await branch.boundingBox();
  assert(small && small.x >= 0 && (small.x + small.width) <= 390, "projected label should fit the mobile viewport");
  await page.setViewportSize({ width: 1280, height: 850 });
  const searchMap = map.getByRole("textbox", { name: "지도에서 시작할 자료 찾기" });
  await searchMap.fill("연결 없는");
  await searchMap.press("Enter");
  await map.getByText("연결된 자료 없음", { exact: true }).waitFor();
  await page.goto(url + "/#view=map&focus=" + encodeURIComponent(anchor));
  await branch.waitFor();
  assert.equal(await starts.count(), 0);
  console.log("PASS: choose a starting point before WebGL, orbit, filter, open source previews, and preserve direct entry");
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { const exited = once(server, "exit"); server.kill(); await exited; }
  await rm(work, { recursive: true, force: true });
}
