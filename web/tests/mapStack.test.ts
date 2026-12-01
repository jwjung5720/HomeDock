import { describe, expect, it } from "vitest";
import type { MapData, MapLink, MapNode } from "../shared/types.ts";
import { NO_PROJECT, UNUSED_SHELF, mindBranches, extendMindTree, visibleMindTree, countShelves, localMatches, shelveByProject, stackCopies } from "../shared/mapStructure.ts";

const node = (id: string, title: string, over: Partial<MapNode> = {}): MapNode => ({
  id, title, kind: "text", group: "이 PC에서 넣음", where: { type: "stored", label: "이 PC에서 넣음", detail: "", state: "ok" }, date: "2026-11-30T10:00:00Z", ...over,
});
const link = (a: string, b: string, type: MapLink["type"], score = 1): MapLink => ({ a, b, type, score });
const map = (nodes: MapNode[], links: MapLink[]): MapData => ({ basis: "location", groups: countShelves(nodes), nodes, links });

describe("stackCopies", () => {
  it("puts copies tied as the same file behind one card and counts them", () => {
    const s = stackCopies(map([node("a", "노트.pdf"), node("b", "노트.pdf", { date: "2026-11-30T12:00:00Z" }), node("c", "다른.md")], [link("a", "b", "same")]));
    expect(s.data.nodes.map((n) => n.id)).toEqual(["b", "c"]);
    expect(s.copies.get("b")?.map((n) => n.id)).toEqual(["a"]);
    expect(s.cardOf.get("a")).toBe("b");
    expect(s.data.links).toEqual([]);
    expect(s.data.groups).toEqual([{ id: "이 PC에서 넣음", count: 2 }]);
  });

  it("treats near-identical text with the same name as a copy, but not different names or weaker similarity", () => {
    const s = stackCopies(map(
      [node("pdf", "브랜드.pdf", { kind: "pdf" }), node("txt", "브랜드.pdf", { date: "2026-12-01T00:00:00Z" }), node("x", "강의 (1/3)"), node("y", "사례 (1/3)"), node("z", "브랜드.pdf")],
      [link("pdf", "txt", "similar", 0.99), link("x", "y", "similar", 1), link("pdf", "z", "similar", 0.9)],
    ));
    // the original format wins over its extracted text even when the text is newer
    expect(s.cardOf.get("txt")).toBe("pdf");
    expect(s.cardOf.get("y")).toBe("y");
    expect(s.cardOf.get("z")).toBe("z");
    expect(s.data.nodes).toHaveLength(4);
  });

  it("shows the copy a memo quotes, and carries every tie of the stack once, the strongest kept", () => {
    const s = stackCopies(map(
      [node("a", "f"), node("b", "f", { date: "2026-12-01T00:00:00Z" }), node("o", "other"), node("note:1", "메모", { kind: "note" })],
      [link("a", "b", "same"), link("note:1", "a", "evidence"), link("a", "o", "similar", 0.3), link("b", "o", "similar", 0.6)],
    ));
    expect(s.cardOf.get("b")).toBe("a");
    expect(s.data.links).toContainEqual({ a: "note:1", b: "a", type: "evidence", score: 1 });
    const toOther = s.data.links.filter((l) => [l.a, l.b].includes("o"));
    expect(toOther).toHaveLength(1);
    expect(toOther[0].score).toBe(0.6);
  });

  it("never stacks memos", () => {
    const s = stackCopies(map([node("note:1", "같음", { kind: "note" }), node("note:2", "같음", { kind: "note" })], [link("note:1", "note:2", "same")]));
    expect(s.data.nodes).toHaveLength(2);
  });
});

describe("shelveByProject", () => {
  const nodes = [node("note:1", "m1", { kind: "note" }), node("note:2", "m2", { kind: "note" }), node("note:3", "m3", { kind: "note" }), node("d1", "d1"), node("d2", "d2"), node("d3", "d3")];
  const projects: Record<string, string> = { "note:1": "마케팅", "note:2": "마케팅", "note:3": NO_PROJECT };
  const links = [link("note:1", "d1", "evidence"), link("note:2", "d1", "evidence"), link("note:3", "d1", "evidence"), link("note:3", "d2", "evidence"), link("d1", "d3", "similar", 0.8)];

  it("shelves memos by project, documents by the project quoting them most, and the rest as unused", () => {
    const s = shelveByProject(nodes, links, (id) => projects[id]);
    const group = Object.fromEntries(s.nodes.map((n) => [n.id, n.group]));
    expect(group).toEqual({ "note:1": "마케팅", "note:2": "마케팅", "note:3": NO_PROJECT, d1: "마케팅", d2: NO_PROJECT, d3: UNUSED_SHELF });
    expect(s.groups).toEqual([{ id: "마케팅", count: 3 }, { id: NO_PROJECT, count: 2 }, { id: UNUSED_SHELF, count: 1 }]);
  });

  it("still finds a document by where it is stored", () => {
    const n = node("nas", "x", { group: UNUSED_SHELF, where: { type: "nas", label: "NAS · 학교", detail: "학교/x", state: "ok" } });
    expect(localMatches([n], "학교")).toEqual(["nas"]);
  });
});

describe("mind-map branches", () => {
  it("shows actual evidence before similar material and keeps project context distinct", () => {
    const a = node("a", "회의록", {group:"팀플"});
    const nodes = [a, node("b","근거"), node("c","유사"), node("d","같은 프로젝트",{group:"팀플"}),node("e","지나온 카드",{group:"팀플"})];
    const links = [link("a","c","similar",0.99),link("a","b","evidence")];
    expect(mindBranches(a,nodes,links,"e").map(({node,reason})=>[node.id,reason])).toEqual([
      ["b","인용한 근거"],["c","내용 유사"],["d","같은 프로젝트"],
    ]);
  });
});

it("keeps the root, sibling, and earlier edges when opening two branches", () => {
  const a = node("a","회의록"), b = node("b","실험"), c = node("c","참고"), d = node("d","실험 결과"), e = node("e","참고 결과");
  const first = extendMindTree([], a.id, [{node:b,reason:"인용한 근거"},{node:c,reason:"내용 유사"}]);
  const second = extendMindTree(first, c.id, [{node:e,reason:"같은 프로젝트"}]);
  const third = extendMindTree(second, b.id, [{node:d,reason:"내용 유사"},{node:a,reason:"이 자료를 인용한 메모"}]);
  expect(visibleMindTree(third,c.id,false).map(({id,parent})=>[id,parent])).toEqual([
    ["a",null],["b","a"],["c","a"],["d","b"],["e","c"],
  ]);
});
