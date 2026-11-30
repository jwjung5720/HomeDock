// Evidence links in notes: made from a chosen place, found again in a note body, and checked against
// the document as it is now (never painting an old range onto changed text). Synthetic texts only.
import { describe, expect, it } from "vitest";
import { checkEvidence, evidenceHash, evidenceMarkdown, evidenceNotice, evidenceTargets, findEvidence, parseEvidenceHash } from "../shared/evidence.ts";
import { locate } from "../shared/locate.ts";

const PB = (n: number) => `\n----------------Page (${n}) Break----------------\n`;
const QUOTE = "제출 마감은 12월 1일 (월) 18시다.";
const pdfV1 = "1쪽 머리말" + PB(0) + "2쪽 일반 내용" + PB(1) + `3쪽 조건: ${QUOTE} 이후는 받지 않는다.` + PB(2);
// revised: one page inserted before, so the same sentence is now on page 4
const pdfV2 = "1쪽 머리말" + PB(0) + "새로 넣은 쪽" + PB(1) + "2쪽 일반 내용" + PB(2) + `3쪽 조건: ${QUOTE} 이후는 받지 않는다.` + PB(3);
// revised: the date changed
const pdfV3 = pdfV1.replace("12월 1일 (월)", "12월 8일 (월)");

const pick = (text: string, q: string) => locate(text, q).hits[0];

describe("evidence links", () => {
  it("round-trips a place through Markdown, parentheses and newlines included", () => {
    const hit = pick(pdfV1, QUOTE);
    expect(hit.page).toBe(3);
    const md = evidenceMarkdown({ itemId: "nas:abc123", title: "공모 요강 [최종]", revision: "nas:" + "f".repeat(64), hit });
    expect(md.split("\n")[0]).toBe(`> ${QUOTE}`);
    expect(md).toContain("[공모 요강 최종 · 3쪽](#open=nas%3Aabc123&at=");
    expect(md).not.toMatch(/\]\([^)]*\([^)]*\)/); // no raw parenthesis inside the link target
    const body = `# 회의 메모\n\n제출 조건 확인\n\n${md}\n`;
    const [e] = findEvidence(body);
    expect(e).toMatchObject({ itemId: "nas:abc123", start: hit.start, end: hit.end, revision: "nas:" + "f".repeat(64), quote: QUOTE, label: "공모 요강 최종 · 3쪽", line: 6 });
    const multi = "a\nb";
    expect(parseEvidenceHash(evidenceHash({ itemId: "x1", start: 1, end: 4, revision: "kk:2026", quote: multi }))!.quote).toBe(multi);
  });

  it("accepts only in-app places: valid ids and ranges, this ReFind's origin", () => {
    const h = "#open=abc&at=3-9&rev=kk%3A1&quote=hello";
    expect(parseEvidenceHash(h)).toEqual({ itemId: "abc", start: 3, end: 9, revision: "kk:1", quote: "hello" });
    for (const bad of ["#open=../etc&at=1-2&rev=r", "#open=a%2Fb&at=1-2&rev=r", "#open=abc&at=5-5&rev=r", "#open=abc&at=x&rev=r", "#open=abc&at=1-2", "#at=1-2&rev=r", "#open=abc&at=1-2&rev=r&quote="])
      expect(parseEvidenceHash(bad), bad).toBeNull();
    const body = [
      `[내 ReFind](http://127.0.0.1:5180/${h})`,
      `[다른 곳](https://evil.example/${h})`,
      `[다른 경로](http://127.0.0.1:5180/x/${h})`,
      `[일반 링크](https://example.com/page)`,
      `붙여넣은 주소 http://127.0.0.1:5180/#open=def&at=1-2&rev=r 끝`,
      `[해시만](#open=ghi&at=1-2&rev=r)`,
    ].join("\n");
    expect(findEvidence(body, "http://127.0.0.1:5180").map((e) => e.itemId)).toEqual(["abc", "def", "ghi"]);
    expect(findEvidence(body).map((e) => e.itemId)).toEqual(["ghi"]); // without a known origin only in-app hashes
  });

  it("an unchanged document opens the exact place", () => {
    const hit = pick(pdfV1, QUOTE);
    const ref = { itemId: "nas:a", start: hit.start, end: hit.end, revision: "nas:1", quote: QUOTE };
    const c = checkEvidence(pdfV1, "nas:1", ref);
    expect(c).toMatchObject({ status: "same", hit: { start: hit.start, page: 3, quote: QUOTE } });
    expect(evidenceNotice(c, ref, "link")).toBeNull();
    expect(evidenceNotice(c, ref, "note")!.tone).toBe("ok");
  });

  it("a revised document: the quote is found where it is now (other page), and that is said", () => {
    const hit = pick(pdfV1, QUOTE);
    const ref = { itemId: "nas:a", start: hit.start, end: hit.end, revision: "nas:1", quote: QUOTE };
    const c = checkEvidence(pdfV2, "nas:2", ref);
    expect(c.status).toBe("found");
    if (c.status !== "found") return;
    expect(c.hit.page).toBe(4);
    expect(pdfV2.slice(c.hit.start, c.hit.end)).toBe(QUOTE);
    expect(c.samePlace).toBe(false);
    expect(evidenceNotice(c, ref)).toMatchObject({ tone: "warn" });
    expect(evidenceNotice(c, ref)!.text).toContain("4쪽");
  });

  it("an edited quote is never highlighted, and the old words are shown instead", () => {
    const hit = pick(pdfV1, QUOTE);
    const ref = { itemId: "nas:a", start: hit.start, end: hit.end, revision: "nas:1", quote: QUOTE };
    // same length edit at the same offsets: a position-only check would paint the new date as if quoted
    expect(pdfV3.slice(hit.start, hit.end)).not.toBe(QUOTE);
    const c = checkEvidence(pdfV3, "nas:3", ref);
    expect(c).toEqual({ status: "gone" });
    expect(evidenceNotice(c, ref)).toMatchObject({ tone: "warn", quote: QUOTE });
    // the same revision string but different characters (should not happen) is not trusted either
    expect(checkEvidence(pdfV3, "nas:1", ref).status).toBe("gone");
  });

  it("several copies: the one nearest the old place; links without a quote are not guessed", () => {
    const t1 = `A ${QUOTE} B ${QUOTE} C`;
    const second = locate(t1, QUOTE).hits[1];
    const t2 = "앞에 추가\n" + t1;
    const c = checkEvidence(t2, "r2", { itemId: "x", start: second.start, end: second.end, revision: "r1", quote: QUOTE });
    expect(c).toMatchObject({ status: "found", count: 2 });
    if (c.status === "found") expect(c.hit.start).toBe(second.start + "앞에 추가\n".length);
    expect(checkEvidence(t2, "r2", { itemId: "x", start: second.start, end: second.end, revision: "r1", quote: null })).toEqual({ status: "unverified" });
    expect(checkEvidence(null, "r2", { itemId: "x", start: 0, end: 2, revision: "r1", quote: "ab" })).toEqual({ status: "noText" });
    expect(checkEvidence("짧음", "r1", { itemId: "x", start: 0, end: 50, revision: "r1", quote: null })).toEqual({ status: "unverified" });
  });
});

