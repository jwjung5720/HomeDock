import { describe, expect, it } from "vitest";
import type { LibraryEntry } from "../shared/types.ts";
import { applyFilter, dateGroup, emptyFilter, facets, groupRows, sortEntries } from "../shared/library.ts";

const e = (id: string, over: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id, kind: "pdf", title: id, fileName: null, url: null, site: null, createdAt: "2026-11-30T10:00:00Z", tags: [], summary: null, thumb: null,
  original: null, passage: null, processing: false, where: { type: "stored", label: "이 PC에서 넣음", detail: "", state: "ok" }, cited: 0, lastOpened: null, ...over,
});
const items = [
  e("a", { title: "브랜드전략_3주차.pdf", tags: [{ name: "마케팅", by: "human" }], cited: 2 }),
  e("b", { kind: "link", title: "브랜드 신뢰 사례", site: "brunch.co.kr", where: { type: "web", label: "웹", detail: "https://brunch.co.kr/x", state: "ok" }, tags: [{ name: "마케팅", by: "ai" }] }),
  e("c", { kind: "image", title: "칠판.png", lastOpened: "2026-12-01T09:00:00Z" }),
];

describe("library filter", () => {
  it("keeps rows matching every word in name, site, place or tags", () => {
    expect(applyFilter(items, { ...emptyFilter, text: "브랜드" }).map((i) => i.id)).toEqual(["a", "b"]);
    expect(applyFilter(items, { ...emptyFilter, text: "brunch 신뢰" }).map((i) => i.id)).toEqual(["b"]);
    expect(applyFilter(items, { ...emptyFilter, text: "마케팅" }).map((i) => i.id)).toEqual(["a", "b"]);
  });
  it("adds rows the server found by their body text", () => {
    expect(applyFilter(items, { ...emptyFilter, text: "운영체제" }, new Set(["c"])).map((i) => i.id)).toEqual(["c"]);
  });
  it("combines facets: kinds are OR within, facets are AND across", () => {
    expect(applyFilter(items, { ...emptyFilter, kinds: ["pdf", "link"], tags: ["마케팅"] }).map((i) => i.id)).toEqual(["a", "b"]);
    expect(applyFilter(items, { ...emptyFilter, use: "cited" }).map((i) => i.id)).toEqual(["a"]);
    expect(applyFilter(items, { ...emptyFilter, use: "opened" }).map((i) => i.id)).toEqual(["c"]);
  });
});

describe("facet counts", () => {
  it("count each value with the other facets applied, and keep chosen values at 0", () => {
    const f = facets(items, { ...emptyFilter, kinds: ["image"], tags: ["마케팅"] });
    // kinds ignore the kind choice but honour the tag: pdf 1, link 1, and the chosen image at 0
    expect(f.kinds).toEqual([{ value: "link", count: 1 }, { value: "pdf", count: 1 }, { value: "image", count: 0 }]);
    // tags honour the kind choice (image): nothing tagged, the chosen tag stays at 0
    expect(f.tags).toEqual([{ value: "마케팅", count: 0 }]);
  });
  it("counts usage", () => {
    expect(facets(items, emptyFilter).use).toEqual({ all: 3, cited: 1, unused: 2, opened: 1 });
  });
});

describe("sorting and grouping", () => {
  const now = new Date("2026-12-02T12:00:00+09:00"); // a Wednesday
  it("labels dates relative to today", () => {
    expect(dateGroup("2026-12-02T08:00:00+09:00", now)).toBe("오늘");
    expect(dateGroup("2026-12-01T08:00:00+09:00", now)).toBe("어제");
    expect(dateGroup("2026-11-30T08:00:00+09:00", now)).toBe("이번 주"); // Monday
    expect(dateGroup("2026-11-29T08:00:00+09:00", now)).toBe("2026년 11월"); // Sunday of the week before, other month
    expect(dateGroup("2026-12-01T00:00:00+09:00", new Date("2026-12-20T12:00:00+09:00"))).toBe("이번 달");
    expect(dateGroup(null, now)).toBe("연 적 없음");
  });
  it("sorts by name with numbers in order, and groups only date sorts", () => {
    const xs = [e("1", { title: "과제10" }), e("2", { title: "과제2" })];
    expect(sortEntries(xs, "name").map((i) => i.title)).toEqual(["과제2", "과제10"]);
    expect(groupRows(xs, "name", now)).toHaveLength(1);
    expect(groupRows(sortEntries(items, "opened"), "opened", now).map((g) => g.label)).toEqual(["어제", "연 적 없음"]);
  });
});
