import { responseLines } from "../shared/chat.ts";

// Server-side AI configuration. Gemini is opt-in and uses Google's fixed endpoint.
// Existing OpenAI-compatible deployments keep using AI_BASE_URL, AI_API_KEY and AI_MODEL.
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const GEMINI_MODEL = "gemini-3.1-flash-lite";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
export interface Ai {
  name: string;
  onDemand?: boolean;
  chat(messages: ChatMessage[]): Promise<string>;
  stream?: (messages: ChatMessage[], delta: (text: string) => void, signal: AbortSignal) => Promise<void>;
}

export function aiFromEnv(env: NodeJS.ProcessEnv = process.env): Ai | null {
  if (env.AI_PROVIDER?.trim().toLowerCase() === "gemini") {
    const key = env.GEMINI_API_KEY?.trim();
    return key ? openAiCompatible(GEMINI_BASE, key, env.GEMINI_MODEL?.trim() || GEMINI_MODEL, true) : null;
  }
  const base = (env.AI_BASE_URL || "").replace(/\/+$/, "");
  const model = env.AI_MODEL || "";
  if (!base || !model) return null;
  return openAiCompatible(base, env.AI_API_KEY || "", model);
}

export function openAiCompatible(base: string, key: string, model: string, gemini = false): Ai {
  return {
    name: model,
    onDemand: gemini,
    ...(gemini ? { stream: async (messages: ChatMessage[], delta: (text: string) => void, signal: AbortSignal) => {
      // retry a busy model only while nothing has been shown yet; after that a retry would repeat words
      let said = false;
      const say = (t: string) => { said = true; delta(t); };
      for (let attempt = 0; attempt < 3; attempt++) {
        try { return await streamGemini(key, model, messages, say, signal); } catch (e) {
          if (signal.aborted || said) throw e;
          if (!(e instanceof BusyError)) break; // stalled or broken before the first word: go straight to the plain call
          if (attempt < 2) await sleep(700 * 2 ** attempt);
        }
      }
      // streaming kept failing: the plain call (the one Ctrl K uses) answers in one piece
      delta(await chatOnce(messages));
    } } : {}),
    async chat(messages) {
      // Gemini answers 503 (busy) or 500 now and then; a short wait and one more try usually gets through
      for (let attempt = 0; ; attempt++) {
        try { return await chatOnce(messages); } catch (e) {
          if (!(e instanceof BusyError) || attempt >= 2) throw e;
          await sleep(700 * 2 ** attempt);
        }
      }
    },
  };
  async function chatOnce(messages: ChatMessage[]) {
      const res = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, messages, ...(gemini ? { reasoning_effort: "low" } : { temperature: 0.2 }) }),
        signal: AbortSignal.timeout(gemini ? 20_000 : 60_000),
      }).catch((e: Error) => {
        // a timeout or a dropped connection: say so in the app's words, not the runtime's
        const who = gemini ? "Gemini" : "AI";
        throw new Error(e?.name === "TimeoutError" ? `${who} 응답이 너무 늦어요. 잠시 뒤 다시 시도해 주세요.` : `${who}에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.`);
      });
      if (!res.ok) {
        await res.body?.cancel();
        if (gemini && res.status === 429) throw new Error("Gemini 사용량 한도에 도달했어요. 잠시 뒤 다시 시도해 주세요.");
        if (gemini && (res.status === 401 || res.status === 403)) throw new Error("Gemini 키와 프로젝트 권한을 확인해 주세요.");
        if (res.status === 503 || res.status === 500) throw new BusyError(gemini);
        throw new Error(`${gemini ? "Gemini" : "AI"} 연결 오류 (${res.status})`);
      }
      const data: any = await res.json();
      return String(data.choices?.[0]?.message?.content ?? "");
  }
}

/** the model is busy right now (503/500): worth retrying, and said in plain words when retries run out */
export class BusyError extends Error {
  constructor(gemini = true) { super(`${gemini ? "Gemini" : "AI"}가 지금 붐벼요. 잠시 뒤 다시 시도해 주세요.`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The chat panel streams via the native API, using the same server-side key and model as search. */
async function streamGemini(key: string, model: string, messages: ChatMessage[], delta: (text: string) => void, signal: AbortSignal) {
  // the first words must come within 15 s (a stalled stream is abandoned for the plain call); the whole answer within 45 s
  const firstWord = new AbortController();
  const stall = setTimeout(() => firstWord.abort(), 15_000);
  const requestSignal = AbortSignal.any([signal, firstWord.signal, AbortSignal.timeout(45_000)]);
  const inner = delta;
  delta = (t: string) => { clearTimeout(stall); inner(t); };
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":streamGenerateContent?alt=sse", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: messages.filter((m) => m.role === "system").map((m) => ({ text: m.content })) },
        contents: messages.filter((m) => m.role !== "system").map((m) => ({
          role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }],
        })),
        generationConfig: {
          maxOutputTokens: 500,
          ...(model.startsWith("gemini-3.1-flash-lite") ? { thinkingConfig: { thinkingLevel: "MINIMAL" } } : {}),
        },
      }),
      signal: requestSignal,
    });
    if (!r.ok || !r.body) {
      await r.body?.cancel();
      if (r.status === 429) throw new Error("Gemini 사용량 한도에 도달했어요. 잠시 뒤 다시 시도해 주세요.");
      if (r.status === 401 || r.status === 403) throw new Error("Gemini 키와 프로젝트 권한을 확인해 주세요.");
      if (r.status === 503 || r.status === 500) throw new BusyError();
      throw new Error(`Gemini 연결 오류 (${r.status})`);
    }
    let finished = false;
    for await (const line of responseLines(r.body)) {
      if (!line.startsWith("data:")) continue;
      const event = JSON.parse(line.slice(5)) as { candidates?: { finishReason?: string; content?: { parts?: { thought?: boolean; text?: string }[] } }[]; error?: unknown };
      if (event.error) throw new Error("Gemini가 답변을 끝내지 못했어요. 다시 시도해 주세요.");
      const choice = event.candidates?.[0];
      for (const part of choice?.content?.parts ?? []) if (!part.thought && part.text) delta(part.text);
      if (choice?.finishReason === "MAX_TOKENS") throw new Error("답변이 길어 여기서 멈췄어요. 질문 범위를 좁혀 보세요.");
      if (choice?.finishReason === "SAFETY") throw new Error("Gemini가 이 질문에 답변을 제공하지 않았어요.");
      if (choice?.finishReason) finished = true;
    }
    if (!finished) throw new Error("Gemini 응답 연결이 중간에 끊겼어요. 다시 시도해 주세요.");
  } catch (e) {
    if (signal.aborted) throw e;
    if (requestSignal.aborted) throw new Error("Gemini 응답이 너무 늦어요. 다시 시도해 주세요.");
    if (e instanceof TypeError || e instanceof SyntaxError) throw new Error("Gemini 응답을 읽지 못했어요. 다시 시도해 주세요.");
    throw e;
  } finally {
    clearTimeout(stall);
  }
}
