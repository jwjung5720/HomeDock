import type { Evidence } from "./types.ts";

export type ChatMode = "general" | "library";
export type ChatContext = { question: string; answer: string };
export type ChatRequest = { mode: ChatMode; question: string; context: ChatContext[] };
export const CHAT_QUESTION_MAX = 1200;

export type ChatEvent =
  | { type: "status"; stage: "search" }
  | { type: "sources"; sources: Evidence[] }
  | { type: "delta"; text: string }
  | { type: "done"; text: string }
  | { type: "error"; message: string };

/** Decode complete UTF-8 lines across arbitrary network chunks. */
export async function* responseLines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop() ?? "";
      yield* lines;
    }
    pending += decoder.decode();
    if (pending) yield pending;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
