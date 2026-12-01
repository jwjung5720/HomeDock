import { expect, it } from "vitest";
import { Store } from "../server/db.ts";
import { findNoteDates } from "../shared/noteDates.ts";

it("a memo's dated lines stay on the calendar once, a deleted one is not added back, a removed line takes its to-do", () => {
  const s = new Store(":memory:");
  const today = new Date(2026, 11, 2);
  const sync = (body: string) => s.syncNoteDates("n1", "팀플", findNoteDates(body, today));
  expect(sync("12월 9일 발표\n- [ ] 12/15 리포트 제출")).toHaveLength(2);
  expect(sync("12월 9일 발표\n- [ ] 12/15 리포트 제출\n더 쓴 줄")).toHaveLength(0); // saving again adds nothing
  const all = () => s.todos("2026-12-01", "2026-12-31");
  expect(all().map((t) => [t.title, t.itemId, t.origin])).toEqual([["발표", "note:n1", "note"], ["리포트 제출", "note:n1", "note"]]);
  s.deleteTodo(all()[0].id); // the person removed 발표 from the calendar
  expect(sync("12월 9일 발표\n- [ ] 12/15 리포트 제출")).toHaveLength(0);
  expect(all().map((t) => t.title)).toEqual(["리포트 제출"]);
  expect(sync("12월 9일 발표")).toHaveLength(0); // the line went: its to-do goes too
  expect(all()).toEqual([]);
});
