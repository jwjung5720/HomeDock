import { describe, expect, it } from "vitest";
import { dayItems, relatedTo } from "../server/dayitems.ts";
import type { Item, Todo } from "../shared/types.ts";

const item = (id: string, title: string, createdAt = "2026-11-01T01:00:00Z", where: Item["where"]["type"] = "stored"): Item => ({
  id, kind: "text", title, fileName: title, url: null, site: null, createdAt, tags: [], summary: null, thumb: null, original: null,
  passage: null, processing: false, where: { type: where, label: where, detail: "", state: "ok" },
});
const todo = (id: number, title: string, date: string, itemId: string | null = null): Todo => ({ id, title, date, time: null, done: false, itemId, itemTitle: null, origin: "user" });
const docs: Record<string, string> = { deck: "팀발표 초안 사례 세 개", notes: "발표 리허설 메모 팀발표", recipe: "된장찌개 사례" };
const search = async (q: string) =>
  Object.entries(docs).filter(([, t]) => q.split(" ").every((w) => t.includes(w))).map(([id]) => item(id, id));

describe("그날 필요한 자료", () => {
  it("related files must match the to-do, not just one stray word", async () => {
    expect((await relatedTo("팀발표 리허설", search)).map((i) => i.id)).toEqual(["notes"]);
    expect((await relatedTo("사례 정리 마감", search)).map((i) => i.id)).toEqual([]); // only '사례' matches anywhere
  });
  it("linked first, then related, then saved that day; one per file; saved capped at 3", async () => {
    const todos = [todo(1, "팀발표 리허설", "2026-11-21", "deck"), todo(2, "끝난 일", "2026-11-21")];
    todos[1].done = true;
    const recent = [1, 2, 3, 4, 5].map((n) => item("new" + n, "새 파일 " + n, "2026-11-21T02:00:00")).concat([item("nas:deck", "deck", "2026-11-21T02:00:00", "nas")]);
    const r = await dayItems(["2026-11-20", "2026-11-21"], todos, { search, item: async (id) => item(id, id), recent: async () => recent });
    expect(r["2026-11-20"]).toBeUndefined();
    expect(r["2026-11-21"].map((x) => [x.reason, x.item.id])).toEqual([
      ["linked", "deck"],
      ["related", "notes"],
      ["saved", "new1"],
      ["saved", "new2"],
      ["saved", "new3"],
    ]);
    expect(r["2026-11-21"][0].why).toBe("‘팀발표 리허설’에 연결");
  });
  it("two different files with the same name both stay; one file in two places shows once", async () => {
    const same = (id: string, folder: string) => ({ ...item(id, "과제안내.pdf"), kind: "pdf" as const, where: { type: "nas" as const, label: folder, detail: "", state: "ok" as const } });
    const items: Record<string, Item> = { math: same("math", "수학"), phys: same("phys", "물리"), copy: { ...item("copy", "과제안내.pdf"), kind: "pdf" } };
    const todos = [todo(1, "수학 과제", "2026-11-21", "math"), todo(2, "물리 과제", "2026-11-21", "phys"), todo(3, "복사본", "2026-11-21", "copy")];
    const hashes: Record<string, string> = { math: "a".repeat(64), phys: "b".repeat(64), copy: "a".repeat(64) };
    const r = await dayItems(["2026-11-21"], todos, { search: async () => [], item: async (id) => items[id], recent: async () => [], hash: (id) => hashes[id] ?? null });
    expect(r["2026-11-21"].map((x) => [x.item.id, x.item.where.label])).toEqual([["math", "수학"], ["phys", "물리"]]);
  });
  it("a document both linked and found by words appears once, as linked", async () => {
    const r = await dayItems(["2026-11-21"], [todo(1, "팀발표 리허설", "2026-11-21", "notes")], { search, item: async (id) => item(id, id), recent: async () => [] });
    expect(r["2026-11-21"].map((x) => [x.reason, x.item.id])).toEqual([["linked", "notes"]]);
  });
});
