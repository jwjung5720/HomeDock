import { describe, expect, it } from "vitest";
import { cleanText, findPassage, highlightAll, pdfPageCount, quoteForPlace, stripHtml } from "../shared/match.ts";

// Real text Karakeep 0.34.1 extracted from the test files on 2026-11-19
const OCR = "orot.coffee - 211\n\n=\n\n한 잔 에\n한 잔\n\n=\n\nㅎ 르\not 그 그\n\n컵 홀더 10 개 를 모아 오시면\n나무 한 그 루 를 심 어 요\n";
const PDF =
  "마케팅원론 3주차 · 브랜드 전략과 신뢰\r\n이번 주에는 브랜드가 고객의 신뢰를 얻는 방식을 다룬다.\r\n----------------Page (0) Break----------------\r\n사례 3. 누리 아웃도어\r\n누리 아웃도어는 새 옷 대신 수선 서비스를 광고했다.\r\n----------------Page (1) Break----------------\r\n";

describe("findPassage", () => {
  it("matches joined query against OCR text split into syllables", () => {
    const p = findPassage(OCR, "컵홀더")!;
    expect(p.segs.find((s) => s.hit)!.t).toBe("컵 홀더");
    expect(p.page).toBeNull();
  });
  it("finds the PDF page of the match", () => {
    expect(findPassage(PDF, "수선 서비스")!.page).toBe(2);
    expect(findPassage(PDF, "마케팅원론")!.page).toBe(1);
  });
  it("does not borrow a match or snippet from an adjacent PDF page", () => {
    const text = "겉표지의 백업\n----------------Page (0) Break----------------\n백업 복구 순서\n";
    const p = findPassage(text, "백업 복구")!;
    expect(p.page).toBe(2);
    expect(p.segs.filter((s) => s.hit).map((s) => s.t)).toEqual(["백업", "복구"]);
    expect(p.segs.map((s) => s.t).join("")).not.toContain("겉표지");
  });
  it("uses the end marker's absolute page in an extracted chunk", () => {
    const p = findPassage("중간부터 시작하는 PDF 본문\n----------------Page (8) Break----------------\n", "본문")!;
    expect(p.page).toBe(9);
  });
  it("prefers the window where most terms meet", () => {
    const t = "누리 하나. " + "가".repeat(300) + " 누리 아웃도어 수선";
    const p = findPassage(t, "누리 수선")!;
    expect(p.segs.filter((s) => s.hit).map((s) => s.t)).toEqual(["누리", "수선"]);
  });
  it("hides page markers and handles no match / empty query", () => {
    const p = findPassage(PDF, "신뢰")!;
    expect(p.segs.map((s) => s.t).join("")).not.toContain("Break");
    expect(findPassage(PDF, "없는말")).toBeNull();
    expect(findPassage(PDF, "   ")).toBeNull();
    expect(findPassage(null, "x")).toBeNull();
  });
  it("normalizes NFD Hangul from macOS files", () => {
    const nfd = "검색 색인을 다시 만들었다.".normalize("NFD");
    expect(findPassage(nfd, "색인")!.segs.some((s) => s.hit && s.t === "색인")).toBe(true);
  });
  it("treats regex characters in the query literally", () => {
    expect(findPassage("가격 (3,300엔)", "(3,300엔)")!.segs.some((s) => s.hit)).toBe(true);
  });
});

describe("highlightAll / cleanText / stripHtml", () => {
  it("marks every occurrence and keeps all text", () => {
    const segs = highlightAll("검색 색인을, 또 검색", "검색");
    expect(segs.filter((s) => s.hit)).toHaveLength(2);
    expect(segs.map((s) => s.t).join("")).toBe("검색 색인을, 또 검색");
  });
  it("removes page markers and CRLF", () => {
    expect(cleanText(PDF)).not.toMatch(/Break|\r/);
  });
  it("strips tags, scripts and entities", () => {
    expect(stripHtml("<p>새활용 &amp; <b>업사이클</b></p><script>x()</script>")).toBe("새활용 & 업사이클");
  });
});

