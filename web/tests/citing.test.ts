import { describe, expect, it } from "vitest";
import { citingParagraphs } from "../shared/citing.ts";
import { evidenceMarkdown } from "../shared/evidence.ts";

const cite = (itemId: string, start: number, quote: string) =>
  evidenceMarkdown({ itemId, title: "강의.pdf", revision: "r1", hit: { start, end: start + quote.length, quote, page: 3, line: 1 } });

describe("citingParagraphs", () => {
  it("finds the writer's paragraph above each quote of the source, telling three quotes apart", () => {
    const body = [
      "# 정리", "",
      "정규화는 중복을 줄인다.", "시험에 나온다고 함.", "",
      cite("src1", 10, "정규화는 중복을 줄인다"), "",
      "트랜잭션은 ACID를 지킨다.", "",
      cite("src1", 50, "ACID"), "",
      cite("other", 1, "다른 자료"), "",
      cite("src1", 90, "고립 수준"), // right under another quote: no paragraph of its own
    ].join("\n");
    const r = citingParagraphs(body, "src1");
    expect(r.map((c) => [c.line, c.context, c.quote])).toEqual([
      [3, "정규화는 중복을 줄인다. 시험에 나온다고 함.", "정규화는 중복을 줄인다"],
      [9, "트랜잭션은 ACID를 지킨다.", "ACID"],
      [17, "", "고립 수준"],
    ]);
    expect(citingParagraphs(body, "none")).toEqual([]);
  });
  it("a link inside a sentence cites that sentence's paragraph", () => {
    const href = cite("src1", 3, "근거").split("](")[1].slice(0, -1);
    const body = `첫 문단\n\n이 주장은 [강의 3쪽](${href})에 나온다.\n이어지는 줄\n\n끝`;
    expect(citingParagraphs(body, "src1")).toMatchObject([{ line: 3, context: "이 주장은 강의 3쪽에 나온다. 이어지는 줄", quote: "근거" }]);
  });
  it("keeps both paragraphs when the same href is cited twice and ignores code examples (B1)", () => {
    const href = cite("src1", 3, "근거").split("](")[1].slice(0, -1);
    const body = [
      `첫 번째 문단 [강의 3쪽](${href})`,
      "",
      `인라인 예시 \`[코드](${href})\``,
      "",
      `두 번째 문단 [강의 3쪽](${href})`,
      "",
      "```md",
      `[펜스 예시](${href})`,
      "```",
    ].join("\n");
    const r = citingParagraphs(body, "src1");
    expect(r.map((c) => [c.line, c.context])).toEqual([
      [1, "첫 번째 문단 강의 3쪽"],
      [5, "두 번째 문단 강의 3쪽"],
    ]);
    const onlyCode = `\`[인라인](${href})\`\n\n\`\`\`\n[펜스](${href})\n\`\`\``;
    expect(citingParagraphs(onlyCode, "src1")).toEqual([]);
  });
});
