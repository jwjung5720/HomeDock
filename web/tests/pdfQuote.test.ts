import { describe, expect, it } from "vitest";
import { findPdfSelection, pageRanges } from "../shared/pdfQuote.ts";

const br = (i: number) => `\n----------------Page (${i}) Break----------------\n`;
const text = "브랜드 신뢰는 단번에\n만들어지지 않는다." + br(0) + "고객은 브랜드의 약속보다 실제로 겪은 행동을 근거로 신뢰를 판단한다." + br(1) + "요약: 고객은 브랜드의 약속보다\n실제로 겪은 행동을 근거로 신뢰를 판단한다.";

describe("pdf selection → exact range", () => {
  it("knows which page each part is on", () => {
    expect(pageRanges(text).map((r) => r.page)).toEqual([1, 2, 3]);
  });
  it("matches across different spacing and line breaks", () => {
    const r = findPdfSelection(text, "브랜드 신뢰는 단번에 만들어지지", 1)!;
    expect(text.slice(r.start, r.end)).toBe("브랜드 신뢰는 단번에\n만들어지지");
    expect(r.page).toBe(1);
  });
  it("takes the occurrence on the page the selection was made on", () => {
    const sel = "실제로 겪은\n행동을";
    const on2 = findPdfSelection(text, sel, 2)!, on3 = findPdfSelection(text, sel, 3)!;
    expect(on2.page).toBe(2);
    expect(on3.page).toBe(3);
    expect(on3.start).toBeGreaterThan(on2.start);
    expect(findPdfSelection(text, sel)).toBeNull(); // no page given and two places: not guessed
  });
  it("never spans a page marker and refuses what is not there", () => {
    expect(findPdfSelection(text, "만들어지지 않는다. 고객은", 1)).not.toBeNull(); // across a page break: still one place
    expect(findPdfSelection(text, "없는 문장", 1)).toBeNull();
    expect(findPdfSelection(text, "가", 1)).toBeNull();
  });
});
