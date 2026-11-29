import { describe, expect, it } from "vitest";
import { noteFile } from "../shared/noteFile.ts";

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
});
