import { Loader2, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { AiSummary } from "../../shared/types.ts";
import { summaryApi } from "../api.ts";

/** "AI 요약": three bullets and key terms of this original, made once and kept. Hidden when the server has no AI. */
export default function AiSummaryBox({ id, hasText }: { id: string; hasText: boolean }) {
  const [ai, setAi] = useState(false);
  const [summary, setSummary] = useState<AiSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    setAi(false);
    setSummary(null);
    setMsg("");
    const abort = new AbortController();
    summaryApi.get(id, abort.signal).then((r) => { setAi(r.ai); setSummary(r.summary); }, () => {});
    return () => abort.abort();
  }, [id]);
  if (!ai || (!summary && !hasText)) return null;
  const make = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await summaryApi.make(id);
      setSummary(r.summary);
      if (!r.summary) setMsg(r.reason === "no-text" ? "읽어낸 글자가 없어 요약할 수 없어요." : "요약을 만들지 못했어요. 다시 시도해 주세요.");
    } catch (e) {
      const m = (e as Error).message;
      setMsg(m && !(e instanceof TypeError) ? m : "Gemini 요청을 완료하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-ai-summary>
      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" />
        AI 요약
        {summary && <span className="font-normal">· Gemini{summary.truncated ? ` · 앞 ${summary.chars.toLocaleString()}자` : ""}</span>}
      </div>
      {summary ? (
        <>
          <ul className="list-disc space-y-1 pl-4 text-sm leading-relaxed">
            {summary.bullets.map((b, i) => <li key={i}>{b}</li>)}
          </ul>
          {summary.terms.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1" aria-label="핵심 용어">
              {summary.terms.map((t) => <span key={t} className="rounded-sm bg-muted px-1.5 text-xs leading-5">{t}</span>)}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button type="button" disabled={busy} onClick={() => void make()} title="이 자료의 글(앞부분 최대 12,000자)만 Google Gemini에 보내요"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-accent disabled:opacity-60">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {busy ? "요약하는 중…" : msg ? "다시 시도" : "AI 요약"}
          </button>
          <span className="text-xs text-muted-foreground">한 번 만들면 저장해 둬요</span>
        </div>
      )}
      {msg && <p role="status" className="mt-1.5 text-xs text-bad">{msg}</p>}
    </div>
  );
}
