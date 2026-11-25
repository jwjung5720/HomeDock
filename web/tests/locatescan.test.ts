import { describe, expect, it } from "vitest";
import { locateBatch, type CandidatePage } from "../server/locatescan.ts";
import type { Item } from "../shared/types.ts";

const item = (id: string): Item => ({
  id, kind: "text", title: id, fileName: null, url: null, site: null, createdAt: "2026-11-01T00:00:00Z", tags: [], summary: null, thumb: null, original: null,
  passage: null, processing: false, where: { type: "stored", label: "", detail: "", state: "ok" },
});
const SENT = "11월 26일까지 제출";
/** a search engine with `n` candidates for any term, served `per` at a time; texts[i] overrides document i */
function engine(n: number, per: number, texts: Record<number, string | Error> = {}, terms?: Record<string, number>) {
  const asked: string[] = [];
  const page = async (term: string, cursor: string | null): Promise<CandidatePage> => {
    asked.push(term);
    const total = terms ? (terms[term] ?? 0) : n;
    const from = cursor ? Number(cursor) : 0;
    const cands = [];
    for (let i = from; i < Math.min(total, from + per); i++) {
      const t = texts[i];
      cands.push({ id: "d" + i, item: item("d" + i), read: async () => { if (t instanceof Error) throw t; return { text: t ?? "관련 없는 글", revision: "r" }; } });
    }
    return { cands, next: from + per < total ? String(from + per) : null };
  };
  return { page, asked };
}
async function all(q: string, page: (t: string, c: string | null) => Promise<CandidatePage>, budget?: number) {
  const out = { docs: [] as string[], checked: new Set<string>(), failed: [] as string[], batches: 0 };
  let cursor: string | null = null;
  do {
    const r = await locateBatch(q, cursor, page, budget);
    out.batches++;
    r.docs.forEach((d) => out.docs.push(d.item.id));
    r.checkedIds.forEach((id) => out.checked.add(id));
    r.failed.forEach((f) => out.failed.push(f.id));
    cursor = r.next;
  } while (cursor);
  return out;
}

describe("sentence search checks every candidate", () => {
  it("reaches a sentence that only the 31st candidate has", async () => {
    const { page } = engine(31, 10, { 30: `안내: ${SENT}하세요` });
    const r = await locateBatch(SENT, null, page);
    expect(r.docs.map((d) => d.item.id)).toEqual(["d30"]);
    expect(r.checkedIds).toHaveLength(31);
    expect(r.next).toBeNull();
  });
  it("beyond 100 candidates: the batch says more remain, and continuing finds it", async () => {
    const { page } = engine(250, 100, { 240: SENT });
    const first = await locateBatch(SENT, null, page);
    expect(first.docs).toEqual([]);
    expect(first.next).not.toBeNull(); // not "0곳" yet
    const r = await all(SENT, page);
    expect(r.docs).toEqual(["d240"]);
    expect(r.checked.size).toBe(250);
  });
  it("an unreadable document is reported, the others still show their places", async () => {
    const { page } = engine(5, 10, { 1: new Error("NAS 끊김"), 3: SENT });
    const r = await locateBatch(SENT, null, page);
    expect(r.docs.map((d) => d.item.id)).toEqual(["d3"]);
    expect(r.failed).toEqual([{ id: "d1", title: "d1" }]);
    expect(r.checkedIds).not.toContain("d1");
  });
  it("when the whole sentence finds nothing, its longest words are searched, all pages of each", async () => {
    const { page, asked } = engine(0, 2, { 4: SENT }, { "11월": 6, "26일까지": 0, "제출": 3 });
    const r = await all(SENT, page, 2);
    expect(r.docs).toEqual(["d4"]);
    expect(asked[0]).toBe(SENT);
    expect(new Set(asked)).toEqual(new Set([SENT, "26일까지", "11월", "제출"]));
  });
  it("rejects a cursor that was not made by the server", async () => {
    const { page } = engine(1, 1);
    await expect(locateBatch(SENT, "garbage", page)).rejects.toThrow();
  });
});
