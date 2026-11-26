import { describe, expect, it } from "vitest";
import { locate, resolveMark, sentenceRegex } from "../shared/locate.ts";

// The 04 handoff fixtures, byte for byte
const README = "초기 점검\n🔎 검색 색인을\n다시 만들었다.\n배포 후 점검\n검색 색인을 다시 만들었다.\n";
const RETRO = "어제 해결한 일\n검색 색인을 다시 만들었다.\n속도를 확인했다.\n";
const Q = "검색 색인을 다시 만들었다.";

describe("locate: handoff fixtures", () => {
  it("README has 2 places: lines 2–3 (across the newline) and line 5", () => {
    const r = locate(README, Q);
    expect(r.total).toBe(2);
    expect(r.hits.map((h) => [h.line, h.lineEnd])).toEqual([[2, 3], [5, 5]]);
    // first: from '검색' to '.', newline included, emoji and its space excluded
    expect(r.hits[0].quote).toBe("검색 색인을\n다시 만들었다.");
    expect(README.slice(r.hits[0].start - 3, r.hits[0].start)).toBe("🔎 ");
    expect(r.hits[1].quote).toBe(Q);
  });
  it("회고 has 1 place on line 2", () => {
    const r = locate(RETRO, Q);
    expect(r.hits.map((h) => h.line)).toEqual([2]);
    expect(RETRO.slice(r.hits[0].start, r.hits[0].end)).toBe(Q);
  });
  it("NFD text: found on line 2 and the range covers exactly the original (decomposed) characters", () => {
    const nfd = RETRO.normalize("NFD");
    const [h] = locate(nfd, Q).hits;
    expect(h.line).toBe(2);
    expect(nfd.slice(h.start, h.end)).toBe(Q.normalize("NFD"));
    expect(nfd.slice(h.start, h.end).normalize("NFC")).toBe(Q);
  });
  it("CRLF text: line 2, exact range", () => {
    const crlf = RETRO.replace(/\n/g, "\r\n");
    const [h] = locate(crlf, Q).hits;
    expect(h.line).toBe(2);
    expect(crlf.slice(h.start, h.end)).toBe(Q);
  });
  it("long file: 100 lines in front moves the line numbers, not the match", () => {
    const long = Array.from({ length: 100 }, (_, i) => `앞 줄 ${i + 1}`).join("\n") + "\n" + README;
    expect(locate(long, Q).hits.map((h) => h.line)).toEqual([102, 105]);
  });
});

describe("locate: rules", () => {
  it("collapses whitespace but does not remove it", () => {
    expect(locate("재 시도", "재시도").total).toBe(0);
    expect(locate("재시도", "재 시도").total).toBe(0);
    expect(locate("재  \t\n 시도", "재 시도").hits[0].quote).toBe("재  \t\n 시도");
  });
  it("ignores English case, keeps the original letters", () => {
    expect(locate("Run NPM Test now", "npm test").hits[0].quote).toBe("NPM Test");
    const t = "ÄRGER und mehr";
    expect(locate(t, "ärger").hits[0].quote).toBe("ÄRGER");
    expect(locate("A\u0308rger".normalize("NFD"), "ärger").total).toBe(1);
  });
  it("does not count overlapping matches", () => {
    expect(locate("아아아", "아아").total).toBe(1);
    expect(locate("아아아아", "아아").total).toBe(2);
  });
  it("empty / whitespace query and no match", () => {
    expect(locate(README, "   \n").total).toBe(0);
    expect(locate(README, "없는 문장이다.").total).toBe(0);
  });
  it("caps candidates at 50 but reports the real total", () => {
    const r = locate("가나 ".repeat(120), "가나");
    expect(r.hits).toHaveLength(50);
    expect(r.total).toBe(120);
  });
  it("tells the PDF page", () => {
    const pdf = "1쪽\n----------------Page (0) Break----------------\n둘째 쪽 문장.\n----------------Page (1) Break----------------\n";
    expect(locate(pdf, "둘째 쪽 문장.").hits[0].page).toBe(2);
  });
  it("matches decomposed Hangul and treats regex characters literally", () => {
    const t = " \u1100\u1161\u11a8 A\r\nb ";
    expect(locate(t, "각 a b").hits[0].quote).toBe("\u1100\u1161\u11a8 A\r\nb");
    expect(locate("가격 (3,300엔)?", "(3,300엔)?").total).toBe(1);
    expect(sentenceRegex("  ")).toBeNull();
  });
  it("20 MiB of text in under a second", () => {
    const big = ("배포 후 점검 로그 줄입니다. Lorem ipsum dolor.\n").repeat(Math.ceil((20 * 1024 * 1024) / 70)) + Q;
    const t0 = performance.now();
    const r = locate(big, Q);
    const ms = performance.now() - t0;
    expect(r.total).toBe(1);
    expect(ms).toBeLessThan(1000);
  });
});

describe("resolveMark: finding a saved place again", () => {
  const first = locate(README, Q).hits[1]; // the line-5 one
  const mark = { revision: "r1", start: first.start, end: first.end, quote: first.quote, prefix: first.prefix, suffix: first.suffix };
  it("same revision → same range", () => {
    expect(resolveMark(README, "r1", mark)).toEqual({ status: "same", start: first.start, end: first.end });
  });
  it("edited document → re-found by its surroundings", () => {
    const edited = "새로 추가한 첫 줄\n" + README;
    const r = resolveMark(edited, "r2", mark);
    expect(r.status).toBe("moved");
    if (r.status === "moved") {
      expect(edited.slice(r.start, r.end)).toBe(Q);
      expect(edited.slice(0, r.start)).toContain("배포 후 점검");
    }
  });
  it("ambiguous when the surroundings don't decide, gone when the sentence was removed", () => {
    const twice = "x\n" + Q + "\ny\n" + Q + "\n";
    expect(resolveMark(twice, "r3", { ...mark, prefix: "", suffix: "" }).status).toBe("ambiguous");
    expect(resolveMark("전부 바뀐 글", "r4", mark).status).toBe("gone");
  });
});

describe("locate: context around PDF page breaks", () => {
  const brk = (i: number) => `\n----------------Page (${i}) Break----------------\n`;
  it("a page marker cut by the context window never shows up in the context", () => {
    // the 40-char window starts inside the marker that ends page 34
    const text = "앞쪽 본문입니다." + brk(33) + "35장 이 쪽에는 해파리무늬 패키지 사례가 나온다. 뒤" + brk(34) + "36장";
    for (const h of locate(text, "해파리무늬 패키지").hits.concat(locate(text, "사례가 나온다.").hits)) {
      expect(h.prefix + h.suffix).not.toMatch(/Page|Break|---/);
      expect(h.page).toBe(35);
    }
    expect(locate(text, "해파리무늬 패키지").hits[0].prefix).toContain("35장 이 쪽에는");
  });
});
