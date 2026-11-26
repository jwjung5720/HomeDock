import { CalendarRange, FileSearch, HardDrive, Library, Loader2, Sparkles, Tag } from "lucide-react";
import { useState } from "react";
import type { AskResult } from "../../shared/types.ts";
import { askApi } from "../api.ts";
import { KIND } from "./ui.tsx";

const md = (iso: string) => `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일`;

/** Question page head (Perplexity / Glean structure): how it was read → answer with citations → numbered sources. */
export default function AskHeader({ r: search, question, onOpen }: { r: AskResult; question: string; onOpen: (id: string) => void }) {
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
  const chip = "inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs";
  const p = r.plan;
  return (
    <div className="mt-3 space-y-5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span className="mr-1">이렇게 찾았어요</span>
        {p.terms.map((t) => (
          <span key={t} className={chip}>
            {t}
          </span>
        ))}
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

      <div className="max-w-3xl">
        {r.answer ? (
          <p className="text-[16px] leading-8">
            {r.answer.text.split(/(\[\d+\])/).map((part, i) => {
              const m = part.match(/^\[(\d+)\]$/);
              const e = m && byN.get(+m[1]);
              return e ? (
                <button key={i} onClick={() => onOpen(e.item.id)} title={e.item.title} className="mx-0.5 inline-flex h-5 items-center rounded-full border border-border bg-background px-1.5 align-[2px] text-[11px] font-medium text-foreground/70 hover:border-hl hover:bg-hl hover:text-zinc-900">
                  {e.n}
                </button>
              ) : (
                <span key={i}>{part}</span>
              );
            })}
          </p>
        ) : search.ai === "ready" ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <button type="button" disabled={busy} onClick={() => void generate()} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm font-medium hover:bg-accent disabled:opacity-60">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {busy ? "Gemini 답변 생성 중…" : generated?.ai === "error" ? "Gemini 다시 시도" : "Gemini로 답 만들기"}
              </button>
              <span className="text-xs text-muted-foreground">검색어와 결과의 발췌문을 Google에 보내 답을 만들어요.</span>
            </div>
            {(error || generated?.ai === "error") && <p role="status" className="text-sm text-muted-foreground">{error || generated?.aiError || "Gemini가 답하지 못했어요. 검색 결과는 아래에 있어요."}</p>}
            {generated?.ai === "on" && !generated.answer && <p role="status" className="text-sm text-muted-foreground">자료에서 답을 찾지 못했어요.</p>}
          </div>
        ) : (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
            {r.ai === "off"
              ? `AI 연결 전이라 답 문장은 만들지 않았어요. ${r.evidence.length ? `아래 근거 ${r.evidence.length}개가 찾은 원본이에요.` : ""}`
              : r.ai === "error"
                ? "AI가 답하지 못했어요. 찾은 근거만 보여 드려요."
                : "자료에서 답을 찾지 못했어요."}
          </p>
        )}
      </div>

      {r.evidence.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Library className="h-3.5 w-3.5" />
            근거 {r.evidence.length}개
          </div>
          <div className="-mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: "none" }}>
            {r.evidence.map((e) => (
              <button key={e.n} onClick={() => onOpen(e.item.id)} className="flex w-60 shrink-0 items-start gap-2.5 rounded-lg border border-border bg-card p-2.5 text-left shadow-sm hover:bg-accent/50">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-muted text-[11px] font-semibold">{e.n}</span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium">{e.item.title}</span>
                  <span className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                    <FileSearch className="h-3 w-3 shrink-0" />
                    {e.item.where.label}
                    {e.page ? ` · ${e.page}쪽` : e.line ? ` · ${e.line}줄` : ""}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
