// The one place ReFind talks to a language model. Which model is still undecided (2026-11-19):
// set AI_BASE_URL (+ AI_API_KEY, AI_MODEL) to any OpenAI-compatible chat endpoint
// (OpenAI, a local Ollama at http://127.0.0.1:11434/v1, …). Without it, ReFind works without AI.

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
export interface Ai {
  name: string;
  chat(messages: ChatMessage[]): Promise<string>;
}

export function aiFromEnv(env: NodeJS.ProcessEnv = process.env): Ai | null {
  const base = (env.AI_BASE_URL || "").replace(/\/+$/, "");
  const model = env.AI_MODEL || "";
  if (!base || !model) return null;
  return openAiCompatible(base, env.AI_API_KEY || "", model);
}

export function openAiCompatible(base: string, key: string, model: string): Ai {
  return {
    name: model,
    async chat(messages) {
      const res = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, messages, temperature: 0.2 }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`AI ${res.status} ${(await res.text()).slice(0, 200)}`);
      const data: any = await res.json();
      return String(data.choices?.[0]?.message?.content ?? "");
    },
  };
}