describe("evidenceTargets (memo → item links on the map)", () => {
  it("collects ids from in-app hashes and from any ReFind address, once each", () => {
    const body = [
      "[해시](#open=aaa&at=1-2&rev=r)",
      "[PC 주소](http://127.0.0.1:5180/#open=bbb&at=1-2&rev=r)",
      "휴대폰에서 붙인 주소 https://box.example.ts.net/#open=nas%3Accc&at=3-4&rev=r",
      "[같은 것 다시](#open=aaa&at=5-6&rev=r)",
      "[다른 경로](http://127.0.0.1:5180/x/#open=zzz&at=1-2&rev=r)",
      "[일반 링크](https://example.com/page)",
    ].join("\n");
    expect([...evidenceTargets(body)].sort()).toEqual(["aaa", "bbb", "nas:ccc"]);
    expect(evidenceTargets("링크 없는 메모").size).toBe(0);
  });

  it("encodes lone UTF-16 surrogates without throwing URIError and round-trips normal Korean/parens/spaces (B8)", () => {
    const broken = "앞 \uD800 중간 \uDC00 뒤";
    const hash = evidenceHash({ itemId: "nas:1", start: 0, end: 10, revision: "r1", quote: broken });
    const parsed = parseEvidenceHash(hash);
    expect(parsed).not.toBeNull();
    expect(parsed!.quote).toBe("앞 \uFFFD 중간 \uFFFD 뒤");

    const normal = "한글 (괄호) 와 공백 [확인]";
    const normalHash = evidenceHash({ itemId: "nas:1", start: 5, end: 20, revision: "r1", quote: normal });
    expect(parseEvidenceHash(normalHash)?.quote).toBe(normal);
  });
});

import { relinkEvidence } from "../shared/evidence.ts";
describe("relinkEvidence", () => {
  it("moves a link to where the quote is now and updates its page, leaving the rest alone", () => {
    const old = evidenceHash({ itemId: "bk1", start: 10, end: 14, revision: "r1", quote: "근거" });
    const body = `앞 문장\n> 근거\n> — [보고서 · 2쪽](${old})\n뒤 [다른 링크](#view=notes&note=n${"1".repeat(20)})`;
    const out = relinkEvidence(body, old, { itemId: "bk1", start: 50, end: 54, revision: "r2", quote: "근거", page: 3, line: 7 });
    expect(out).toContain(`[보고서 · 3쪽](${evidenceHash({ itemId: "bk1", start: 50, end: 54, revision: "r2", quote: "근거" })})`);
    expect(out.startsWith("앞 문장\n> 근거\n> — [보고서 · 3쪽]")).toBe(true);
    expect(out.endsWith(`뒤 [다른 링크](#view=notes&note=n${"1".repeat(20)})`)).toBe(true);
    expect(out).not.toContain(old);
  });
});

describe("evidence address length", () => {
  it("keeps Korean readable and short, and reads every awkward character back", () => {
    const quote = "표면온도는 (32도) & 41% = 차이 #1 + [주의]\n다음 줄";
    const h = evidenceHash({ itemId: "nas:abc", start: 3, end: 40, revision: "r1", quote });
    expect(h).toContain("표면온도는");
    expect(h).not.toMatch(/[\s()[\]<>]/);
    const plain = "배포 전에 마이그레이션 스크립트를 반드시 건조 실행한다";
    expect(evidenceHash({ itemId: "nas:abc", start: 0, end: 9, revision: "r1", quote: plain }).length).toBeLessThan(plain.length + 40);
    expect(parseEvidenceHash(h)).toEqual({ itemId: "nas:abc", start: 3, end: 40, revision: "r1", quote });
    expect(findEvidence(`> x\n> — [자료](${h})`)[0].quote).toBe(quote);
  });
});
