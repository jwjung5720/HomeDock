import { describe, expect, it } from "vitest";
import { findTodos, parseTime } from "../server/dates.ts";

const base = new Date(2026, 10, 19); // saved 2026-11-19
const now = new Date(2026, 10, 19);

describe("findTodos", () => {
  it("finds a dated deadline with time and cleans the title", () => {
    const f = findTodos("- 3주차 과제는 11월 26일(목) 오후 11시 59분까지 제출", base, now);
    expect(f).toEqual([{ date: "2026-11-26", time: "23:59", title: "3주차 과제는 제출", snippet: "- 3주차 과제는 11월 26일(목) 오후 11시 59분까지 제출" }]);
  });
  it("strips list numbering but keeps leading numbers in the text", () => {
    expect(findTodos("1. 11월 21일 리허설", base, now)[0].title).toBe("리허설");
  });
  it("reads 24h times, full dates and 오전/반", () => {
    expect(findTodos("팀발표 리허설 11월 21일 14:00 301호", base, now)[0]).toMatchObject({ date: "2026-11-21", time: "14:00" });
    expect(findTodos("2026.12.20 오사카 출발", base, now)[0]).toMatchObject({ date: "2026-12-20", time: null, title: "오사카 출발" });
    expect(parseTime("오전 10시 반")).toBe("10:30");
    expect(parseTime("오후 12시")).toBe("12:00");
  });
  it("puts a January date without a year into next year", () => {
    expect(findTodos("1월 5일 기말 발표", base, now)[0].date).toBe("2027-01-05");
  });
  it("needs a to-do word and ignores history and invalid dates", () => {
    expect(findTodos("11월 26일 날씨 맑음", base, now)).toEqual([]);
    expect(findTodos("2019년 2월 18일 처음 발표됐다", base, now)).toEqual([]);
    expect(findTodos("2월 30일 제출", base, now)).toEqual([]);
    expect(findTodos("캠페인 기간(2024.10–12) 동안 수선 접수", base, now)).toEqual([]);
  });
  it("splits PDF pages and dedups the same line", () => {
    const t = "11월 26일 발표\n----------------Page (0) Break----------------\n11월 26일 발표";
    expect(findTodos(t, base, now)).toHaveLength(1);
  });
  it("handles NFD text", () => {
    expect(findTodos("11월 27일 과제2 마감".normalize("NFD"), base, now)[0]).toMatchObject({ date: "2026-11-27" });
  });
});
