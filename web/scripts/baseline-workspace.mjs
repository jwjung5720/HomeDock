// Stage-1 baseline captures for the workspace redesign: the same memo, PDF and search at 1280 and 1440.
// Uses a temporary data folder (no real notes are touched) and the real Karakeep PDF read-only.
import { mkdtemp, mkdir, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { chromium } from "playwright-core";
const root = process.cwd(), work = await mkdtemp(join(tmpdir(), "refind-baseline-"));
const port = 15190, url = "http://127.0.0.1:" + port;
const out = resolve(root, process.argv[2] || "../docs/workspace/baseline");
await mkdir(out, { recursive: true });
await symlink(join(root, "dist"), join(work, "dist"));
await symlink(join(root, ".env.local"), join(work, ".env.local"));
const server = spawn(process.execPath, [join(root, "build/server/index.js")], { cwd: work, env: { ...process.env, NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), NAS_ROOTS: "", REFIND_DATA_DIR: join(work, "notes") }, stdio: ["ignore", "ignore", "pipe"] });
let browser;
try {
  for (let i = 0; i < 80 && !(await fetch(url + "/api/health").then((r) => r.ok, () => false)); i++) await delay(100);
  const docs = await fetch(url + "/api/items").then((r) => r.json());
  const pdf = docs.find((d) => d.kind === "pdf" && d.original);
  console.log("data: PDF =", pdf.title);
  browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
  for (const [width, height] of [[1280, 800], [1440, 900]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, locale: "ko-KR", timezoneId: "Asia/Seoul" });
    const p = await ctx.newPage(); p.setDefaultTimeout(8000);
    await p.goto(url); await p.getByRole("textbox", { name: "빠른 메모" }).waitFor();
    // six tabs: four memos, calendar, map
    for (let k = 1; k <= 3; k++) {
      await p.getByRole("button", { name: "새 메모 탭" }).click();
      await p.getByPlaceholder("제목 없음", { exact: true }).fill(`참고 메모 ${k} · 지난 학기 인터뷰 정리`);
      await p.getByRole("textbox", { name: "본문 (Markdown)" }).fill("짧은 메모");
    }
    await p.getByRole("button", { name: "새 메모 탭" }).click();
    await p.getByPlaceholder("제목 없음", { exact: true }).fill("사용자 재탐색 행동 연구 — 2학기 기말 보고서 초안 (인터뷰 3회차 반영)");
    const editor = p.getByRole("textbox", { name: "본문 (Markdown)" });
    await editor.fill("## 2. 관찰\n\n사람들은 자료를 다시 찾을 때 파일명보다 읽었던 문장을 먼저 떠올렸다. \n\n다음 단락에서는 이 경향이 검색 방식에 주는 영향을 정리한다.");
    await editor.click(); await p.keyboard.press("Control+Home");
    for (let i = 0; i < 3; i++) await p.keyboard.press("ArrowDown");
    await p.keyboard.press("End"); await p.keyboard.type("이 경향은 선행 연구에서도 보고되었다(");
    await p.waitForTimeout(900);
    await p.screenshot({ path: join(out, `editing-${width}.png`) });
    const editorBox = await editor.boundingBox();
    await p.keyboard.press("Control+k");
    await p.getByRole("textbox", { name: "검색", exact: true }).fill(pdf.title.split(/[_ .]/)[0]);
    const row = p.locator(`[data-source-id="${pdf.id}"]`); await row.waitFor();
    await p.screenshot({ path: join(out, `search-${width}.png`) });
    await row.click(); await p.locator("iframe").first().waitFor(); await p.waitForTimeout(1200);
    await p.screenshot({ path: join(out, `split-${width}.png`) });
    const splitBox = await editor.boundingBox().catch(() => null);
    const tabs = await p.getByRole("tab").allTextContents();
    console.log(`${width}: editor width alone ${Math.round(editorBox.width)}px, with source ${splitBox ? Math.round(splitBox.width) + "px" : "hidden"}; tabs ${tabs.length}: ${tabs.map((t) => t.slice(0, 14)).join(" | ")}`);
    await ctx.close();
  }
} finally {
  if (browser) await browser.close();
  if (server.exitCode === null) { const ended = once(server, "exit"); server.kill(); await ended; }
  await rm(work, { recursive: true, force: true });
}
