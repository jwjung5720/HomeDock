// A semester of use, simulated: a temporary NAS folder with ~150 lecture notes, assignments and readings spread over
// Sept–Dec, 40 memos (some citing those files), and a student's tasks driven in Chrome at desktop and phone sizes.
// Writes only to a temporary folder; Karakeep is pointed at a closed port, so search runs on ReFind's own NAS index
// and nothing reaches the real library. Screenshots and a step log go to SHOTS (default: a temp folder).
// Run: npm run build && node scripts/sim-semester.mjs   (needs Chrome on CDP 9333)
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile, utimes, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const root = process.cwd(), work = await mkdtemp(join(tmpdir(), "refind-sim-"));
const port = Number(process.env.SIM_PORT || 15190), url = "http://127.0.0.1:" + port;
const shots = process.env.SHOTS || join(work, "shots");
await mkdir(shots, { recursive: true });
const log = [];
const step = (s) => { log.push(s); console.log("·", s); };

// ---- a semester of files
const COURSES = {
  데이터베이스: ["관계 모델과 키", "SQL 기초 SELECT", "조인과 서브쿼리", "정규화 1NF 2NF", "정규화 3NF BCNF", "이행 종속과 분해", "인덱스와 B+트리", "중간고사 정리", "트랜잭션과 ACID", "고립 수준", "동시성 제어와 잠금", "회복과 로그", "질의 최적화", "NoSQL 개요", "기말 정리"],
  운영체제: ["프로세스와 스레드", "CPU 스케줄링", "동기화와 세마포어", "교착 상태", "메모리 관리", "페이징", "가상 메모리와 페이지 교체", "중간고사 정리", "LRU와 FIFO 비교", "파일 시스템", "디스크 스케줄링", "입출력 시스템", "보호와 보안", "가상화", "기말 정리"],
  마케팅원론: ["마케팅 개념", "소비자 행동", "시장 세분화", "타깃팅과 포지셔닝", "브랜드 전략", "브랜드 자산", "제품 수명 주기", "중간고사 정리", "가격 전략", "유통 채널", "촉진 믹스", "디지털 마케팅", "고객 관계 관리", "사회적 책임 마케팅", "기말 정리"],
  경영통계: ["기술 통계", "확률의 기초", "확률 분포", "정규 분포", "표본 분포", "추정", "가설 검정", "중간고사 정리", "t 검정", "분산 분석", "상관 분석", "회귀 분석", "다중 회귀", "시계열", "기말 정리"],
};
const SENT = (c, t, w) => [
  `${c} ${w}주차 강의는 ${t}을(를) 다룬다.`,
  `교수님은 ${t}의 정의를 먼저 설명하고 예제로 넘어갔다.`,
  `${t}에서 가장 자주 틀리는 부분은 경계 조건이라고 강조했다.`,
  `시험에는 ${t}의 개념을 서술형으로 묻는 문제가 나올 수 있다.`,
  `참고 자료로 교재 ${w + 2}장을 읽어 오라고 했다.`,
  `질문: ${t}이(가) 이전 주차 내용과 어떻게 이어지는지 정리할 것.`,
  `정의를 외우기보다 왜 필요한지를 이해하는 것이 중요하다고 했다.`,
];
const EXTRA = {
  "이행 종속과 분해": "이행 종속은 A가 B를 결정하고 B가 C를 결정할 때 A가 C를 간접적으로 결정하는 관계다. 3NF는 기본키가 아닌 속성 사이의 이행 종속을 없앤다.",
  "고립 수준": "고립 수준은 READ UNCOMMITTED, READ COMMITTED, REPEATABLE READ, SERIALIZABLE 네 가지다. 팬텀 읽기는 SERIALIZABLE에서만 막힌다.",
  "LRU와 FIFO 비교": "LRU는 가장 오래 쓰이지 않은 페이지를 내보내고 FIFO는 가장 먼저 들어온 페이지를 내보낸다. 벨레이디의 모순은 FIFO에서만 생긴다.",
  "브랜드 자산": "브랜드 자산은 인지도, 연상, 지각된 품질, 충성도로 이루어진다고 아커는 설명했다.",
  "가설 검정": "유의수준 0.05에서 p값이 0.05보다 작으면 귀무가설을 기각한다. 제1종 오류는 참인 귀무가설을 기각하는 오류다.",
};
const files = [];
const start = Date.parse("2026-09-01T10:00:00+09:00");
for (const [ci, [course, topics]] of Object.entries(Object.entries(COURSES))) {
  topics.forEach((t, i) => {
    const w = i + 1;
    const body = [`# ${course} ${w}주차 · ${t}`, "", ...SENT(course, t, w), "", EXTRA[t] ?? "", "", `## 요약`, `${t} 핵심: 정의, 예시, 자주 틀리는 점.`].join("\n");
    files.push({ path: join(course, "강의노트", `${String(w).padStart(2, "0")}주차_${t.replace(/\s+/g, "_")}.md`), body, at: start + (i * 7 + Number(ci)) * 86_400_000 });
  });
  for (let k = 1; k <= 4; k++) files.push({ path: join(course, "과제", `과제${k}_${course}.txt`), body: `${course} 과제 ${k}\n\n제출 기한: ${9 + k}월 ${10 + k}일\n${topics[k * 3]}에 대해 2쪽 분량으로 정리하라. 정의와 예시를 포함하고, 출처를 밝힐 것.\n`, at: start + (k * 21 + Number(ci)) * 86_400_000 });
  for (let k = 1; k <= 18; k++) files.push({ path: join(course, "읽기자료", `읽기_${k}.txt`), body: `${course} 읽기 자료 ${k}\n\n이 글은 ${topics[k % 15]}의 정의와 활용 사례를 소개한다. 정의만 보면 단순하지만 실제 사례에서는 여러 조건이 겹친다.\n`, at: start + (k * 5 + Number(ci)) * 86_400_000 });
}
const nas = join(work, "학교NAS");
for (const f of files) {
  const p = join(nas, f.path);
  await mkdir(join(p, ".."), { recursive: true });
  await writeFile(p, f.body);
  await utimes(p, new Date(f.at), new Date(f.at));
}
step(`NAS 파일 ${files.length}개 생성`);

