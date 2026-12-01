import { describe, expect, it } from "vitest";
import { parseWhen } from "../shared/when.ts";

const today = new Date(2026, 11, 2); // Wednesday 2 December 2026

describe("to-do phrasing → day and time", () => {
  it("reads relative days and a bare hour as an afternoon meeting", () => {
    expect(parseWhen("내일 3시 팀플 회의", today)).toMatchObject({ title: "팀플 회의", date: "2026-12-03", time: "15:00" });
    expect(parseWhen("모레 오전 9시 반 시험", today)).toMatchObject({ title: "시험", date: "2026-12-04", time: "09:30" });
  });
  it("reads weekdays, this and next week", () => {
    expect(parseWhen("금요일 과제 마감", today)).toMatchObject({ title: "과제 마감", date: "2026-12-04" });
    expect(parseWhen("다음주 금요일 과제 마감", today)).toMatchObject({ date: "2026-12-11" });
    expect(parseWhen("월요일 발표 준비", today)).toMatchObject({ date: "2026-12-07" }); // the next Monday
    expect(parseWhen("다음주 금 발표", today)).toMatchObject({ title: "발표", date: "2026-12-11" });
    expect(parseWhen("이번주 월 회의", today)).toMatchObject({ date: "2026-11-30" });
  });
  it("reads dates and clock times", () => {
    expect(parseWhen("12월 9일 발표", today)).toMatchObject({ title: "발표", date: "2026-12-09", time: null });
    expect(parseWhen("12/14 운영체제 기말 13:30", today)).toMatchObject({ title: "운영체제 기말", date: "2026-12-14", time: "13:30" });
    expect(parseWhen("1월 5일 개강 준비", today)).toMatchObject({ date: "2027-01-05" });
  });
  it("leaves plain text alone", () => {
    expect(parseWhen("참고문헌 정리", today)).toEqual({ title: "참고문헌 정리", date: null, time: null, said: [] });
    expect(parseWhen("월간 보고서", today).date).toBeNull(); // 월 inside a word is not Monday
    expect(parseWhen("복구할 할 일", today)).toMatchObject({ title: "복구할 할 일", date: null }); // 일 is not Sunday
    expect(parseWhen("금 모으기", today).date).toBeNull();
  });
});
