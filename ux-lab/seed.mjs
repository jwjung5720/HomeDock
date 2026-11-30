// Test data for the experiment (no personal data): one student's semester.
// - NAS: 4 courses × 15 weekly lectures (데이터베이스 as 2-page PDFs, the rest Markdown), 4 assignments and
//   18 readings per course, dated across the term (Aug 31 – Nov 27, 2026).
// - 40 memos written over the term, a third quoting a lecture with an evidence link.
import { mkdir, writeFile, utimes } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const COURSES = {
  데이터베이스: ["관계 모델과 키", "SQL 기초 SELECT", "조인과 서브쿼리", "정규화 1NF 2NF", "정규화 3NF BCNF", "이행 종속과 분해", "인덱스와 B+트리", "중간고사 정리", "트랜잭션과 ACID", "고립 수준", "동시성 제어와 잠금", "회복과 로그", "질의 최적화", "NoSQL 개요", "기말 정리"],
  운영체제: ["프로세스와 스레드", "CPU 스케줄링", "동기화와 세마포어", "교착 상태", "메모리 관리", "페이징", "가상 메모리와 페이지 교체", "중간고사 정리", "LRU와 FIFO 비교", "파일 시스템", "디스크 스케줄링", "입출력 시스템", "보호와 보안", "가상화", "기말 정리"],
  마케팅원론: ["마케팅 개념", "소비자 행동", "시장 세분화", "타깃팅과 포지셔닝", "브랜드 전략", "브랜드 자산", "제품 수명 주기", "중간고사 정리", "가격 전략", "유통 채널", "촉진 믹스", "디지털 마케팅", "고객 관계 관리", "사회적 책임 마케팅", "기말 정리"],
  경영통계: ["기술 통계", "확률의 기초", "확률 분포", "정규 분포", "표본 분포", "추정", "가설 검정", "중간고사 정리", "t 검정", "분산 분석", "상관 분석", "회귀 분석", "다중 회귀", "시계열", "기말 정리"],
};
const DETAIL = {
  "이행 종속과 분해": "이행 종속은 A가 B를 결정하고 B가 C를 결정할 때 A가 C를 간접적으로 결정하는 관계다. 3NF는 기본키가 아닌 속성 사이의 이행 종속을 없앤다. 분해할 때는 무손실 조인과 종속성 보존을 함께 확인한다.",
  "고립 수준": "고립 수준은 READ UNCOMMITTED, READ COMMITTED, REPEATABLE READ, SERIALIZABLE 네 가지다. 더티 읽기는 READ COMMITTED부터 막히고, 팬텀 읽기는 SERIALIZABLE에서만 막힌다.",
  "정규화 1NF 2NF": "1NF는 모든 속성이 원자값을 갖게 한다. 2NF는 기본키의 일부에만 종속되는 부분 종속을 없앤다. 정규화의 목적은 삽입·삭제·갱신 이상을 막는 것이다.",
  "정규화 3NF BCNF": "BCNF는 모든 결정자가 후보키가 되도록 한다. 3NF보다 엄격하지만 종속성 보존이 깨질 수 있다.",
  "교착 상태": "교착 상태의 네 가지 필요조건은 상호 배제, 점유와 대기, 비선점, 순환 대기다. 은행원 알고리즘은 회피 기법이다.",
  "LRU와 FIFO 비교": "LRU는 가장 오래 쓰이지 않은 페이지를 내보내고 FIFO는 가장 먼저 들어온 페이지를 내보낸다. 벨레이디의 모순은 FIFO에서만 생긴다. LRU는 보통 성능이 낫지만 구현 비용이 크다.",
  "브랜드 자산": "브랜드 자산은 인지도, 연상, 지각된 품질, 충성도로 이루어진다고 아커는 설명했다. 켈러는 고객 기반 브랜드 자산 모델을 제시했다.",
  "가설 검정": "유의수준 0.05에서 p값이 0.05보다 작으면 귀무가설을 기각한다. 제1종 오류는 참인 귀무가설을 기각하는 오류이고, 제2종 오류는 거짓인 귀무가설을 기각하지 못하는 오류다.",
  // an invented fact no model can know beforehand (goal G9): found only by searching the material
  "촉진 믹스": "교수님은 가상의 음료 브랜드 '푸른새벽' 광고를 예로 들며, 소비자는 같은 광고를 세 번쯤 봐야 사게 된다는 '3노출 규칙'을 설명했다. 광고, 판매 촉진, PR, 인적 판매를 섞는 비율은 제품 수명 주기에 따라 달라진다.",
  "회귀 분석": "단순 회귀에서 결정계수는 독립변수가 종속변수의 변동을 얼마나 설명하는지 나타낸다.",
};
const lines = (c, t, w) => [
  `${c} ${w}주차 강의는 ${t}을(를) 다룬다.`,
  `교수님은 ${t}의 정의를 먼저 설명하고 예제로 넘어갔다.`,
  DETAIL[t] ?? `${t}의 핵심은 정의와 적용 조건을 함께 기억하는 것이다.`,
  `${t}에서 가장 자주 틀리는 부분은 경계 조건이라고 강조했다.`,
  `시험에는 ${t}의 개념을 서술형으로 묻는 문제가 나올 수 있다.`,
  `참고 자료로 교재 ${w + 2}장을 읽어 오라고 했다.`,
];
const DUE = ["9월 22일", "10월 20일", "11월 17일", "12월 8일"];
const START = Date.parse("2026-08-31T10:00:00+09:00");
const day = (d) => START + d * 86_400_000;

