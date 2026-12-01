import { describe, expect, it } from "vitest";
import { applyMemFilter, laneOf, mergeRanked, monthTicks, noFilter, spaceLayout, type MemResult } from "../shared/memory.ts";

const r = (id: string, over: Partial<MemResult> = {}): MemResult => ({
  id, kind: "pdf", origin: "library", title: id, date: "2026-11-20T00:00:00Z", place: "", excerpt: null, page: null, line: null, tags: [], found: "search", ...over,
});

describe("merging sources", () => {
  it("ranks by position in each list, and an item found by two sources rises", () => {
    const out = mergeRanked([[r("a"), r("b"), r("c")], [r("c"), r("d")]]);
    expect(out[0].id).toBe("c");
    expect(out.map((x) => x.id).sort()).toEqual(["a", "b", "c", "d"]);
  });
  it("keeps the real excerpt when one source has it", () => {
    const out = mergeRanked([[r("a")], [r("a", { excerpt: [{ t: "근거", hit: true }], page: 3 })]]);
    expect(out[0].excerpt?.[0].t).toBe("근거");
    expect(out[0].page).toBe(3);
  });
});

describe("filters", () => {
  const now = new Date("2026-12-02T00:00:00Z").getTime();
  const rs = [r("old", { date: "2026-01-01T00:00:00Z" }), r("new"), r("memo", { kind: "note", origin: "memo" }), r("nodate", { date: null })];
  it("narrows by period, kind and origin; an undated item is not 'recent'", () => {
    expect(applyMemFilter(rs, { ...noFilter, period: "month" }, now).map((x) => x.id)).toEqual(["new", "memo"]);
    expect(applyMemFilter(rs, { ...noFilter, kinds: ["note"] }, now).map((x) => x.id)).toEqual(["memo"]);
    expect(applyMemFilter(rs, { ...noFilter, origins: ["library"] }, now)).toHaveLength(3);
    expect(applyMemFilter(rs, noFilter, now)).toHaveLength(4);
  });
});

describe("space axes", () => {
  it("lanes come from the real source", () => {
    expect(laneOf({ kind: "note", origin: "memo" })).toBe(0);
    expect(laneOf({ kind: "pdf", origin: "nas" })).toBe(4);
    expect(laneOf({ kind: "link", origin: "web" })).toBe(2);
  });
  it("x follows time, y follows rank only when searching, and the same data gives the same places", () => {
    const rs = [r("a", { date: "2026-12-01T00:00:00Z" }), r("b", { date: "2026-10-01T00:00:00Z" }), r("c", { date: null })];
    const p = spaceLayout(rs, true);
    expect(p[0].x).toBeGreaterThan(p[1].x);
    expect(p[0].y).toBeGreaterThan(p[1].y);
    expect(p[2].undated).toBe(true);
    expect(p[2].x).toBeLessThan(p[1].x);
    expect(spaceLayout(rs, false).every((q) => q.y === 0)).toBe(true);
    expect(spaceLayout(rs, true)).toEqual(p);
  });
  it("labels months along time", () => {
    const ticks = monthTicks([r("a", { date: "2026-09-15T00:00:00Z" }), r("b", { date: "2026-12-01T00:00:00Z" })]);
    expect(ticks.map((t) => t.label)).toEqual(["10월", "11월", "12월"]);
  });
});
