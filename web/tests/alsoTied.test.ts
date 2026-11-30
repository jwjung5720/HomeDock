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
});
