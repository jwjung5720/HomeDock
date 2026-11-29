import { describe, expect, it } from "vitest";
import { bodyDiff, lineDiff } from "../shared/lineDiff.ts";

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

describe("bodyDiff", () => {
  it("compares whole notes, folding long unchanged runs around a change", () => {
    const a = Array.from({ length: 50 }, (_, i) => `줄 ${i + 1}`);
    const b = [...a.slice(0, 20), "새 줄", ...a.slice(21)];
    const d = bodyDiff(a.join("\n"), b.join("\n"))!;
    expect(d.map((x) => x.kind)).toEqual(["skip", "same", "same", "del", "add", "same", "same", "skip"]);
    expect(d[0]).toEqual({ kind: "skip", count: 18 });
    expect(d[3]).toMatchObject({ text: "줄 21", then: 21, now: null });
    expect(d[4]).toMatchObject({ text: "새 줄", then: null, now: 21 });
    expect(d[7]).toEqual({ kind: "skip", count: 27 });
  });
  it("numbers the lines after an insertion by today's note", () => {
    const d = bodyDiff("a\nb\nc", "a\nx\ny\nb\nc", 5)!;
    expect(d.at(-1)).toMatchObject({ kind: "same", text: "c", then: 3, now: 5 });
  });
  it("gives up on a huge changed middle instead of using a lot of memory", () => {
    const big = (p: string) => Array.from({ length: 3000 }, (_, i) => p + i).join("\n");
    expect(bodyDiff(big("a"), big("b"))).toBeNull();
    expect(bodyDiff("같음", "같음")).toEqual([{ kind: "same", text: "같음", then: 1, now: 1 }]);
  });
});
