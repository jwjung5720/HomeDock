// Margin citations: the short name and place a memo's margin shows beside a cited paragraph, which paragraph
// it sits beside, and the words it uses when the original changed. Synthetic texts only.
import { describe, expect, it } from "vitest";
import { checkEvidence, evidenceMarkdown, type EvidenceRef } from "../shared/evidence.ts";
import { citeBlocks, isMissing, marginState, sourceName } from "../shared/citeMargin.ts";
import { locate } from "../shared/locate.ts";

const TEXT = "첫 줄\n둘째 줄에는 마감이 12월 1일이라고 적혀 있다.\n셋째 줄";
const cite = (title: string, q = "마감이 12월 1일") =>
  evidenceMarkdown({ itemId: "nas:abc", title, revision: "nas:r1", hit: locate(TEXT, q).hits[0] });

describe("sourceName", () => {
  it("drops the file ending and keeps the place from the link's words", () => {
    expect(sourceName("수업노트.pdf · 3쪽")).toEqual({ short: "수업노트", full: "수업노트.pdf", where: "3쪽" });
    expect(sourceName("회의록.md · 12줄")).toEqual({ short: "회의록", full: "회의록.md", where: "12줄" });
  });
  it("cuts a long Korean file name and keeps the whole name for the label", () => {
    const n = sourceName("2024학년도 2학기 열환경 조사 보고서_최종본_수정.hwp · 10쪽");
    expect(n.short).toBe("2024학년도 2…");
    expect(Array.from(n.short).length).toBeLessThanOrEqual(10);
    expect(n.full).toBe("2024학년도 2학기 열환경 조사 보고서_최종본_수정.hwp");
    expect(n.where).toBe("10쪽");
  });
  it("cuts by characters, never inside a surrogate pair", () => {
    expect(sourceName("😀".repeat(12), 5).short).toBe("😀😀😀😀…");
  });
  it("words without a place, and empty words", () => {
    expect(sourceName("그냥 링크")).toEqual({ short: "그냥 링크", full: "그냥 링크", where: "" });
    expect(sourceName("  ").full).toBe("원문");
  });
});

describe("citeBlocks", () => {
  it("puts the mark beside the first line of the quote the app writes", () => {
    const body = "## 결론\n\n마감은 지켜야 한다.\n\n" + cite("수업노트.pdf") + "\n\n이어서 쓰는 문단";
    const blocks = citeBlocks(body);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].line).toBe(5);
    expect(body.split("\n")[4].startsWith("> ")).toBe(true);
    expect(blocks[0].items[0].label).toBe("수업노트.pdf · 2줄");
  });
  it("a citation inside a paragraph marks the paragraph's first line; a list item is its own", () => {
    const href = cite("자료").match(/\((#open=[^)]+)\)/)![1];
    const body = `한 문단의 첫 줄\n둘째 줄에서 [자료 · 2줄](${href}) 인용\n\n- 항목 하나\n- 항목 둘 [자료 · 2줄](${href})`;
    expect(citeBlocks(body).map((b) => b.line)).toEqual([1, 5]);
  });
  it("two citations in one paragraph share a mark; the same link twice counts once", () => {
    const a = cite("가.pdf"), b = cite("나.pdf", "셋째 줄");
    const body = a + "\n" + b.split("\n")[1] + "\n" + a.split("\n")[1];
    const [block] = citeBlocks(body);
    expect(block.line).toBe(1);
    expect(block.items.map((e) => e.label)).toEqual(["가.pdf · 2줄", "나.pdf · 3줄"]);
  });
  it("ignores code and memos without citations", () => {
    expect(citeBlocks("그냥 메모\n\n- [ ] 할 일")).toEqual([]);
    expect(citeBlocks("```\n" + cite("코드") + "\n```")).toEqual([]);
  });
});

describe("marginState", () => {
  const ref = (q: string, start: number): EvidenceRef => ({ itemId: "nas:abc", start, end: start + q.length, revision: "nas:r1", quote: q });
  const q = "마감이 12월 1일";
  const r = ref(q, TEXT.indexOf(q));
  it("says nothing when the place is as it was", () => {
    expect(marginState(checkEvidence(TEXT, "nas:r1", r)).tag).toBeNull();
    expect(marginState(null).tag).toBeNull();
  });
  it("moved, changed, gone and unreadable are told in words", () => {
    expect(marginState(checkEvidence("앞에 한 줄 더\n" + TEXT, "nas:r2", r)).tag).toBe("옮겨짐");
    expect(marginState(checkEvidence(TEXT.replace("12월 1일", "12월 8일"), "nas:r2", r)).tag).toBe("바뀜");
    expect(marginState(checkEvidence(TEXT, "nas:r2", { ...r, quote: null })).tag).toBe("바뀜");
    expect(marginState(checkEvidence(null, "nas:r2", r)).tag).toBe("글자 없음");
    expect(marginState({ status: "missing" })).toEqual({ tag: "사라짐", note: expect.stringContaining("찾을 수 없어요") });
    expect(marginState({ status: "error" }).tag).toBe("확인 못 함");
  });
  it("a moved quote's note says where it is now", () => {
    expect(marginState(checkEvidence("앞에 한 줄 더\n" + TEXT, "nas:r2", r)).note).toContain("3줄");
  });
  it("tells a missing original from a failed read", () => {
    expect(isMissing("없는 파일")).toBe(true);
    expect(isMissing("서버에 연결하지 못했어요")).toBe(false);
  });
});
