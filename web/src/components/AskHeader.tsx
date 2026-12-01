import { CalendarRange, HardDrive, Loader2, Sparkles, Tag } from "lucide-react";
import { useState } from "react";
import type { AskResult, Evidence } from "../../shared/types.ts";
import { askApi } from "../api.ts";
import { KIND } from "./ui.tsx";

const md = (iso: string) => `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일`;

/** An answer sentence whose [n] marks are buttons opening the cited original at its page or line. */
export function AnswerText({ text, byN, onOpen }: { text: string; byN: Map<number, Evidence>; onOpen: (e: Evidence) => void }) {
  return (
    <>
      {text.split(/(\[\d+\])/).map((part, i) => {
        const m = part.match(/^\[(\d+)\]$/);
        const e = m && byN.get(+m[1]);
        return e ? (
          <button key={i} type="button" data-cite={e.n} onClick={() => onOpen(e)} title={e.item.title} aria-label={`근거 ${e.n}: ${e.item.title}${e.page ? ` ${e.page}쪽` : e.line ? ` ${e.line}줄` : ""}`} className="mx-0.5 inline-flex h-5 items-center rounded-full border border-border bg-background px-1.5 align-[2px] text-xs font-medium text-foreground/70 hover:border-primary hover:text-primary">
            {e.n}
          </button>
        ) : (
          <span key={i}>{part}</span>
        );
      })}
    </>
  );
}

/** Question page head (Perplexity / Glean structure): how it was read → answer with citations → numbered sources. */
export default function AskHeader({ r: search, question, onOpen }: { r: AskResult; question: string; onOpen: (e: Evidence) => void }) {
  const [generated, setGenerated] = useState<AskResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const r = generated ?? search;
  const generate = async () => {
    setBusy(true);
    setError("");
    try {
      setGenerated(await askApi(question, true));
    } catch {
      setError("Gemini 요청을 완료하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };
  const byN = new Map(r.evidence.map((e) => [e.n, e]));
  const chip = "inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-foreground/80";
  const p = r.plan;
  // the words used differ from what was typed (a sentence, filters taken out): say which ones
  const narrowed = p.terms.length > 0 && p.terms.join(" ") !== question.trim().replace(/\s+/g, " ");
  return (
    <div className="mt-3 space-y-3">
      {(narrowed || p.when || p.kind || p.nas || !p.terms.length) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {narrowed && <span>{p.terms.map((t) => `“${t}”`).join(" ")}(으)로 찾았어요</span>}
          {p.when && (
            <span className={chip} title={`${p.from ? md(p.from) : ""} ~ ${p.to ? md(p.to) : ""}`}>
              <CalendarRange className="h-3 w-3" />
              {p.when}
            </span>
          )}
          {p.kind && (
            <span className={chip}>
              <Tag className="h-3 w-3" />
              {KIND[p.kind].label}만
            </span>
          )}
          {p.nas && (
            <span className={chip}>
              <HardDrive className="h-3 w-3" />
              NAS만
            </span>
          )}
          {!p.terms.length && !p.when && !p.kind && <span>찾을 단어를 못 골랐어요. 기억나는 단어를 넣어 보세요.</span>}
        </div>
      )}

      <div className="max-w-3xl">
        {r.rewrites && <p className="mb-2 text-xs text-muted-foreground">질문의 단어로는 찾지 못해 {r.rewrites.map((t) => `“${t}”`).join(" ")}(으)로 다시 찾았어요</p>}
        {r.answer ? (
          <p className="rounded-lg bg-page p-4 text-base leading-7">
            <AnswerText text={r.answer.text} byN={byN} onOpen={onOpen} />
          </p>
        ) : search.ai === "ready" ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <button type="button" disabled={busy} onClick={() => void generate()} title="검색어와 결과의 발췌문을 Google Gemini에 보내 답을 만들어요"
                className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-60">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {busy ? "답을 만드는 중…" : generated?.ai === "error" ? "다시 시도" : "이 결과로 답 만들기"}
              </button>
              <span className="text-xs text-muted-foreground">Gemini · 발췌문만 보내요</span>
            </div>
            {(error || generated?.ai === "error") && <p role="status" className="text-sm text-muted-foreground">{error || generated?.aiError || "Gemini가 답하지 못했어요. 검색 결과는 아래에 있어요."}</p>}
            {generated?.ai === "on" && !generated.answer && <p role="status" className="text-sm text-muted-foreground">자료에서 답을 찾지 못했어요.</p>}
          </div>
        ) : (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
            {r.ai === "off"
              ? `AI 연결 전이라 답 문장은 만들지 않았어요. ${r.evidence.length ? (r.items && r.items.length > r.evidence.length ? `찾은 원본은 아래 ${r.items.length}${r.more ? "개 이상" : "개"}이고, 번호 붙은 ${r.evidence.length}개가 가장 가까운 근거예요.` : `아래 근거 ${r.evidence.length}개가 찾은 원본이에요.`) : ""}`
              : r.ai === "error"
                ? "AI가 답하지 못했어요. 찾은 근거만 보여 드려요."
                : "자료에서 답을 찾지 못했어요."}
          </p>
        )}
      </div>

    </div>
  );
}
