import { describe, expect, it } from "vitest";
import { distinguish, titleKey } from "../shared/distinguish.ts";
import type { Where } from "../shared/types.ts";

const nas = (id: string, title: string, path: string) => ({
  id,
  title,
  fileName: path.split("/").pop()!,
  url: null,
  createdAt: "2026-11-02T09:05:00",
  where: { type: "nas", label: "NAS", detail: path, state: "ok" } as Where,
});

describe("distinguish", () => {
  it("treats numbered and spaced variants of a title as alike", () => {
    expect(titleKey("마케팅원론 중간고사 정리 (2).pdf")).toBe(titleKey("마케팅원론중간고사정리"));
    expect(titleKey("마케팅원론 기말")).not.toBe(titleKey("마케팅원론 중간"));
  });

  it("leaves results with titles of their own alone", () => {
    expect(distinguish([nas("a", "회의록", "학교/a.pdf"), nas("b", "견적서", "학교/b.pdf")]).size).toBe(0);
  });

  it("uses the shortest path tail that tells alike titles apart", () => {
    const m = distinguish([
      nas("a", "중간고사 정리", "학교/2024/마케팅/정리.pdf"),
      nas("b", "중간고사 정리", "학교/2025/마케팅/정리.pdf"),
      nas("c", "다른 문서", "학교/2025/기타.pdf"),
    ]);
    expect(m.get("a")).toBe("2024/마케팅/정리.pdf");
    expect(m.get("b")).toBe("2025/마케팅/정리.pdf");
    expect(m.has("c")).toBe(false);
  });

  it("falls back to when it was saved if the place is the same", () => {
    const stored = (id: string, at: string) => ({ id, title: "스크린샷", fileName: "shot.png", url: null, createdAt: at, where: { type: "stored", label: "이 PC에서 넣음", detail: "Karakeep에 보관된 사본", state: "ok" } as Where });
    const m = distinguish([stored("a", "2026-11-02T09:05:00"), stored("b", "2026-11-03T18:30:00")]);
    expect(m.get("a")).toBe("shot.png · 11월 2일 09:05");
    expect(m.get("b")).toBe("shot.png · 11월 3일 18:30");
  });
});
