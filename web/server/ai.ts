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
    async chat(messages) {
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
        throw new Error(`${gemini ? "Gemini" : "AI"} 연결 오류 (${res.status})`);
      }
      const data: any = await res.json();
      return String(data.choices?.[0]?.message?.content ?? "");
    },
  };
}
