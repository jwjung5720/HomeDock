import { describe, expect, it, vi } from "vitest";
import { chatTurn, readChatRequest } from "../server/chat.ts";
import type { Item } from "../shared/types.ts";

const pdf = {
  id: "archive", title: "운영 안내", kind: "pdf", where: { type: "stored" },
  passage: { page: 3, segs: [{t:"원본은 42일 보관합니다.",hit:true}] },
} as Item;
const request = { mode: "library" as const, question: "보관 기간", context: [] };

describe("workspace chat", () => {
  it("keeps only complete recent turns and rejects invalid modes", () => {
    const context = Array.from({length:5}, (_,i) => ({question:"질문"+i, answer:"가".repeat(1500)}));
    const r = readChatRequest({...request, context});
    expect(r?.context.map((p) => p.question)).toEqual(["질문3","질문4"]);
    expect(r?.context[0].answer.length).toBeLessThan(1500);
    expect(readChatRequest({...request,mode:"elsewhere"})).toBeNull();
  });

  it("streams saved evidence before answering and opens only returned source IDs", async () => {
    const search = vi.fn(async () => [pdf]);
    const events: unknown[] = [];
    await chatTurn(request, {
      search, textOf: async () => null,
      generate: async (_messages, delta) => delta("42일간 보관해요 [1]."),
    }, (e) => events.push(e));
    expect(events).toEqual([
      {type:"status",stage:"search"},
      {type:"sources",sources:[{n:1,item:pdf,page:3,line:null,quote:"원본은 42일 보관합니다."}]},
      {type:"delta",text:"42일간 보관해요 [1]."},
      {type:"done",text:"42일간 보관해요 [1]."},
    ]);
  });

  it("does not search personal data in general mode or call the model for missing saved evidence", async () => {
    const search = vi.fn(async () => []);
    const generate = vi.fn<Parameters<typeof chatTurn>[1]["generate"]>(async (_messages, delta) => delta("짧은 일반 답변."));
    const deps = {search, textOf:async () => null, generate};
    await chatTurn({...request,mode:"general"}, deps, () => {});
    expect(search).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledOnce();
    generate.mockClear();
    await chatTurn(request, deps, () => {});
    expect(generate).not.toHaveBeenCalled();
  });
});
