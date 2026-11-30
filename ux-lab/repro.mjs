// Independent reproduction of the evaluator's findings: a fresh app and test data, scripted steps (not the AI
// users' logs), one screenshot per claim. Prints REPRODUCED / NOT REPRODUCED with what was measured.
// Run (from ~/refind/web): node ../ux-lab/repro.mjs [--tag r1]
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "../web/node_modules/playwright-core/index.mjs";
import { fakeKarakeep } from "./fake-karakeep.mjs";
import { seedMemos } from "./seed.mjs";

const lab = resolve(import.meta.dirname), web = resolve(lab, "../web");
const tag = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1] : "r1";
const out = join(lab, "runs", tag, "repro");
await mkdir(out, { recursive: true });
const work = await mkdtemp(join(tmpdir(), "ux-repro-"));
await cp(join(lab, "runs", tag, "_nas"), join(work, "학교NAS"), { recursive: true, preserveTimestamps: true });
await symlink(join(web, "dist"), join(work, "dist"));
const kk = fakeKarakeep(), kkPort = await kk.listen();
const port = 15900, url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(web, "build/server/index.js")], {
  cwd: work, stdio: ["ignore", "ignore", "pipe"],
  env: { PATH: process.env.PATH, HOME: work, NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), NAS_ROOTS: "학교NAS=" + join(work, "학교NAS"), REFIND_DATA_DIR: join(work, "data"), KARAKEEP_URL: `http://127.0.0.1:${kkPort}`, KARAKEEP_API_KEY: "lab-only" },
});
const results = [];
const note = (id, ok, what) => { results.push({ id, reproduced: ok, what }); console.log(`${id}: ${ok ? "REPRODUCED" : "NOT REPRODUCED"} — ${what}`); };
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
try {
  for (let i = 0; i < 100 && !(await fetch(url + "/api/health").then((r) => r.ok, () => false)); i++) await delay(100);
  for (let i = 0; i < 400; i++) { const s = await fetch(url + "/api/nas/status").then((r) => r.json()); if (s.roots[0]?.files > 0 && s.roots[0].pending === 0 && !s.working) break; await delay(250); }
  await seedMemos(url, join(work, "data", "notes.db"));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "ko-KR", timezoneId: "Asia/Seoul" });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const shot = (n) => p.screenshot({ path: join(out, n + ".png") });
  const api = (q) => fetch(url + q).then((r) => r.json());

  // B2: the Ctrl K palette says nothing matches while 모든 결과 보기 finds the answer
  {
    const palette = await api("/api/items?q=" + encodeURIComponent("브랜드 가치"));
    const all = await api("/api/ask?q=" + encodeURIComponent("브랜드 가치"));
    await p.goto(url + "/#view=home"); await delay(800);
    await p.keyboard.press("Control+k"); await p.getByRole("textbox", { name: "검색", exact: true }).fill("브랜드 가치"); await delay(1200); await shot("B2-palette");
    note("B2", palette.length === 0 && all.items.length > 0, `팔레트(/api/items) ${palette.length}건, 전체 결과(/api/ask) ${all.items.length}건 · 1위 ${all.items[0]?.title}`);
    await p.keyboard.press("Escape");
  }
  // B1: folder view file names cut to a character or two
  {
    await p.goto(url + "/#view=folders"); await delay(800);
    for (const d of ["마케팅원론", "강의노트"]) { await p.getByText(d, { exact: true }).first().click().catch(() => {}); await delay(700); }
    await shot("B1-folder");
    const w = await p.evaluate(() => { const el = [...document.querySelectorAll("span,div,p,b")].find((e) => /^\d\d주차_/.test((e.textContent || "").trim()) && e.children.length === 0); return el ? { shown: Math.round(el.clientWidth), full: el.scrollWidth, text: el.textContent.trim() } : null; });
    note("B1", !!w && w.full > w.shown + 20, w ? `이름 칸 ${w.shown}px, 이름 전체 ${w.full}px ("${w.text}")` : "파일 이름을 찾지 못함");
  }
  // B5: a one-character term ("3") paints digits inside other numbers
  {
    const it = (await api("/api/items?q=" + encodeURIComponent("데이터베이스 과제 3")))[0];
    const segs = it?.passage?.segs ?? [];
    const painted = segs.filter((s) => s.hit).map((s) => s.t);
    // "과제 3" is a right hit; the bug was a second "3" painted inside "23:59"
    note("B5", painted.filter((t) => t === "3").length > 1, `강조된 조각: ${JSON.stringify(painted.slice(0, 8))} · 글: ${segs.map((s) => s.t).join("").slice(0, 80)}`);
  }
  // F1 / map in the middle of 모든 결과: width left for the result list at 1280
  {
    await p.goto(url + "/#view=all&q=" + encodeURIComponent("정규화")); await delay(2000); await shot("F1-all-results");
    const list = await p.evaluate(() => { const el = document.querySelector('[aria-label="검색 결과"]') || document.querySelector("h2.sr-only")?.parentElement; return el ? Math.round(el.getBoundingClientRect().width) : null; });
    const rows = await p.evaluate(() => { const vh = innerHeight; return [...document.querySelectorAll("[data-source-id], h3")].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= vh; }).length; });
    note("F1", list !== null && list < 420, `결과 목록 폭 ${list}px, 첫 화면에 다 보이는 결과 약 ${rows}개 (1280×800)`);
    // F2: lectures about 정규화 that don't use the word
    const all = await api("/api/ask?q=" + encodeURIComponent("정규화"));
    const has6 = all.items.some((i) => /06주차/.test(i.title));
    // since r3 the results end with what the top results are tied to on the map: is 6주차 shown there?
    const tied = await p.evaluate(() => [...document.querySelectorAll('[aria-label="검색어는 없지만 이어진 자료"] li')].map((li) => li.textContent?.trim() ?? ""));
    const tied6 = tied.some((t) => /06주차/.test(t));
    const head = await p.evaluate(() => document.querySelector("h1")?.parentElement?.querySelector("span")?.textContent ?? "");
    note("F2", !has6 && !tied6, `"정규화" 결과 ${all.items.length}건, 6주차(이행 종속과 분해) 낱말 결과 포함 ${has6 ? "예" : "아니오"}, "검색어는 없지만 이어진 자료"에 ${tied6 ? "있음" : "없음"} (${tied.length}건) · 머리 "${head}" — 6주차 글에는 '정규화'라는 낱말이 없음`);
  }
  // B8: the 비교 button in the detail column
  {
    await p.locator("[data-source-id]").first().click().catch(() => {}); await delay(1200);
    await p.getByRole("button", { name: /원문 .*열기|원문 열기/ }).first().click().catch(() => {}); await delay(1500); await shot("B8-detail"); // as in the session: the original opened beside it
    const clip = await p.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "비교"); if (!b) return null;
      const r = b.getBoundingClientRect(); let a = b.parentElement;
      while (a && getComputedStyle(a).overflowX === "visible") a = a.parentElement;
      const box = a ? a.getBoundingClientRect() : { right: innerWidth };
      return { right: Math.round(r.right), boxRight: Math.round(box.right), shown: Math.max(0, Math.round(Math.min(r.right, box.right) - r.left)), w: Math.round(r.width) };
    });
    note("B8", !!clip && clip.shown < clip.w, clip ? `비교 버튼 폭 ${clip.w}px 중 보이는 부분 ${clip.shown}px (버튼 오른쪽 ${clip.right}px, 담는 칸 오른쪽 ${clip.boxRight}px)` : "비교 버튼 없음");
  }
  // B4 + F4: quote from the desk, then give the memo a title: the status line and the quoted range
  {
    await p.goto(url + "/#view=home"); await delay(800);
    await p.getByRole("textbox", { name: "빠른 메모" }).fill("시험 정리: ");
    await p.keyboard.press("Control+k"); await p.getByRole("textbox", { name: "검색", exact: true }).fill("제1종 오류");
    await p.locator("[data-source-id]").first().click(); await p.getByRole("button", { name: "작성 중인 메모에 인용" }).click();
    await p.getByRole("textbox", { name: "본문 (Markdown)" }).waitFor();
    const body = await p.getByRole("textbox", { name: "본문 (Markdown)" }).evaluate(e => e.value);
    const quoted = (body.match(/^> (.*)$/m) || [])[1] || "";
    note("F4", quoted.length > "제1종 오류는 참인 귀무가설을 기각하는 오류이고".length + 20, `인용된 글 ${quoted.length}자: "${quoted.slice(0, 90)}…" (사용자가 범위를 고르는 단계 없음)`);
    const title = p.getByPlaceholder("제목 없음", { exact: true });
    await title.fill("통계 시험 정리"); await delay(1500); await shot("B4-status");
    const status = await p.getByText(/에 붙였어요/).first().textContent().catch(() => "");
    note("B4", /제목 없음/.test(status), `원문 쪽 문구: "${status}" (메모 제목은 '통계 시험 정리')`);
    // F5: the raw link in the editor
    // what the editor shows, not what it stores: since r3 a link shows only its words away from the caret
    await title.click(); await delay(300);
    const shown = await p.getByRole("textbox", { name: "본문 (Markdown)" }).evaluate((e) => e.innerText);
    const linkChars = (shown.match(/\]\(#open=[^)]*\)|#open=\S*/) || [""])[0].length;
    note("F5", linkChars > 150, `편집 칸에 보이는 근거 링크 주소 ${linkChars}자 (저장된 주소 ${(body.match(/\]\(#open=[^)]*\)/) || [""])[0].length}자) · 보이는 줄: "${shown.split("\n").find((l) => /—/.test(l)) ?? ""}"`);
    // F4b: dragging over part of the shown quote quotes only that part (a real mouse drag over the words)
    {
      const want = "제1종 오류는 참인 귀무가설을 기각하는 오류";
      await p.goto(url + "/#view=home"); await delay(800);
      await p.getByRole("textbox", { name: "빠른 메모" }).fill("범위 시험: ");
      await p.keyboard.press("Control+k"); await p.getByRole("textbox", { name: "검색", exact: true }).fill("제1종 오류");
      await p.locator("[data-source-id]").first().click(); await p.getByRole("button", { name: "작성 중인 메모에 인용" }).waitFor();
      const box = await p.evaluate((w) => {
        // in the original's text below the quote (where a person drags); the words may be split over <mark> pieces
        for (const el of document.querySelectorAll("div.whitespace-pre-wrap")) {
          const nodes = []; const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n, all = "";
          while ((n = walker.nextNode())) { nodes.push([n, all.length]); all += n.textContent; }
          const i = all.indexOf(w); if (i < 0) continue;
          const at = (k) => { let best = nodes[0]; for (const x of nodes) if (x[1] <= k) best = x; return [best[0], k - best[1]]; };
          const r = document.createRange();
          const [s1, o1] = at(i); r.setStart(s1, o1); r.setEnd(s1, o1 + 1); const a = r.getBoundingClientRect();
          const [s2, o2] = at(i + w.length - 1); r.setStart(s2, o2); r.setEnd(s2, o2 + 1); const b = r.getBoundingClientRect();
          if (!a.width || !b.width) continue; // clamped out of sight
          return { x1: a.left + 1, y1: a.top + a.height / 2, x2: b.right - 1, y2: b.top + b.height / 2 };
        }
        return null;
      }, want);
      let quoted2 = "";
      if (box) {
        await p.mouse.move(box.x1, box.y1); await p.mouse.down(); await p.mouse.move(box.x2, box.y2, { steps: 8 }); await p.mouse.up(); await delay(300);
        await shot("F4b-picked");
        await p.getByRole("button", { name: "작성 중인 메모에 인용" }).click();
        await p.getByRole("textbox", { name: "본문 (Markdown)" }).waitFor(); await delay(800);
        quoted2 = ((await p.getByRole("textbox", { name: "본문 (Markdown)" }).evaluate(e => e.value)).match(/^> (.*)$/m) || [])[1] || "";
      }
      note("F4b", quoted2 !== want, `끌어서 고른 부분 인용: "${quoted2}" (원한 것: "${want}")${box ? "" : " · 고를 글을 화면에서 못 찾음"}`);
    }
  }
  // B3 (+F6): Enter at the end of a checklist line continues the list; one line break joins lines in the preview
  {
    const n = await fetch(url + "/api/notes", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ title: "목록 시험", body: "LRU가 보통 낫다.\n할 일\n- [ ] 복습하기" }) }).then((r) => r.json());
    await p.goto(url + "/#view=notes&note=" + n.id); const ed = p.getByRole("textbox", { name: "본문 (Markdown)" }); await ed.waitFor();
    await ed.click(); await p.keyboard.press("Control+End"); await p.keyboard.type("\n고립 수준 네 가지"); await delay(300);
    const v = await ed.evaluate((e) => e.value);
    note("B3", /- \[ \] 고립 수준/.test(v), `입력 "\\n고립 수준 네 가지" → 마지막 줄 "${v.split("\n").pop()}" (목록 이어쓰기)`);
    await p.getByRole("button", { name: "미리보기", exact: true }).click(); await delay(500); await shot("F6-preview");
    const joined = await p.evaluate(() => [...document.querySelectorAll(".rf-note-preview p")].some((e) => /낫다\.[ \t]*할 일/.test(e.innerText ?? e.textContent ?? ""))); // innerText: a <br> is a line break
    note("F6", joined, `미리보기에서 "LRU가 보통 낫다." 다음 줄 "할 일"이 한 문단으로 붙음: ${joined ? "예" : "아니오"}`);
  }
  await ctx.close();
  // B7 + F9: phone
  {
    const ph = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
    const q = await ph.newPage(); q.setDefaultTimeout(8000);
    const n = (await (await fetch(url + "/api/notes?limit=1")).json()).notes[0];
    await q.goto(url + "/#view=notes&note=" + n.id); await q.getByRole("textbox", { name: "본문 (Markdown)" }).waitFor(); await delay(800);
    await q.screenshot({ path: join(out, "B7-phone-toolbar.png") });
    // lines the label text takes (a fixed-height button keeps its height while its text wraps)
    const wrapped = await q.evaluate(() => [...document.querySelectorAll("button,[data-save]")].filter((b) => /내보내기|이전 버전|지우기|저장됨/.test(b.textContent || "")).map((b) => {
      const r = document.createRange(); r.selectNodeContents(b); const tops = new Set([...r.getClientRects()].filter((x) => x.width > 2).map((x) => Math.round(x.top)));
      return { t: b.textContent.trim(), lines: tops.size };
    }));
    note("B7", wrapped.some((b) => b.lines > 1), `390px 도구줄 글자 줄 수 ${JSON.stringify(wrapped)}`);
    const pdf = (await (await fetch(url + "/api/items?q=" + encodeURIComponent("정규화 1NF"))).json()).find((i) => i.kind === "pdf");
    if (pdf) {
      await q.goto(url + "/#open=" + encodeURIComponent(pdf.id)); await delay(2500); await q.screenshot({ path: join(out, "F9-phone-pdf.png") });
      const fw = await q.evaluate(() => { const f = document.querySelector("iframe"); return f ? Math.round(f.getBoundingClientRect().width) : null; });
      note("F9", fw !== null && fw < 380, `휴대폰 PDF 보기 폭 ${fw}px (A4 595pt를 이 폭에 맞춰 축소, 확대 버튼은 PDF 뷰어 안에만)`);
    }
    await ph.close();
  }
  // evaluator's open question: same sentences in memos of different courses — the test data, or the app?
  {
    const notes = (await api("/api/notes?limit=100")).notes;
    const bodies = await Promise.all(notes.map((n) => api("/api/notes/" + n.id)));
    const os = bodies.filter((b) => b.title.startsWith("운영체제") && b.body.includes("3NF"));
    note("D1(데이터)", os.length > 0, `운영체제 메모 중 '3NF' 문장이 든 것 ${os.length}개 — 시험 데이터(seed.mjs가 과목과 무관하게 같은 문장을 돌려 씀)이지 앱 문제가 아님`);
  }
} finally {
  await writeFile(join(out, "results.json"), JSON.stringify(results, null, 2));
  await browser.close().catch(() => {});
  server.kill(); await kk.close();
  await rm(work, { recursive: true, force: true });
}
