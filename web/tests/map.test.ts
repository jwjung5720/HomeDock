import { describe, expect, it } from "vitest";
import { bigrams, buildMap, type Doc } from "../server/mapdata.ts";

const doc = (id: string, group: string, text: string, hash: string | null = null): Doc => ({
  node: { id, title: id, kind: "text", group, where: { type: "stored", label: "", detail: "", state: "ok" }, date: "" },
  text,
  hash,
});

describe("map data", () => {
  it("bigrams ignore spaces and punctuation", () => {
    expect([...bigrams("검색 색인!").keys()]).toEqual(["검색", "색인"]);
  });
  it("groups by place, links identical files and similar texts with their reason", () => {
    const m = buildMap([
      doc("pdf-upload", "이 PC에서 넣음", "누리 아웃도어는 새 옷 대신 수선 서비스를 광고했다. 재방문 고객 비율", "h1"),
      doc("nas:pdf", "NAS · 학교", "누리 아웃도어는 새 옷 대신 수선 서비스를 광고했다. 재방문 고객 비율", "h1"),
      doc("memo", "이 PC에서 넣음", "수선 서비스를 광고한 누리 아웃도어 사례 정리 메모, 재방문 고객"),
      doc("recipe", "웹에서 저장", "바나나 팬케이크 굽는 법 약불에서 두 분씩 뒤집기"),
      // unrelated documents, so common syllables stop counting (idf)
      doc("os", "NAS · 학교", "운영체제 페이지 교체 알고리즘 LRU FIFO 비교 정리"),
      doc("trip", "이 PC에서 넣음", "오사카 여행 일정 주유패스 오사카성 공중정원 동선"),
      doc("money", "NAS · 학교", "여행 경비 정산 항공 숙소 교통 1인 금액 합계"),
      doc("hash", "웹에서 저장", "해시 충돌 처리 체이닝 선형 탐사 이중 해시 비교"),
    ]);
    expect(m.groups).toEqual([{ id: "이 PC에서 넣음", count: 3 }, { id: "NAS · 학교", count: 3 }, { id: "웹에서 저장", count: 2 }]);
    expect(m.links.find((l) => l.type === "same")).toMatchObject({ a: "pdf-upload", b: "nas:pdf", score: 1 });
    const sim = m.links.filter((l) => l.type === "similar");
    expect(sim.some((l) => [l.a, l.b].includes("memo"))).toBe(true);
    expect(sim.some((l) => [l.a, l.b].includes("recipe"))).toBe(false);
    // the identical pair is not linked twice
    expect(m.links.filter((l) => [l.a, l.b].sort().join() === ["nas:pdf", "pdf-upload"].sort().join())).toHaveLength(1);
  });
});