// ---- server: own data folder, Karakeep unreachable
await symlink(join(root, "dist"), join(work, "dist"));
if (await fetch(url + "/api/health").then(() => true, () => false)) throw Error(`Port ${port} is in use`);
const server = spawn(process.execPath, [join(root, "build/server/index.js")], {
  cwd: work, stdio: ["ignore", "ignore", "pipe"],
  env: { PATH: process.env.PATH, HOME: work, NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), NAS_ROOTS: "학교NAS=" + nas, REFIND_DATA_DIR: join(work, "data"), KARAKEEP_URL: "http://127.0.0.1:9", KARAKEEP_API_KEY: "sim-only" },
});
let errors = ""; server.stderr.on("data", (c) => (errors += c));
let browser;
const api = (p, init) => fetch(url + p, init).then((r) => r.json());
const post = (p, body) => api(p, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
try {
  for (let i = 0; i < 100 && !(await fetch(url + "/api/health").then((r) => r.ok, () => false)); i++) await delay(100);
  // indexing: every file read (the Karakeep upload fails, the text stays in ReFind's index)
  let st;
  for (let i = 0; i < 300; i++) {
    st = await api("/api/nas/status");
    const r = st.roots[0];
    if (r && r.files >= files.length && r.pending === 0 && !st.working) break;
    await delay(500);
  }
  step(`NAS 색인: ${JSON.stringify(st.roots[0])}`);

  // ---- 40 memos over the semester, a third citing a lecture note
  const cite = async (q, quote) => {
    // the file that holds the quote (searching its words, as a student would)
    const hit = (await api("/api/items?q=" + encodeURIComponent(quote.split(" ").slice(0, 3).join(" "))))[0];
    if (!hit) return "";
    const t = await api("/api/text/" + hit.id);
    const s = t.text.indexOf(quote);
    if (s < 0) return "";
    const h = new URLSearchParams({ open: hit.id, at: `${s}-${s + quote.length}`, rev: t.revision, quote });
    return `> ${quote}\n> — [${hit.title} · 1쪽](#${h})`;
  };
  const memos = [];
  const plans = [
    ["DB 정규화 정리", "3NF는 이행 종속을 없애는 단계다. 시험에 서술형으로 나올 것 같다.", "이행 종속과 분해", "3NF는 기본키가 아닌 속성 사이의 이행 종속을 없앤다."],
    ["트랜잭션 고립 수준", "팬텀 읽기를 막으려면 가장 높은 수준이 필요하다.", "고립 수준", "팬텀 읽기는 SERIALIZABLE에서만 막힌다."],
    ["페이지 교체 비교", "FIFO는 프레임을 늘려도 오히려 부재가 늘 수 있다.", "LRU와 FIFO 비교", "벨레이디의 모순은 FIFO에서만 생긴다."],
    ["브랜드 자산 과제 메모", "과제 2에서 아커 모델을 쓰기로 함.", "브랜드 자산", "브랜드 자산은 인지도, 연상, 지각된 품질, 충성도로 이루어진다고 아커는 설명했다."],
    ["통계 가설 검정", "p값 해석을 헷갈리지 말 것.", "가설 검정", "제1종 오류는 참인 귀무가설을 기각하는 오류다."],
  ];
  for (let i = 0; i < 40; i++) {
    const p = plans[i % plans.length];
    const c = i < 15 ? await cite(p[2].split(" ")[0] + " " + p[2].split(" ").slice(1).join(" "), p[3]) : "";
    const title = i < 5 ? p[0] : i % 7 === 0 ? "회의록" : `${Object.keys(COURSES)[i % 4]} ${1 + (i % 15)}주차 필기`;
    const body = `${p[1]}\n\n${c}\n\n- [ ] 복습하기\n- 다음 주 질문 준비`;
    memos.push(await post("/api/notes", { title, body }));
  }
  step(`메모 ${memos.length}개 (인용 ${memos.filter((m) => m.body.includes("#open=")).length}개)`);

  browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9333");
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, locale: "ko-KR", timezoneId: "Asia/Seoul" });
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    const problems = [];
    p.on("pageerror", (e) => problems.push(e.message));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push(m.text()));
    const shot = (name) => p.screenshot({ path: join(shots, `${width}-${name}.png`) });
    const t0 = Date.now();
    const task = async (name, fn) => {
      const s = Date.now();
      try { await fn(); step(`[${width}] ${name}: 성공 (${Date.now() - s}ms)`); }
      catch (e) { step(`[${width}] ${name}: 실패 — ${(e.message || "").split("\n")[0]}`); await shot(name + "-실패").catch(() => {}); }
    };
    await p.goto(url + "/#view=home");
    await p.getByRole("textbox", { name: "빠른 메모" }).waitFor();
    await shot("01-데스크");

    // T1: in class, write, look up last week's lecture, quote it
    await task("T1 수업 중 쓰다가 지난주 강의 인용", async () => {
      await p.getByRole("textbox", { name: "메모 제목" }).fill("DB 11주차 동시성 필기");
      await p.getByRole("textbox", { name: "빠른 메모" }).fill("잠금 기법은 고립 수준과 같이 봐야 한다.\n질문할 것");
      await p.getByRole("textbox", { name: "빠른 메모" }).press("Control+Home");
      await p.getByRole("textbox", { name: "빠른 메모" }).press("End");
      await p.getByRole("button", { name: /참고할 원문 찾기/ }).click();
      await p.getByRole("textbox", { name: "검색", exact: true }).fill("팬텀 읽기");
      await shot("02-검색");
      await p.locator("[data-source-id]").first().click();
      await p.getByRole("button", { name: "작성 중인 메모에 인용" }).click();
      await p.getByRole("textbox", { name: "본문 (Markdown)" }).waitFor();
      await p.waitForFunction(() => document.querySelector("textarea[aria-label='본문 (Markdown)']")?.value.includes("#open="));
      await shot("03-인용후");
    });
    // T2: before the exam, which of my paragraphs rest on the isolation-level lecture?
    await task("T2 시험 전 고립 수준 강의를 인용한 문단 보기", async () => {
      await p.goto(url + "/#view=home");
      await p.keyboard.press("Control+k");
      await p.getByRole("textbox", { name: "검색", exact: true }).fill("고립 수준");
      await p.locator("[data-source-id]").first().click();
      const r = p.getByRole("region", { name: "이 자료를 인용한 메모" });
      await r.getByRole("button", { name: /이 자료를 인용한 문단/ }).click();
      await shot("04-인용한문단");
      const n = await r.locator("li li").count();
      assert(n >= 2, "citing paragraphs: " + n);
    });
    // T3: a common word over the whole semester
    await task("T3 흔한 단어(정의)로 전체 결과", async () => {
      await p.goto(url + "/#view=all&q=" + encodeURIComponent("정의"));
      await p.locator("[data-more], [role=note]").first().waitFor({ timeout: 15000 }).catch(() => {});
      await shot("05-흔한단어");
      const more = await p.locator("[data-more]").count();
      step(`[${width}]   정의: 더 있음 표시 ${more ? "있음" : "없음"}`);
    });
    // T4: find a memo among 40 by a word in it
    await task("T4 메모 40개 중 '벨레이디' 메모 찾기", async () => {
      await p.goto(url + "/#view=home");
      await p.keyboard.press("Control+k");
      await p.getByRole("textbox", { name: "검색", exact: true }).fill("벨레이디");
      await shot("06-메모찾기");
      await p.locator(".desk-quick button[data-recent]").first().click();
      await p.getByRole("textbox", { name: "본문 (Markdown)" }).waitFor();
    });
    // T5: what did I do on a lecture day (calendar)
    await task("T5 캘린더에서 오늘 한 일", async () => {
      await p.goto(url + "/#view=calendar");
      await p.getByRole("region", { name: "이날 한 일" }).waitFor();
      await shot("07-캘린더");
    });
    // T6: the side list with 41 memos
    await task("T6 메모 목록 훑기", async () => {
      await p.goto(url + "/#view=notes");
      await p.waitForTimeout(800);
      await shot("08-메모목록");
    });
    // T7: map with a semester of files
    await task("T7 지도", async () => {
      await p.goto(url + "/#view=map");
      await p.locator(".rf-space").first().waitFor({ timeout: 15000 });
      await p.waitForTimeout(1500);
      await shot("09-지도");
    });
    step(`[${width}] 콘솔 문제 ${problems.length}개${problems.length ? ": " + problems.slice(0, 3).join(" | ") : ""} · 총 ${Date.now() - t0}ms`);
    await ctx.close();
  }
} finally {
  await browser?.close().catch(() => {});
  server.kill();
  await writeFile(join(shots, "log.txt"), log.join("\n") + (errors ? "\n\nserver stderr:\n" + errors.slice(-2000) : ""));
  console.log("shots:", shots);
  if (!process.env.KEEP) await rm(join(work, "학교NAS"), { recursive: true, force: true });
}
