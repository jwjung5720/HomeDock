// 근거 찾기 (passages that may support a memo sentence) and 근거 검사 (do the cited passages support the memo).
// Panels only: NoteBody asks the server and puts citations into the memo.
import { Loader2, X } from "lucide-react";
import type { ReactNode } from "react";
import type { CheckResult, SupportCandidate, SupportResult } from "../../shared/support.ts";
import { verdictTone } from "../supportChecks.ts";

export interface FindState {
  sentence: string;
  /** where in the memo the sentence ends: a citation goes in after that line */
  to: number;
  at: { x: number; y: number };
  result: SupportResult | null;
  error: string;
  cited: number[];
  citing: number | null;
}

const oneLine = (s: string) => s.replace(/-{6,}Page \(\d+\) Break-{6,}/g, " ").replace(/\s+/g, " ").trim();
const where = (c: SupportCandidate) => (c.hit.page ? `${c.hit.page}쪽` : `${c.hit.line}줄`);

/** the passage with the searched words marked */
function marked(text: string, terms: string[]): ReactNode[] {
  const t = oneLine(text);
  const shown = t.length > 360 ? t.slice(0, 359) + "…" : t;
  const words = terms.filter((w) => w.length >= 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return [shown];
  return shown.split(new RegExp(`(${words.join("|")})`, "gi")).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}

export function FindPanel({ s, onClose, onCite }: { s: FindState; onClose: () => void; onCite: (c: SupportCandidate, i: number) => void }) {
  const r = s.result;
  const keep = (e: React.MouseEvent) => e.preventDefault(); // the caret stays in the memo
  const supported = r?.candidates.some((c) => c.verdict === "뒷받침" || c.verdict === "일부");
  return (
    <div role="dialog" aria-label="근거 찾기" className="rf-support" style={{ left: s.at.x, top: s.at.y }} onMouseDown={keep}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="rf-support-h">
        <div className="min-w-0">
          <b>근거 찾기</b>
          <p>{s.sentence}</p>
        </div>
        <button className="rf-support-x" aria-label="근거 찾기 닫기" onClick={onClose}><X size={15} /></button>
      </div>
      {!r && !s.error && <p role="status" className="rf-support-note flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />자료에서 이 문장의 근거를 찾고 있어요…</p>}
      {s.error && <p role="alert" className="rf-support-note text-bad">{s.error}</p>}
      {r && !r.candidates.length && <p role="status" className="rf-support-note">자료에서 이 문장과 맞는 구절을 찾지 못했어요.{r.queries.length ? ` (찾아본 말: ${r.queries.join(", ")})` : ""}</p>}
      {r && r.ai === "on" && r.candidates.length > 0 && !supported && <p className="rf-support-note">뒷받침하는 구절은 찾지 못했어요. 비슷한 주제의 구절만 보여요.</p>}
      {r?.candidates.map((c, i) => (
        <div key={`${c.itemId}:${c.hit.start}`} className="rf-support-c" data-weak={c.verdict === "관련 없음" || undefined}>
          <div className="rf-support-src">
            {c.verdict && <span className="rf-verdict" data-verdict={verdictTone(c.verdict)}>{c.verdict}</span>}
            <span title={c.title}>{c.title}</span>
            <span className="ml-auto flex-none tabular-nums">{where(c)}</span>
          </div>
          <blockquote className="rf-support-q">{marked(c.hit.quote, r.terms)}</blockquote>
          {c.reason && <p className="rf-support-why">{c.reason}</p>}
          <div className="rf-support-do">
            {s.cited.includes(i)
              ? <span className="text-xs text-ok">메모에 넣었어요</span>
              : <button disabled={s.citing !== null} onClick={() => onCite(c, i)}>{s.citing === i ? "넣는 중…" : "인용 넣기"}</button>}
          </div>
        </div>
      ))}
      {r && r.ai === "off" && r.candidates.length > 0 && <p className="rf-support-note">AI가 설정되지 않아 검색으로 찾은 구절만 보여요. 문장을 뒷받침하는지는 직접 확인해 주세요.</p>}
      {r && r.ai === "error" && <p className="rf-support-note">AI 판단을 받지 못해 검색으로 찾은 구절만 보여요.{r.aiError ? ` (${r.aiError})` : ""}</p>}
    </div>
  );
}

export interface CheckRow {
  line: number;
  source: string;
  claim: string;
}
export interface CheckState {
  rows: CheckRow[];
  /** rows past the limit, not checked */
  skipped: number;
  /** rows with no memo words beside them */
  empty: number;
  result: CheckResult | null;
  error: string;
}

export function CheckPanel({ s, onClose, onJump }: { s: CheckState; onClose: () => void; onJump: (line: number) => void }) {
  const r = s.result;
  const byN = new Map(r?.results.map((x) => [x.n, x]) ?? []);
  const count = (v: string) => r?.results.filter((x) => x.verdict === v).length ?? 0;
  return (
    <section className="rf-check" aria-label="근거 검사">
      <div className="flex items-center gap-2">
        <b className="text-[13px]">근거 검사</b>
        {r?.ai === "on" && r.results.length > 0 && (
          <span className="text-xs text-muted-foreground">
            뒷받침함 {count("뒷받침함")} · 일부만 {count("일부만")} · 맞지 않음 {count("맞지 않음")}
          </span>
        )}
        <button className="rf-support-x" aria-label="근거 검사 닫기" onClick={onClose}><X size={15} /></button>
      </div>
      {!s.rows.length && !s.error && <p className="mt-1 text-[13px] text-muted-foreground">이 메모에는 문장 옆에 붙인 인용이 없어요.</p>}
      {!r && !s.error && s.rows.length > 0 && <p role="status" className="mt-1 flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />인용 {s.rows.length}개를 원문과 맞춰 보고 있어요…</p>}
      {s.error && <p role="alert" className="mt-1 text-[13px] text-bad">{s.error}</p>}
      {r?.ai === "off" && <p className="mt-1 text-[13px] text-muted-foreground">AI가 설정되지 않아 근거 검사를 할 수 없어요. 인용한 문장이 원문에 그대로 있는지는 여백 표시로 볼 수 있어요.</p>}
      {r?.ai === "error" && <p role="alert" className="mt-1 text-[13px] text-bad">검사하지 못했어요. {r.aiError}</p>}
      {r?.ai === "on" && (
        <ul>
          {s.rows.map((row, i) => {
            const x = byN.get(i + 1);
            return (
              <li key={i}>
                <button onClick={() => onJump(row.line)} title="메모의 그 자리로">
                  {x ? <span className="rf-verdict" data-verdict={verdictTone(x.verdict)}>{x.verdict}</span> : <span className="text-xs text-muted-foreground">판단 없음</span>}
                  <span className="min-w-0 truncate">{row.claim}</span>
                  <small>{row.source}{x ? ` · ${x.reason}` : ""}</small>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {(s.skipped > 0 || s.empty > 0) && (
        <p className="mt-1 text-xs text-muted-foreground">
          {s.empty > 0 && `옆에 쓴 문장이 없는 인용 ${s.empty}개는 건너뛰었어요. `}
          {s.skipped > 0 && `인용이 많아 앞의 ${s.rows.length}개만 검사했어요.`}
        </p>
      )}
    </section>
  );
}
