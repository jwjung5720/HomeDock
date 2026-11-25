import { describe, expect, it } from "vitest";
import { Store } from "../server/db.ts";

describe("Store", () => {
  it("adds, lists by range, updates and deletes to-dos", () => {
    const s = new Store(":memory:");
    const a = s.addTodo({ title: "발표", date: "2026-11-26", time: "10:30", itemId: "b1", itemTitle: "팀발표.pptx" });
    s.addTodo({ title: "환전", date: "2026-11-30" });
    s.addTodo({ title: "다음 달", date: "2026-12-02" });
    expect(s.todos("2026-11-01", "2026-11-30").map((t) => t.title)).toEqual(["발표", "환전"]);
    expect(s.updateTodo(a.id, { done: true })!.done).toBe(true);
    expect(s.upcoming("2026-11-19").map((t) => t.title)).toEqual(["환전", "다음 달"]);
    s.deleteTodo(a.id);
    expect(s.todo(a.id)).toBeNull();
  });
  it("records opens at most once per 10 minutes and lists them for a window", () => {
    const s = new Store(":memory:");
    s.recordOpen("b1", "README", new Date("2026-11-20T10:00:00Z"));
    s.recordOpen("b1", "README", new Date("2026-11-20T10:05:00Z"));
    s.recordOpen("b1", "README", new Date("2026-11-24T09:00:00Z"));
    s.recordOpen("b2", "PDF", new Date("2026-11-25T09:00:00Z"));
    s.recordOpen("b3", "이후", new Date("2026-11-27T09:00:00Z"));
    const w = s.openedBetween("2026-11-19T00:00:00Z", "2026-11-26T00:00:00Z");
    expect(w.map((x) => [x.itemId, x.times])).toEqual([["b2", 1], ["b1", 2]]);
  });
  it("turns an accepted suggestion into a linked to-do once", () => {
    const s = new Store(":memory:");
    s.addSuggestion({ itemId: "b9", itemTitle: "과제안내.md", title: "과제 제출", date: "2026-11-26", time: "23:59", snippet: "…" });
    s.addSuggestion({ itemId: "b9", itemTitle: "과제안내.md", title: "과제 제출", date: "2026-11-26", time: "23:59", snippet: "…" });
    const [sg] = s.suggestions();
    expect(s.suggestions()).toHaveLength(1);
    const t = s.resolveSuggestion(sg.id, true)!;
    expect(t).toMatchObject({ title: "과제 제출", itemId: "b9", origin: "file" });
    expect(s.resolveSuggestion(sg.id, true)).toBeNull();
    expect(s.suggestions()).toHaveLength(0);
  });
  it("shows a to-do found in two copies of a file once and settles both", () => {
    const s = new Store(":memory:");
    for (const id of ["b1", "nas:d1"]) s.addSuggestion({ itemId: id, itemTitle: "과제.md", title: "기말 발표", date: "2026-12-03", time: null, snippet: "" });
    expect(s.suggestions()).toHaveLength(1);
    s.resolveSuggestion(s.suggestions()[0].id, false);
    expect(s.suggestions()).toHaveLength(0);
    // the same line found later in another copy is not asked again
    s.addSuggestion({ itemId: "nas:d2", itemTitle: "과제.md", title: "기말 발표", date: "2026-12-03", time: null, snippet: "" });
    expect(s.suggestions()).toHaveLength(0);
  });
  it("a confirmed change moves the saved passage to the new words and keeps the old ones", () => {
    const s = new Store(":memory:");
    const id = s.addMark({ itemId: "nas:x", revision: "v1", start: 10, end: 25, quote: "11월 26일 제출", prefix: "보고서는 ", suffix: ", 분량" });
    expect(s.markedItems()).toEqual(["nas:x"]);
    s.reanchorMark(id, { revision: "v2", start: 12, end: 27, quote: "11월 28일 제출", prefix: "보고서는 ", suffix: ", 분량" }, "11월 26일 제출");
    expect(s.mark(id)).toMatchObject({ itemId: "nas:x", revision: "v2", quote: "11월 28일 제출", prevQuote: "11월 26일 제출" });
    // picking a place again without new words keeps the earlier history
    s.reanchorMark(id, { revision: "v3", start: 40, end: 55, quote: "11월 28일 제출", prefix: "", suffix: "" }, null);
    expect(s.mark(id)).toMatchObject({ revision: "v3", start: 40, prevQuote: "11월 26일 제출" });
    s.deleteMark(id);
    expect(s.mark(id)).toBeNull();
  });
});
