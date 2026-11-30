import { describe, expect, it } from "vitest";
import type { MapData, MapLink, MapNode } from "../shared/types.ts";
import { mapConnections } from "../shared/mapLinks.ts";
import { localMatches, pageStart, shelves, sortNodes, wallGrid, wallSlots } from "../shared/mapStructure.ts";

const node = (id: string, group: string, date = "2026-11-01", title = id, preview = ""): MapNode => ({
  id, title, kind: "pdf", group, date, preview, where: { state: "ok", label: group, detail: group } as MapNode["where"],
});
const data = (nodes: MapNode[], links: MapLink[] = []): MapData => {
  const groups = [...new Set(nodes.map((n) => n.group))].map((id) => ({ id, count: nodes.filter((n) => n.group === id).length }));
  return { basis: "location", groups, nodes, links };
};

describe("wallGrid", () => {
  it("shows 8 or 12 cards on a wide screen", () => {
    const big = wallGrid(1440, 900, "big"), many = wallGrid(1440, 900, "many");
    expect(big.cols * big.rows).toBe(8);
    expect(many.cols * many.rows).toBe(12);
  });
  it("uses one or two columns on a phone", () => {
    expect(wallGrid(390, 700, "big").cols).toBe(1);
    expect(wallGrid(390, 700, "many").cols).toBe(2);
  });
});

describe("sortNodes", () => {
  const nodes = [node("a", "G", "2026-11-01", "다"), node("b", "G", "2026-11-03", "가"), node("c", "G", "2026-11-02", "나")];
  const links: MapLink[] = [{ a: "a", b: "c", type: "similar", score: 0.5 }, { a: "a", b: "b", type: "evidence", score: 1 }, { a: "c", b: "b", type: "same", score: 1 }];
  const conn = mapConnections(data(nodes, links));
  it("orders by date, name and ties", () => {
    expect(sortNodes(nodes, "recent", conn).map((n) => n.id)).toEqual(["b", "c", "a"]);
    expect(sortNodes(nodes, "name", conn).map((n) => n.id)).toEqual(["b", "c", "a"]);
    // memo evidence first (a and b have one each), then more ties, then the newest
    expect(sortNodes(nodes, "linked", conn).map((n) => n.id)).toEqual(["b", "a", "c"]);
  });
  it("gives the same order every time", () => {
    const same = [node("x", "G"), node("y", "G"), node("z", "G")];
    expect(sortNodes(same, "recent", new Map()).map((n) => n.id)).toEqual(["x", "y", "z"]);
    expect(sortNodes([...same].reverse(), "recent", new Map()).map((n) => n.id)).toEqual(["x", "y", "z"]);
  });
});

describe("search and shelves", () => {
  it("matches every word in the title, place or summary", () => {
    const nodes = [node("a", "학교", "2026-11-01", "운영체제 정리", "페이지 교체"), node("b", "작업", "2026-11-01", "브랜드 전략")];
    expect(localMatches(nodes, "페이지 학교")).toEqual(["a"]);
    expect(localMatches(nodes, "  ")).toEqual([]);
  });
  it("keeps the server's shelf order", () => {
    const d = data([node("a", "B"), node("b", "A"), node("c", "A")]);
    expect(shelves(d).map((g) => g.id)).toEqual(["B", "A"]);
  });
  it("finds the page a card is on", () => {
    expect(pageStart(0, 8)).toBe(0);
    expect(pageStart(9, 8)).toBe(8);
    expect(pageStart(23, 12)).toBe(12);
  });
});

describe("wallSlots", () => {
  it("centres each row and bends the ends towards the viewer", () => {
    const s = wallSlots(8, { cols: 4, rows: 2 });
    expect(s).toHaveLength(8);
    expect(s[0].x + s[3].x).toBeCloseTo(0);
    expect(s[0].z).toBeGreaterThan(s[1].z);
    expect(s[0].yaw).toBeGreaterThan(0);
    expect(s[0].y).toBeGreaterThan(s[4].y);
  });
  it("centres a short last row", () => {
    const s = wallSlots(5, { cols: 4, rows: 2 });
    expect(s[4].x).toBeCloseTo(0);
  });
});
