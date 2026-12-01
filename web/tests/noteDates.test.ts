import { describe, expect, it } from "vitest";
import { findNoteDates } from "../shared/noteDates.ts";

const today = new Date(2026, 11, 2); // Wed 2 Dec 2026

describe("dates in a memo", () => {
  it("takes lines that name a day, with the time", () => {
    const got = findNoteDates("# 팀플\n12월 9일 발표 준비\n- [ ] 내일 3시 팀플 회의\n그냥 생각 메모", today);
    expect(got.map((g) => [g.title, g.date, g.time, g.line])).toEqual([
      ["발표 준비", "2026-12-09", null, 2],
      ["팀플 회의", "2026-12-03", "15:00", 3],
    ]);
  });
  it("skips quotes, headings, code, done items and past days", () => {
    const body = "> 12월 9일 원문 인용\n## 12월 10일 회의록\n```\n12월 11일\n```\n- [x] 12월 12일 끝난 일\n11월 3일 강의 내용";
    expect(findNoteDates(body, today)).toEqual([]);
  });
  it("needs an explicit date in plain prose, so ordinary words are not read as days", () => {
    expect(findNoteDates("오늘 배운 것 정리\n할 일 많음\n3.5점 받음\n금요일 느낌", today)).toEqual([]);
    expect(findNoteDates("다음주 금 과제 마감", today)[0]).toMatchObject({ title: "과제 마감", date: "2026-12-11" });
  });
  it("strips markdown and keeps one entry per line", () => {
    const got = findNoteDates("- **12/15** [리포트](http://x) 제출\n- **12/15** [리포트](http://x) 제출", today);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ title: "리포트 제출", date: "2026-12-15" });
  });
});
