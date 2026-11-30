import { describe, expect, it } from "vitest";
import { alsoTied, mapConnections } from "../shared/mapLinks.ts";
import type { MapData, MapLink } from "../shared/types.ts";

const link = (a: string, b: string, type: MapLink["type"], score = 0): MapLink => ({ a, b, type, score } as MapLink);
const links = mapConnections({ nodes: [], links: [
  link("r1", "w6", "similar", 0.27),
  link("r2", "w6", "similar", 0.4),
  link("r1", "copy", "same"),
  link("r1", "weak", "similar", 0.1),
  link("r1", "r2", "similar", 0.9),
  link("note:a", "r1", "evidence"),
] } as unknown as MapData);

describe("alsoTied", () => {
  it("lists documents tied to the results but not listed, strongest tie first", () => {
    const got = alsoTied(["r1", "r2"], links, new Set(["r1", "r2"]));
    expect(got.map((g) => g.id)).toEqual(["note:a", "w6"]);
    expect(got[1]).toMatchObject({ from: "r2" }); // the stronger of its two ties
  });
  it("leaves out stored-twice copies, weak similarity and what a filter drops", () => {
    const got = alsoTied(["r1"], links, new Set(["r1"]), { keep: (id) => !id.startsWith("note:") });
    expect(got.map((g) => g.id)).toEqual(["r2", "w6"]);
  });
  it("applies source, tag, kind, and combined filters consistently to tied items (C2)", () => {
    const nodes = new Map([
      ["r2", { kind: "pdf", where: { type: "nas" }, tags: [] as string[] }],
      ["w6", { kind: "text", where: { type: "web" }, tags: ["강의", "기말"] }],
    ]);
    const match = (opts: { kind?: string; source?: string; tag?: string }) => (id: string) => {
      const n = nodes.get(id);
      if (!n) return false;
      if (opts.kind && n.kind !== opts.kind) return false;
      if (opts.source && n.where.type !== opts.source) return false;
      if (opts.tag && !n.tags.includes(opts.tag)) return false;
      return true;
    };
    expect(alsoTied(["r1"], links, new Set(["r1"]), { keep: match({ source: "nas" }) }).map((g) => g.id)).toEqual(["r2"]);
    expect(alsoTied(["r1"], links, new Set(["r1"]), { keep: match({ tag: "기말" }) }).map((g) => g.id)).toEqual(["w6"]);
    expect(alsoTied(["r1"], links, new Set(["r1"]), { keep: match({ kind: "text", source: "web", tag: "강의" }) }).map((g) => g.id)).toEqual(["w6"]);
    expect(alsoTied(["r1"], links, new Set(["r1"]), { keep: match({ kind: "pdf", tag: "기말" }) })).toEqual([]);
  });
});
