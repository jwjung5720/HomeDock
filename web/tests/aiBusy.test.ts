import { afterEach, describe, expect, it, vi } from "vitest";
import { openAiCompatible } from "../server/ai.ts";

const ok = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
const busy = () => new Response("{}", { status: 503 });
afterEach(() => vi.unstubAllGlobals());

describe("a busy Gemini", () => {
  it("is retried before giving up", async () => {
    const replies = [busy(), ok("답")];
    vi.stubGlobal("fetch", vi.fn(async () => replies.shift()!));
    const ai = openAiCompatible("https://x", "k", "gemini-3.1-flash-lite", true);
    await expect(ai.chat([{ role: "user", content: "q" }])).resolves.toBe("답");
  });
  it("is reported in plain words when it stays busy", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => busy()));
    const ai = openAiCompatible("https://x", "k", "gemini-3.1-flash-lite", true);
    await expect(ai.chat([{ role: "user", content: "q" }])).rejects.toThrow("Gemini가 지금 붐벼요");
  }, 10_000);
  it("chat streaming falls back to the plain answer when streaming keeps failing", async () => {
    const fetchMock = vi.fn(async (url: string) => (String(url).includes("streamGenerateContent") ? busy() : ok("한 번에 온 답")));
    vi.stubGlobal("fetch", fetchMock);
    const ai = openAiCompatible("https://x", "k", "gemini-3.1-flash-lite", true);
    const got: string[] = [];
    await ai.stream!([{ role: "user", content: "q" }], (t) => got.push(t), new AbortController().signal);
    expect(got.join("")).toBe("한 번에 온 답");
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("streamGenerateContent"))).toHaveLength(3);
  }, 10_000);
});

describe("a stalled stream", () => {
  it("falls back to the plain answer when the first words do not come", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const fetchMock = vi.fn((url: string, init?: RequestInit) => String(url).includes("streamGenerateContent")
        ? new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
        : Promise.resolve(ok("늦게라도 온 답")));
      vi.stubGlobal("fetch", fetchMock);
      const ai = openAiCompatible("https://x", "k", "gemini-3.1-flash-lite", true);
      const got: string[] = [];
      const done = ai.stream!([{ role: "user", content: "q" }], (t) => got.push(t), new AbortController().signal);
      await vi.advanceTimersByTimeAsync(15_001);
      await done;
      expect(got.join("")).toBe("늦게라도 온 답");
    } finally { vi.useRealTimers(); }
  });
});
