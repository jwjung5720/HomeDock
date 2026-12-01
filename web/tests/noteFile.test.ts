import { describe, expect, it } from "vitest";
import { evidenceAsText, noteFile } from "../shared/noteFile.ts";

describe("noteFile", () => {
  const day = new Date("2026-11-29T10:00:00+09:00");
  it("names the file after the title without characters file systems refuse", () => {
    expect(noteFile('보고서: 초안 "최종"/v2?', "본문", "txt", day).name).toBe("보고서 초안 최종 v2.txt");
  });
  it("falls back to the date for a note without a title", () => {
    expect(noteFile("  ", "본문", "md", day).name).toBe("메모 2026-11-29.md");
  });
  it("turns in-app evidence links into readable sources", () => {
    const body = "> 인용문\n> — [보고서.pdf · 4쪽](#open=bk1&at=10-20&rev=r1&quote=%EC%9D%B8%EC%9A%A9)";
    expect(noteFile("t", body, "md", day).text).toBe("# t\n\n> 인용문\n> — (출처: 보고서.pdf · 4쪽)\n");
  });
  it("puts the title on top; txt uses Windows line ends so Notepad shows the lines", () => {
    expect(noteFile("제목", "첫 줄\n둘째 줄\n\n", "txt", day).text).toBe("제목\r\n\r\n첫 줄\r\n둘째 줄\r\n");
    expect(noteFile("제목", "## 소제목\n본문", "md", day).text).toBe("# 제목\n\n## 소제목\n본문\n");
  });
  it("exports legacy decorations as ordinary Markdown while preserving standard formatting", () => {
    const body = '<u>**굵게** <span data-refind-color="blue">파랑</span></u> · <mark>강조</mark> · ~~취소선~~\n\n- [ ] 할 일';
    expect(noteFile("제목", body, "md", day).text)
      .toBe("# 제목\n\n**굵게** 파랑 · 강조 · ~~취소선~~\n\n- [ ] 할 일\n");
  });
  it("keeps legacy tag examples, escapes, and unfamiliar HTML intact", () => {
    const body = [
      '`<u>예제</u>` · \\<u>이스케이프</u>',
      "",
      "> ```md", "> <mark>인용된 예제</mark>", "> ```",
      "",
      "```md", "> ```", "<mark>코드 예제</mark>", "```",
      "",
      "    <u>들여쓴 예제</u>",
      "",
      '<span data-refind-color="custom">외부 HTML</span>',
    ].join("\n");
    expect(noteFile("", body, "md", day).text).toBe(body + "\n");
  });
  it("changes only real evidence links: code fences, inline code, escapes and other links stay as written", () => {
    const link = "[강의.pdf · 1쪽](#open=nas%3A1&at=2-4&rev=abcd&quote=%EA%B0%9C%EB%85%90)";
    const body = [
      `인용: ${link} 끝`,
      "",
      "```md",
      link,
      "```",
      "",
      "~~~",
      `  ${link}`,
      "~~~",
      "",
      `문법은 \`${link}\` 처럼 써요.`,
      `이스케이프: \\${link.slice(0, -1)}\\)`,
      "[외부](https://example.com/#open=x) · [다른 메모](#view=notes&note=n123)",
      `> — [한글 파일명_최종(2).hwp · 3줄](#open=ab12cd34&at=0-2&rev=r1&quote=%EA%B0%80)`,
    ].join("\n");
    const md = noteFile("t", body, "md", day).text;
    expect(md).toContain("인용: (출처: 강의.pdf · 1쪽) 끝");
    expect(md).toContain("```md\n" + link + "\n```");
    expect(md).toContain("~~~\n  " + link + "\n~~~");
    expect(md).toContain("`" + link + "`");
    expect(md).toContain("[외부](https://example.com/#open=x) · [다른 메모](#view=notes&note=n123)");
    expect(md).toContain("> — (출처: 한글 파일명_최종(2).hwp · 3줄)");
    expect(md.match(/\(출처:/g)).toHaveLength(2);
    // txt: the same, with Windows line ends
    const txt = noteFile("t", body, "txt", day).text;
    expect(txt).toContain("```md\r\n" + link + "\r\n```");
    expect(txt.match(/\(출처:/g)).toHaveLength(2);
  });
  it("leaves a note without evidence byte for byte", () => {
    const body = "* 별표 목록\n\n1) 괄호 번호\n\n|a|b|\n|-|-|\n|1|2|";
    expect(noteFile("t", body, "md", day).text).toBe("# t\n\n" + body + "\n");
  });
  it("keeps indented code, and treats a lone backtick as plain text", () => {
    const link = "[문서 · 2쪽](#open=ab12cd34&at=0-2&rev=r1&quote=%EA%B0%80)";
    const body = `설명\n\n    ${link}\n\n홑 \` 다음 ${link}\n\n\`\`이어진\n${link}\`\``;
    const md = noteFile("t", body, "md", day).text;
    expect(md).toContain("    " + link);
    expect(md).toContain("홑 ` 다음 (출처: 문서 · 2쪽)");
    expect(md).toContain("``이어진\n" + link + "``");
  });
});

describe("links to other memos in an export", () => {
  it("keep the memo's name instead of an in-app address, except in code", () => {
    const id = "n" + "a".repeat(20);
    expect(evidenceAsText(`참고: [인터뷰 방법](#view=notes&note=${id})\n\`[예](#view=notes&note=${id})\``))
      .toBe(`참고: 인터뷰 방법(ReFind 메모)\n\`[예](#view=notes&note=${id})\``);
  });
  it("leaves Markdown image syntax untouched even with an in-app href (B8)", () => {
    const id = "n" + "a".repeat(20);
    const imgMemo = `![설명](#view=notes&note=${id})`;
    const imgEv = "![캡처](#open=nas%3A1&at=1-4&rev=r1&quote=%EA%B0%80)";
    expect(evidenceAsText(imgMemo)).toBe(imgMemo);
    expect(evidenceAsText(imgEv)).toBe(imgEv);
  });
});
