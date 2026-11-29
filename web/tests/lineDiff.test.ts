import { describe, expect, it } from "vitest";
import { lineDiff } from "../shared/lineDiff.ts";

const L = (...t: string[]) => t.map((text, i) => ({ n: i + 1, text }));
describe("lineDiff", () => {
  it("marks removed, added and kept lines with their line numbers then and now", () => {
    const d = lineDiff(L("a", "b", "c"), L("a", "B", "c", "d"));
    expect(d.map((x) => `${x.kind}:${x.text}`)).toEqual(["same:a", "del:b", "add:B", "same:c", "add:d"]);
    expect(d[2]).toMatchObject({ then: null, now: 2 });
    expect(d[3]).toMatchObject({ then: 3, now: 3 });
  });
  it("is all same for unchanged lines", () => {
    expect(lineDiff(L("x", "y"), L("x", "y")).every((x) => x.kind === "same")).toBe(true);
  });
});
