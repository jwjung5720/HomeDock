import { CHAT_QUESTION_MAX, type ChatContext, type ChatEvent, type ChatRequest } from "../shared/chat.ts";
import type { Item } from "../shared/types.ts";
import { checkAnswer, plan, prompt, retrieve, widen } from "./ask.ts";
import type { ChatMessage } from "./ai.ts";

const clean = (x: unknown, max: number) => typeof x === "string" ? x.trim().slice(0, max) : "";

export function readChatRequest(value: unknown): ChatRequest | null {
  const obj = value as Partial<ChatRequest> | null;
  if (obj?.mode !== "general" && obj?.mode !== "library") return null;
  const question = clean(obj.question, CHAT_QUESTION_MAX);
  if (!question) return null;
  const context = (Array.isArray(obj.context) ? obj.context.slice(-2) : []).flatMap((p) => {
    const q = clean(p?.question, 360), answer = clean(p?.answer, 540);
    return q && answer ? [{ question: q, answer }] : [];
  });
  return { mode: obj.mode, question, context };
}

function messagesOf(context: ChatContext[]): ChatMessage[] {
  return context.flatMap((p) => [
    { role: "user", content: p.question },
    { role: "assistant", content: p.answer },
  ]);
}

type ChatDeps = {
  search: (q: string) => Promise<Item[]>;
  textOf: (id: string) => Promise<string | null>;
  generate: (messages: ChatMessage[], delta: (text: string) => void) => Promise<void>;
  signal?: AbortSignal;
};

export async function chatTurn(req: ChatRequest, deps: ChatDeps, emit: (event: ChatEvent) => void) {
  const { question, context } = req;
  const history = messagesOf(context);
  let messages: ChatMessage[];
  let sources: Awaited<ReturnType<typeof retrieve>> = [];
  if (req.mode === "library") {
    emit({ type: "status", stage: "search" });
    const cache = new Map<string, Promise<string | null>>();
    const textOf = (id: string) => {
      const p = cache.get(id) ?? deps.textOf(id).catch(() => null);
      cache.set(id, p);
      return p;
    };
    const search = (q: string) => {
      deps.signal?.throwIfAborted();
      return deps.search(q);
    };
    const query = plan(question);
    if (/^(그|이|해당|아까|방금)\s*(PDF|파일|문서|자료|보고서|거)/i.test(question)) {
      const previous = context.at(-1);
      if (previous) {
        const earlier = plan(previous.question);
        query.terms = earlier.terms;
        query.kind ??= earlier.kind;
        query.nas ||= earlier.nas;
        query.from ??= earlier.from;
        query.to ??= earlier.to;
        query.when ??= earlier.when;
      }
    }
    query.terms = [...new Set(query.terms)].slice(0, 6);
    // Keep only the closest three excerpts, including their original locations.
    const found = await retrieve(query, search, textOf, 5);
    sources = found.filter((e) => e.quote.trim()).slice(0, 3);
    if (!sources.length) {
      emit({ type: "done", text: "답변에 사용할 자료를 찾지 못했어요. 제목이나 다른 단서로 다시 물어보세요." });
      return;
    }
    emit({ type: "sources", sources });
    const expanded = await Promise.all(sources.map(async (e) => ({ ...e, quote: (await widen(e, textOf, 120, 330)).slice(0, 600) })));
    const [system, user] = prompt(question, expanded);
    messages = [system, ...history, user];
  } else {
    messages = [
      { role: "system", content: "ReFind의 대화 도우미다. 사용자 언어로 핵심부터 간결하게 답한다. 저장된 자료를 검색하거나 확인했다고 주장하지 않는다. 모르는 내용은 모른다고 말한다." },
      ...history,
      { role: "user", content: question },
    ];
  }
  deps.signal?.throwIfAborted();
  let answer = "";
  await deps.generate(messages, (text) => {
    answer += text;
    emit({ type: "delta", text });
  });
  const text = req.mode === "library"
    ? checkAnswer(answer, sources)?.text ?? "찾은 발췌에서 답을 확인하지 못했어요. 아래 원문을 확인해 보세요."
    : answer.trim();
  if (!text) throw new Error("빈 답변이 도착했어요. 다시 시도해 주세요.");
  emit({ type: "done", text });
}