describe("joined Korean compounds", () => {
  it("splits 브랜드사례 into 브랜드 + 사례 when only the parts occur", () => {
    const p = findPassage("이 브랜드의 대표 사례는 다음과 같다", "브랜드사례")!;
    expect(p.segs.filter((s) => s.hit).map((s) => s.t)).toEqual(["브랜드", "사례"]);
  });
  it("keeps the whole term when it occurs as is", () => {
    const p = findPassage("붙여쓰기 때문에 브랜드사례가 안 잡힘", "브랜드사례")!;
    expect(p.segs.filter((s) => s.hit).map((s) => s.t)).toEqual(["브랜드사례"]);
  });
});

describe("pdfPageCount", () => {
  it("does not count a final page-break marker as an extra page", () => {
    expect(pdfPageCount(PDF)).toBe(2);
    expect(pdfPageCount(PDF + "마지막 쪽의 본문")).toBe(3);
    expect(pdfPageCount("본문 없는 텍스트 페이지 표기")).toBeNull();
    expect(pdfPageCount("----".repeat(4) + "Page (0) Break" + "----".repeat(4))).toBe(1);
  });
});

describe("ellipsis", () => {
  it("never puts the ellipsis inside a highlighted piece", () => {
    const p = findPassage("가".repeat(200) + " 수선", "수선", 10)!;
    expect(p.segs[0]).toEqual({ t: "…", hit: false });
    expect(p.segs.filter((s) => s.hit).every((s) => !s.t.includes("…"))).toBe(true);
  });
});

describe("quoteForPlace", () => {
  const passage = { page: 3 };
  it("keeps the keyword preview when the citation points to the same page", () => {
    expect(quoteForPlace(passage, 3, null, "인용문")).toBeNull();
    expect(quoteForPlace(passage, null, null, "인용문")).toBeNull();
  });
  it("shows the cited words when the citation points to another page or a line", () => {
    expect(quoteForPlace(passage, 7, null, "7쪽 인용문")).toBe("7쪽 인용문");
    expect(quoteForPlace(passage, null, 12, "12번째 줄")).toBe("12번째 줄");
    expect(quoteForPlace(null, 2, null, "미리보기 없는 결과")).toBe("미리보기 없는 결과");
  });
  it("has nothing to show without a quote", () => {
    expect(quoteForPlace(passage, 7, 12, undefined)).toBeNull();
    expect(quoteForPlace(passage, 7, null, "")).toBeNull();
  });
});

describe("findPassage ties", () => {
  it("keeps the earliest window when two cover the same terms", () => {
    const t = "수선 접수. " + "가".repeat(400) + " 수선 완료";
    const p = findPassage(t, "수선", 20)!;
    expect(p.segs.map((s) => s.t).join("")).toContain("접수");
  });
});

import { passagePlace } from "../shared/match.ts";
describe("passagePlace", () => {
  const text = "제목\n\n청년층은 필요한 정보를 다시 찾을 때 문서의 제목보다\n이전에 읽은 문장을 단서로 삼는다. 응답자의 64%가 그렇다고 답했다.\n\n다음 장.";
  it("finds a collapsed, cut passage and widens it to its sentence", () => {
    const p = passagePlace(text, { page: 4, segs: [{ t: "…", hit: false }, { t: "정보를 ", hit: false }, { t: "다시 찾을", hit: true }, { t: " 때 문서의 제목보다 이전에", hit: false }, { t: "…", hit: false }] })!;
    expect(p.quote).toBe("청년층은 필요한 정보를 다시 찾을 때 문서의 제목보다\n이전에 읽은 문장을 단서로 삼는다.");
    expect(text.slice(p.start, p.end)).toBe(p.quote);
    expect(p.line).toBe(3);
  });
  it("gives nothing for a passage that is not in the text", () => {
    expect(passagePlace(text, { page: 1, segs: [{ t: "없는 문장", hit: true }] })).toBeNull();
  });
});

describe("short terms", () => {
  it("highlights a number only as a whole number", () => {
    const segs = highlightAll("과제 3 제출 기한: 11월 17일 23:59", "과제 3");
    expect(segs.filter((x) => x.hit).map((x) => x.t)).toEqual(["과제", "3"]);
  });
  it("keeps a two-letter Latin term out of longer words", () => {
    expect(highlightAll("DB와 DBMS", "DB").filter((x) => x.hit).map((x) => x.t)).toEqual(["DB"]);
  });
});
