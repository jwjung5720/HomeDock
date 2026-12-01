import { describe, expect, it } from "vitest";
import { collapseCopies } from "../shared/sameFile.ts";

type T = { id: string; h: string | null; at: string; copies?: string[] };
const run = (xs: T[]) => collapseCopies(xs, (x) => x.h, (x) => x.at);

describe("one file in two places", () => {
  it("keeps the better-ranked copy and names the other place", () => {
    const out = run([{ id: "nas:1", h: "a", at: "NAS · 학교" }, { id: "kk1", h: "b", at: "이 PC에서 넣음" }, { id: "kk2", h: "a", at: "이 PC에서 넣음" }]);
    expect(out.map((x) => x.id)).toEqual(["nas:1", "kk1"]);
    expect(out[0].copies).toEqual(["이 PC에서 넣음"]);
  });
  it("keeps items without a key, and does not list the same place twice", () => {
    const out = run([{ id: "x", h: null, at: "웹" }, { id: "y", h: null, at: "웹" }, { id: "a", h: "k", at: "NAS" }, { id: "b", h: "k", at: "PC" }, { id: "c", h: "k", at: "PC" }]);
    expect(out.map((x) => x.id)).toEqual(["x", "y", "a"]);
    expect(out[2].copies).toEqual(["PC"]);
  });
  it("does not change the input", () => {
    const input: T[] = [{ id: "a", h: "k", at: "NAS" }, { id: "b", h: "k", at: "PC" }];
    run(input);
    expect(input[0].copies).toBeUndefined();
  });
});
