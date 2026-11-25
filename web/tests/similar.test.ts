import { describe, expect, it } from "vitest";
import { evidence, paragraphs } from "../server/similar.ts";

const HEADER = "한국대학교 경영학과 마케팅원론 2026학년도 2학기 담당교수 김교수 조교 이조교 연락처 마케팅원론 게시판";
const body = (topic: string) => [
  `${topic}에 대해 조사한 내용을 정리한다. 주요 사례로는 국내 기업과 해외 기업을 각각 하나씩 골랐다.`,
  `${topic}의 시사점은 다음과 같다. 첫째, 고객 접점을 늘린다. 둘째, 가격 정책을 단순하게 유지한다.`,
].join("\n\n");

describe("비슷한 글 근거", () => {
  it("splits paragraphs at blank lines and page breaks, keeping original offsets", () => {
    const t = "첫 문단은 여기까지 이어진다\n\n두 번째 문단도 충분히 길다\r\n\r\n------Page (0) Break------세 번째 문단은 페이지 뒤에 있다\n\n1";
    const ps = paragraphs(t).map((p) => t.slice(p.start, p.end));
    expect(ps).toEqual(["첫 문단은 여기까지 이어진다", "두 번째 문단도 충분히 길다", "세 번째 문단은 페이지 뒤에 있다"]);
  });
  it("cuts a long paragraph without losing text", () => {
    const long = Array.from({ length: 40 }, (_, i) => `${i}번째 문장은 이렇게 끝난다.`).join(" ");
    const ps = paragraphs(long);
    expect(ps.length).toBeGreaterThan(1);
    expect(ps.every((p) => p.end - p.start <= 600)).toBe(true);
    expect(ps.map((p) => long.slice(p.start, p.end)).join(" ")).toBe(long);
  });
  it("draft and final: the edited paragraphs are paired with each other", () => {
    const draft = `${HEADER}\n\n${body("브랜드 전략")}`;
    const final = `${HEADER}\n\n${body("브랜드 전략").replace("하나씩", "두 개씩").replace("단순하게", "명확하게")}`;
    const e = evidence(draft, final);
    const txt = (s: string, p: { start: number; end: number }) => s.slice(p.start, p.end);
    expect(e.pairs.length).toBe(3);
    for (const p of e.pairs) expect(p.a.index).toBe(p.b.index); // header↔header, 1↔1, 2↔2
    expect(txt(final, e.pairs.find((p) => p.a.index === 1)!.b)).toContain("두 개씩");
  });
  it("two different documents that only share a header: the header is the reason", () => {
    const a = `${HEADER}\n\n${body("브랜드 전략")}`;
    const b = `${HEADER}\n\n물류 창고의 재고 회전율을 계산하고 계절별 수요 변동을 표로 만든다.\n\n운송 비용을 줄이기 위한 경로 최적화 방법을 비교한다.`;
    const e = evidence(a, b);
    expect(e.pairs[0].a.index).toBe(0);
    expect(e.pairs[0].b.index).toBe(0);
    expect(e.pairs[0].share).toBeGreaterThan(0.7); // most of what they share is in the header
    expect(e.pairs.slice(1).every((p) => p.share < 0.3)).toBe(true);
  });
  it("reports the compared range for long documents", () => {
    const a = "가나다라마바사 아자차카타파하 ".repeat(1000);
    const e = evidence(a, a.slice(0, 3000));
    expect(e.used).toEqual({ a: 6000, b: 3000 });
    expect(e.total.a).toBe(a.length);
    expect(paragraphs(a).every((p) => p.end <= 6000)).toBe(true);
  });
  it("noisy keyword notes vs prose: the pair holding what they share still comes out", () => {
    const words = ["캠페인", "고객", "매장", "신뢰", "판매", "수선", "재방문", "경험", "브랜드", "광고", "회수", "포장"];
    const soup = Array.from({ length: 30 }, (_, i) => Array.from({ length: 18 }, (_, k) => words[(i * 7 + k * 5) % words.length]).join(" ")).join("\n");
    const prose = "누리 아웃도어는 새 옷 대신 수선 서비스를 광고했다. 재방문 고객 비율은 1.8배로 늘었고 브랜드 신뢰가 높아졌다.";
    const e = evidence(soup, prose);
    expect(e.pairs.length).toBeGreaterThan(0);
    expect(e.pairs[0].share).toBeGreaterThan(0.3);
  });
});
