import { describe, expect, it } from "vitest";
import { pickedRange } from "../shared/quoteRange.ts";

describe("pickedRange", () => {
  const q = "1. 측정 개요\n2. 표면온도는 32도와 41도였다.\n3. 해석에 주의한다.";
  it("finds the dragged text even when the page collapsed its spacing", () => {
    const r = pickedRange(q, " 표면온도는 32도와   41도였다. ")!;
    expect(q.slice(r.from, r.to)).toBe("표면온도는 32도와 41도였다.");
  });
  it("matches across a line break shown as a space", () => {
    const r = pickedRange(q, "41도였다. 3. 해석")!;
    expect(q.slice(r.from, r.to)).toBe("41도였다.\n3. 해석");
  });
  it("picks the repeat nearest to where the selection started", () => {
    const r = pickedRange("가 나 가 나", "가", 4)!;
    expect(r).toEqual({ from: 4, to: 5 });
  });
  it("finds overlapping repeats like the middle 'aa' in 'aaaa' (B2)", () => {
    expect(pickedRange("aaaa", "aa", 1)).toEqual({ from: 1, to: 3 });
  });
  it("accounts for collapsed whitespace when picking between repeated Korean phrases (B2)", () => {
    const raw = "앞쪽    공백이     아주     많이     접히는     구간\n핵심 문장입니다\n핵심 문장입니다";
    const shown = raw.replace(/\s+/g, " ");
    const secondNear = shown.lastIndexOf("핵심 문장입니다");
    const r = pickedRange(raw, "핵심 문장입니다", secondNear)!;
    expect(r.from).toBe(raw.lastIndexOf("핵심 문장입니다"));
    expect(raw.slice(r.from, r.to)).toBe("핵심 문장입니다");
  });
  it("is null for text outside the quote, empty text, or the whole quote", () => {
    expect(pickedRange(q, "없는 말")).toBeNull();
    expect(pickedRange(q, "  ")).toBeNull();
    expect(pickedRange("짧은 인용", "짧은 인용")).toBeNull();
  });
});
