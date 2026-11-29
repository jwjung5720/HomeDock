import { describe, expect, it } from "vitest";
import type { MapData, MapLink, MapNode } from "../shared/types.ts";
import { mapConnections } from "../shared/mapLinks.ts";
import { GROUP_CAP, shownInGroup, stepLayout, visibleNodes } from "../shared/mapStructure.ts";

const node = (id: string, group: string, date = "2026-11-01"): MapNode => ({
  id, title: id, kind: "pdf", group, date, where: { state: "ok", label: group, detail: group } as MapNode["where"],
});
function make(groups: Record<string, number>, links: MapLink[] = []): MapData {
  const nodes = Object.entries(groups).flatMap(([g, n]) => Array.from({ length: n }, (_, i) => node(`${g}-${i}`, g, `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`)));
  return { basis: "location", groups: Object.entries(groups).map(([id, count]) => ({ id, count })), nodes, links };
}
const view = (data: MapData, a: Partial<Parameters<typeof visibleNodes>[0]> = {}) =>
  visibleNodes({ data, connections: mapConnections(data), group: null, node: null, matches: null, ...a });

describe("stepLayout", () => {
  it("puts the same data in the same place every time", () => {
    const d = make({ A: 5, B: 3, C: 8 });
    const a = stepLayout(d), b = stepLayout(d);
    for (const [id, p] of a.positions) expect(p.toArray()).toEqual(b.positions.get(id)!.toArray());
  });
  it("keeps groups apart from each other and from the centre", () => {
    const { groups } = stepLayout(make({ A: 40, B: 3, C: 8, D: 1, E: 12 }));
    const gs = [...groups.values()];
    for (const g of gs) expect(g.center.length()).toBeGreaterThan(g.radius + 0.5);
    for (let i = 0; i < gs.length; i++)
      for (let j = i + 1; j < gs.length; j++) expect(gs[i].center.distanceTo(gs[j].center)).toBeGreaterThan(gs[i].radius + gs[j].radius);
  });
  it("spreads groups over different heights above one floor", () => {
    const { groups, positions, floor } = stepLayout(make({ A: 40, B: 3, C: 8, D: 1, E: 12 }));
    const heights = [...groups.values()].map((g) => g.center.y);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(1.5);
    for (const p of positions.values()) expect(p.y).toBeGreaterThan(floor + 0.3);
    for (const g of groups.values()) expect(g.center.y).toBeGreaterThan(floor + 0.3);
  });
  it("places a single group off the centre", () => {
    const { groups } = stepLayout(make({ A: 4 }));
    const g = groups.get("A")!;
    expect(g.center.length()).toBeGreaterThan(g.radius + 0.5);
  });
});

describe("visibleNodes", () => {
  it("shows no documents at the top level", () => {
    expect(view(make({ A: 5, B: 3 })).size).toBe(0);
  });
  it("opens only the chosen group", () => {
    const v = view(make({ A: 5, B: 3 }), { group: "B" });
    expect([...v].sort()).toEqual(["B-0", "B-1", "B-2"]);
  });
  it(`shows at most ${GROUP_CAP} documents of a large group, most connected first`, () => {
    const d = make({ A: 50, B: 1 }, [{ a: "A-49", b: "B-0", type: "similar", score: 0.5 }]);
    const shown = shownInGroup(d, "A", mapConnections(d));
    expect(shown).toHaveLength(GROUP_CAP);
    expect(shown[0]).toBe("A-49");
  });
  it("adds the chosen document's ten strongest ties, wherever they are", () => {
    const links: MapLink[] = Array.from({ length: 12 }, (_, i) => ({ a: "A-0", b: `B-${i}`, type: "similar", score: 0.3 + i * 0.05 }));
    const v = view(make({ A: 2, B: 12 }, links), { group: "A", node: "A-0" });
    expect(v.has("B-11")).toBe(true); // strongest
    expect(v.has("B-0")).toBe(false); // 11th and 12th strongest stay hidden
    expect(v.has("B-1")).toBe(false);
    expect([...v].filter((id) => id.startsWith("B-"))).toHaveLength(10);
  });
  it("shows the first six search matches without opening their groups", () => {
    const d = make({ A: 9, B: 2 });
    const v = view(d, { matches: d.nodes.slice(0, 9).map((n) => n.id) });
    expect([...v].sort()).toEqual(["A-0", "A-1", "A-2", "A-3", "A-4", "A-5"]);
  });
});
