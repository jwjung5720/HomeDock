import { Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef } from "react";
import type { AskResult, Evidence } from "../../shared/types.ts";
import { askApi } from "../api.ts";
import { AnswerText } from "./AskHeader.tsx";

/** one asked question in Ctrl K: the request is made only when the user picks "AI에게 묻기" */
export type Asked = { query: string; busy: boolean; result: AskResult | null; error: string };

export async function runAsk(query: string, set: (a: Asked) => void) {
  set({ query, busy: true, result: null, error: "" });
  try {
    set({ query, busy: false, result: await askApi(query, true), error: "" });
  } catch (e) {
    const m = (e as Error).message;
    set({ query, busy: false, result: null, error: m && !(e instanceof TypeError) ? m : "Gemini 요청을 완료하지 못했어요. 다시 시도해 주세요." });
  }
}

/** The row that asks: never sent on typing, only on click or Enter. */
export function AskRow({ onAsk }: { onAsk: () => void }) {
  return (
    <button type="button" data-recent data-ask onClick={onAsk} title="질문과 찾은 자료의 발췌문만 Google Gemini에 보내요">
      <Sparkles size={16} className="text-primary" />
      <span><b>AI에게 묻기</b><small>찾은 자료의 발췌문으로 답을 만들어요 · Gemini</small></span>
    </button>
  );
}

/** 2–4 sentence answer at the top of Ctrl K, its [n] marks opening the cited original at the page or line. */
export function QuickAnswer({ asked, onRetry, onOpen }: { asked: Asked; onRetry: () => void; onOpen: (e: Evidence) => void }) {
  const r = asked.result;
  const byN = new Map((r?.evidence ?? []).map((e) => [e.n, e]));
  const sources = r?.answer
    ? r.answer.cites.map((n) => byN.get(n)).filter((e): e is Evidence => !!e)
    : (r?.evidence ?? []).filter((e) => e.quote.trim()).slice(0, 3);
  const failed = asked.error || (r?.ai === "error" ? r.aiError || "Gemini가 답하지 못했어요." : "");
  // the row that was picked is gone: keep the keyboard here, on the first citation once the answer is in
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (asked.busy) el.focus({ preventScroll: true });
    else if (el.contains(document.activeElement)) el.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [asked.busy]);
  return (
    <section ref={box} tabIndex={-1} className="desk-quick-ai" aria-label="AI 답변" aria-busy={asked.busy || undefined}>
      <div className="desk-quick-ai-head"><Sparkles size={14} />AI 답변<span>Gemini</span></div>
      {asked.busy ? (
        <p role="status"><Loader2 size={14} className="mr-1.5 inline animate-spin" />답을 만드는 중…</p>
      ) : failed ? (
        <p role="alert" className="desk-quick-ai-fail">{failed}<button type="button" onClick={onRetry}>다시 시도</button></p>
      ) : r?.answer ? (
        <p className="desk-quick-ai-text"><AnswerText text={r.answer.text} byN={byN} onOpen={onOpen} /></p>
      ) : (
        <p role="status">자료에서 답을 찾지 못했어요.</p>
      )}
      {sources.length > 0 && (
        <ol className="desk-quick-ai-src" aria-label={r?.answer ? "인용한 원문" : "검색한 원문 후보"}>
          {!r?.answer && <li className="desk-quick-ai-label">검색한 원문 후보</li>}
          {sources.map((e) => (
            <li key={e.n}>
              <button type="button" data-recent onClick={() => onOpen(e)}>
                {r?.answer && <i aria-hidden>{e.n}</i>}
                <span className="desk-quick-ai-source">
                  <b>{e.item.title}</b>
                  {e.quote && <span className="desk-quick-ai-quote">{e.quote}</span>}
                  <small>{e.page ? `${e.page}쪽 열기` : e.line ? `${e.line}줄 열기` : "원문 열기"}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {r?.rewrites && !asked.busy && <p className="desk-quick-ai-note">질문의 단어로는 찾지 못해 {r.rewrites.map((t) => `“${t}”`).join(" ")}(으)로 다시 찾았어요</p>}
    </section>
  );
}
