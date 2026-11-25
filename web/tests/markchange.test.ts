import { describe, expect, it } from "vitest";
import { diffWords, sides } from "../shared/diff.ts";
import { hitAt, locate, resolveMark, similarity } from "../shared/locate.ts";

const DOC = [
  "# 마케팅원론 과제 안내",
  "",
  "1. 브랜드 사례 세 개를 조사한다.",
  "2. 보고서는 11월 26일 제출, 분량은 5쪽 이내.",
  "3. 발표는 조별로 10분.",
  "",
  "문의는 조교에게.",
].join("\n");
const save = (text: string, q: string, rev = "v1") => {
  const h = locate(text, q).hits[0];
  return { revision: rev, start: h.start, end: h.end, quote: h.quote, prefix: h.prefix, suffix: h.suffix };
};

describe("밑줄 친 부분의 변경점", () => {
  const mark = save(DOC, "보고서는 11월 26일 제출");

  it("another part of the document changed: the passage is still the same", () => {
    const v2 = DOC.replace("문의는 조교에게.", "문의는 메일로.");
    expect(resolveMark(v2, "v2", mark)).toMatchObject({ status: "same", start: mark.start });
  });
  it("lines added above: same words, moved", () => {
    const v2 = "공지: 일정 변경 있음\n\n" + DOC;
    const r = resolveMark(v2, "v2", mark);
    expect(r.status).toBe("moved");
    if (r.status === "moved") expect(v2.slice(r.start, r.end)).toBe(mark.quote);
  });
  it("the date was edited: found by its surroundings as changed, with the new words", () => {
    const v2 = "공지 추가\n" + DOC.replace("11월 26일 제출", "11월 28일 제출");
    const r = resolveMark(v2, "v2", mark);
    expect(r.status).toBe("changed");
    if (r.status === "changed") expect(v2.slice(r.start, r.end)).toBe("보고서는 11월 28일 제출");
  });
  it("the sentence was rewritten more heavily but its surroundings stayed", () => {
    const v2 = DOC.replace("보고서는 11월 26일 제출", "최종 보고서는 12월 3일까지 이메일로 제출");
    const r = resolveMark(v2, "v2", mark);
    expect(r.status).toBe("changed");
    if (r.status === "changed") expect(v2.slice(r.start, r.end)).toBe("최종 보고서는 12월 3일까지 이메일로 제출");
  });
  it("only one side of the surroundings survived: still found if the words look alike", () => {
    const v2 = DOC.replace("11월 26일 제출, 분량은 5쪽 이내.", "11월 28일 제출 (분량 자유)");
    const r = resolveMark(v2, "v2", mark);
    expect(r.status).toBe("changed");
    if (r.status === "changed") expect(v2.slice(r.start, r.end)).toContain("11월 28일 제출");
  });
  it("the same surroundings twice: asks which one", () => {
    const v2 = DOC.replace("11월 26일 제출", "11월 27일 제출") + "\n\n(재공지)\n" + DOC.split("\n").slice(2, 5).join("\n").replace("11월 26일 제출", "11월 29일 제출");
    const r = resolveMark(v2, "v2", mark);
    expect(r.status).toBe("ambiguous");
    if (r.status === "ambiguous") expect(r.hits.map((h) => h.quote)).toEqual(expect.arrayContaining(["보고서는 11월 27일 제출", "보고서는 11월 29일 제출"]));
  });
  it("the whole line and its surroundings are gone", () => {
    expect(resolveMark("# 완전히 다른 문서\n\n내용 없음", "v2", mark).status).toBe("gone");
  });
  it("NFD text and CRLF line ends do not count as changes", () => {
    const v2 = DOC.normalize("NFD").replace(/\n/g, "\r\n");
    expect(["same", "moved"]).toContain(resolveMark(v2, "v2", mark).status);
  });
  it("a passage at the very start of the document (no saved prefix)", () => {
    const m = save(DOC, "# 마케팅원론 과제 안내");
    const v2 = DOC.replace("# 마케팅원론 과제 안내", "# 마케팅원론 기말 과제 안내");
    const r = resolveMark(v2, "v2", m);
    expect(r.status).toBe("changed");
    if (r.status === "changed") expect(v2.slice(r.start, r.end)).toBe("# 마케팅원론 기말 과제 안내");
  });
});

describe("helpers", () => {
  it("word diff shows only what changed", () => {
    const d = diffWords("보고서는 11월 26일 제출", "보고서는 11월 28일 제출");
    expect(d).toEqual([
      { t: "보고서는 11월 ", op: "same" },
      { t: "26일", op: "del" },
      { t: "28일", op: "ins" },
      { t: " 제출", op: "same" },
    ]);
    const s = sides(d);
    expect(s.before.map((p) => p.t).join("")).toBe("보고서는 11월 26일 제출");
    expect(s.after.map((p) => p.t).join("")).toBe("보고서는 11월 28일 제출");
  });
  it("whitespace-only differences are not changes", () => {
    expect(diffWords("a  b\nc", "a b c").every((p) => p.op === "same")).toBe(true);
  });
  it("similarity and hitAt", () => {
    expect(similarity("11월 26일 제출", "11월 28일 제출")).toBeGreaterThan(0.6);
    expect(similarity("11월 26일 제출", "완전히 다른 말")).toBeLessThan(0.2);
    const h = hitAt(DOC, DOC.indexOf("3. 발표"), DOC.indexOf("3. 발표") + 5);
    expect(h).toMatchObject({ quote: "3. 발표", line: 5 });
  });
});