/** writes the NAS folder; PDFs are printed by the given Playwright page */
export async function makeNas(dir, page) {
  const out = [];
  const put = async (rel, data, at) => {
    const p = join(dir, rel);
    await mkdir(join(p, ".."), { recursive: true });
    await writeFile(p, data);
    await utimes(p, new Date(at), new Date(at));
    out.push(rel);
  };
  for (const [ci, [course, topics]] of Object.entries(COURSES).entries()) {
    for (const [i, t] of topics.entries()) {
      const w = i + 1, at = day(i * 6 + ci);
      const name = `${String(w).padStart(2, "0")}주차_${t.replace(/\s+/g, "_")}`;
      if (course === "데이터베이스") {
        const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
        const html = `<html><head><meta charset="utf-8"><style>body{font-family:'Noto Sans CJK KR','Noto Sans CJK TC',sans-serif;font-size:15px;line-height:1.7;margin:48px}h1{font-size:22px}.p{page-break-before:always}</style></head><body>
          <h1>${esc(course)} ${w}주차 · ${esc(t)}</h1>${lines(course, t, w).slice(0, 3).map((l) => `<p>${esc(l)}</p>`).join("")}
          <div class="p"><h2>계속</h2>${lines(course, t, w).slice(3).map((l) => `<p>${esc(l)}</p>`).join("")}<p>요약: ${esc(t)}의 정의, 예시, 자주 틀리는 점.</p></div></body></html>`;
        await page.setContent(html);
        await put(join(course, "강의자료", name + ".pdf"), await page.pdf({ format: "A4" }), at);
      } else {
        await put(join(course, "강의노트", name + ".md"), [`# ${course} ${w}주차 · ${t}`, "", ...lines(course, t, w), "", "## 요약", `${t}: 정의, 예시, 자주 틀리는 점.`].join("\n"), at);
      }
    }
    for (let k = 1; k <= 4; k++)
      await put(join(course, "과제", `과제${k}_안내.txt`), `${course} 과제 ${k}\n\n제출 기한: ${DUE[k - 1]} 23:59\n${topics[k * 3]}에 대해 2쪽 분량으로 정리하라. 정의와 예시를 포함하고, 출처를 밝힐 것.\n`, day(k * 21 - 14 + ci));
    for (let k = 1; k <= 18; k++)
      await put(join(course, "읽기자료", `읽기_${String(k).padStart(2, "0")}.txt`), `${course} 읽기 자료 ${k}\n\n이 글은 ${topics[k % 15]}의 정의와 활용 사례를 소개한다. 정의만 보면 단순하지만 실제 사례에서는 여러 조건이 겹친다.\n`, day(k * 5 + ci));
  }
  return out;
}

const PLANS = [
  ["DB 정규화 정리", "3NF는 이행 종속을 없애는 단계다. 시험에 서술형으로 나올 것 같다.", "3NF는 기본키가 아닌 속성 사이의 이행 종속을 없앤다."],
  ["트랜잭션 고립 수준", "팬텀 읽기를 막으려면 가장 높은 수준이 필요하다.", "팬텀 읽기는 SERIALIZABLE에서만 막힌다."],
  ["페이지 교체 비교", "FIFO는 프레임을 늘려도 오히려 부재가 늘 수 있다.", "벨레이디의 모순은 FIFO에서만 생긴다."],
  ["브랜드 과제 아이디어", "과제 3에서 브랜드 자산 모델을 쓰기로 함.", null],
  ["통계 스터디 메모", "p값 해석을 헷갈리지 말 것. 다음 스터디 때 예제 풀기.", null],
];

/** 40 memos through the app's API (citations point at real places), then dated across the term in notes.db */
export async function seedMemos(url, notesDb) {
  const api = (p, init) => fetch(url + p, init).then((r) => r.json());
  const post = (p, body) => api(p, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
  const cite = async (quote) => {
    const hits = await api("/api/items?q=" + encodeURIComponent(quote.split(" ").slice(0, 3).join(" ")));
    for (const hit of hits) {
      const t = await api("/api/text/" + hit.id);
      const s = (t.text || "").indexOf(quote);
      if (s < 0) continue;
      const h = new URLSearchParams({ open: hit.id, at: `${s}-${s + quote.length}`, rev: t.revision, quote });
      return `> ${quote}\n> — [${hit.title} · 1쪽](#${h})`;
    }
    return "";
  };
  const made = [];
  const names = Object.keys(COURSES);
  for (let i = 0; i < 40; i++) {
    const p = PLANS[i % PLANS.length];
    const c = i < 15 && p[2] ? await cite(p[2]) : "";
    const title = i < 5 ? p[0] : i % 9 === 0 ? "팀플 회의록" : `${names[i % 4]} ${1 + (i % 13)}주차 필기`;
    const body = i < 5 ? `${p[1]}\n\n${c}\n\n- [ ] 복습하기` : `${names[i % 4]} 수업 필기.\n\n${p[1]}\n\n${c}\n\n- [ ] 다음 주 질문 준비`;
    made.push(await post("/api/notes", { title, body: body.replace(/\n{3,}/g, "\n\n") }));
  }
  // written over the term: the newest a day ago, the oldest in early September
  const db = new DatabaseSync(notesDb);
  made.forEach((m, i) => {
    const at = new Date(Date.parse("2026-11-29T21:00:00+09:00") - i * 2.1 * 86_400_000).toISOString();
    db.prepare("UPDATE notes SET created_at = ?, updated_at = ? WHERE id = ?").run(at, at, m.id);
  });
  db.close();
  return made;
}
