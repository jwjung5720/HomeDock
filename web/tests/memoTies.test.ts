import { describe, expect, it } from "vitest";
import { mapConnections, memoTies } from "../shared/mapLinks.ts";
import type { MapData, MapLink } from "../shared/types.ts";

const link = (a: string, b: string, type: MapLink["type"], score = 0): MapLink => ({ a, b, type, score } as MapLink);
const node = (id: string) => ({ id, title: id });
const cited = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"];
const ids = [...cited, "x1", "x2", "note:me", "note:other"];
const byId = new Map(ids.map((id) => [id, node(id)]));
// every cited original is strongly tied to every other one, so a 7th or 8th could easily leak into the list
const all: MapLink[] = [];
for (const a of cited) for (const b of cited) if (a < b) all.push(link(a, b, "similar", 0.8));
all.push(link("c1", "x1", "similar", 0.5), link("c8", "x2", "similar", 0.6));
for (const c of cited) all.push(link("note:me", c, "evidence"));
all.push(link("note:other", "c2", "evidence"));
const links = mapConnections({ nodes: [], links: all } as unknown as MapData);

describe("memoTies", () => {
  it("draws at most six quoted originals but never lists any quoted one as not quoted yet", () => {
    const { inner, related } = memoTies("note:me", cited, byId, links);
    expect(inner.map((n) => n.id)).toEqual(cited.slice(0, 6));
    const got = related.map((r) => r.id);
    for (const c of cited) expect(got).not.toContain(c);
    expect(got).toEqual(expect.arrayContaining(["note:other", "x1", "x2"]));
  });
  it("only points a tie at an original that is drawn", () => {
    const { related } = memoTies("note:me", cited, byId, links);
    expect(related.find((r) => r.id === "x1")?.from).toBe("c1");
    expect(related.find((r) => r.id === "x2")?.from).toBeNull(); // c8 is quoted but not drawn
  });
  it("draws a quoted original once however often it is quoted", () => {
    const { inner, related } = memoTies("note:me", ["c1", "c2", "c1", "c2", "c1"], byId, links);
    expect(inner.map((n) => n.id)).toEqual(["c1", "c2"]);
    expect(related.map((r) => r.id)).not.toContain("c1");
    expect(related.map((r) => r.id)).not.toContain("c2");
  });
  it("never lists the memo itself", () => {
    for (const quoted of [cited, ["c1"], ["note:me", "c1"]]) {
      const { inner, related } = memoTies("note:me", quoted, byId, links);
      expect(related.map((r) => r.id)).not.toContain("note:me");
      expect(inner.map((n) => n.id)).not.toContain("note:me");
    }
  });
});
