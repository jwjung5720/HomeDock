// "밑줄 친 부분의 변경점": saved passages, and what happened to them when the document changed.
import { Check, FilePenLine, History, Trash2 } from "lucide-react";
import { useState } from "react";
import { diffWords, sides, type DiffPart } from "../../shared/diff.ts";
import type { MarkChange, SavedMark } from "../../shared/types.ts";
import { locateApi } from "../api.ts";
import { fmtDate } from "./ui.tsx";

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

export const STATUS_LABEL: Record<SavedMark["status"], string> = {
  same: "그대로 있음",
  moved: "글은 그대로 · 문서의 다른 곳이 바뀌어 위치만 옮겨짐",
  changed: "내용이 바뀌었어요",
  ambiguous: "바뀐 문서에서 비슷한 곳이 여러 군데예요 · 하나를 골라 주세요",
  gone: "지금 문서에는 이 구절도, 앞뒤 문맥도 없어요",
};

function Parts({ parts, side }: { parts: DiffPart[]; side: "before" | "after" }) {
  return (
    <>
      {parts.map((p, i) =>
        p.op === "same" ? (
          <span key={i}>{p.t}</span>
        ) : side === "before" ? (
          <del key={i} className="rounded-sm bg-bad/10 text-bad decoration-bad/60">
            {p.t}
          </del>
        ) : (
          <ins key={i} className="rounded-sm bg-hl/40 font-medium no-underline">
            {p.t}
          </ins>
        ),
      )}
    </>
  );
}

/** The saved words and the current words, one above the other, with only the differences marked. */
export function BeforeAfter({ before, after, compact = false }: { before: string; after: string; compact?: boolean }) {
  const s = sides(diffWords(flat(before), flat(after)));
  return (
    <div className={`grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2 gap-y-1 ${compact ? "text-xs leading-5" : "text-[13px] leading-6"}`}>
      <span className="pt-px text-[11px] text-muted-foreground">저장</span>
      <p className={compact ? "line-clamp-2" : ""}>
        <Parts parts={s.before} side="before" />
      </p>
      <span className="pt-px text-[11px] text-muted-foreground">지금</span>
      <p className={compact ? "line-clamp-2" : ""}>
        <Parts parts={s.after} side="after" />
      </p>
    </div>
  );
}

/** Saved passages of one document, in the document viewer. */
export function MarkList({
  marks,
  onShow,
  onChanged,
}: {
  marks: SavedMark[];
  onShow: (r: { start: number; end: number; quote: string; line?: number; page?: number | null }) => void;
  onChanged: (m: SavedMark[]) => void;
}) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const changed = marks.filter((m) => m.status === "changed" || m.status === "ambiguous" || m.status === "gone").length;
  const act = (id: number, p: Promise<SavedMark | { ok: true }>) => {
    setBusy(id);
    setErr("");
    p.then(
      (r) => onChanged("id" in r ? marks.map((m) => (m.id === id ? r : m)) : marks.filter((m) => m.id !== id)),
      (e) => setErr(e.message),
    ).finally(() => setBusy(null));
  };
  const accept = (m: SavedMark, start: number, end: number) => act(m.id, locateApi.accept(m.id, { start, end, revision: m.revision }));
  const forget = (m: SavedMark) => act(m.id, locateApi.forget(m.id));
  // changed ones first, so a change is the first thing you see
  const order = { changed: 0, ambiguous: 1, gone: 2, moved: 3, same: 4 } as const;
  const list = [...marks].sort((a, b) => order[a.status] - order[b.status]);

  return (
    <section aria-label="저장한 구절">
      <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
        <History className="h-3 w-3" />
        저장한 구절
        {changed > 0 && <span className="ml-1 rounded bg-hl/50 px-1.5 py-px font-medium text-foreground">바뀜 {changed}</span>}
      </div>
      <div className="space-y-2">
        {list.map((m) => {
          const show = () => m.start != null && onShow({ start: m.start, end: m.end!, quote: m.now ?? m.quote, line: m.line ?? undefined, page: m.page });
          const attention = m.status === "changed" || m.status === "ambiguous" || m.status === "gone";
          return (
            <div key={m.id} className={`rounded-lg ${attention ? "border border-hl/70 bg-hl/5 p-3" : ""}`}>
              {m.status === "changed" ? (
                <>
                  <div className="mb-1.5 flex items-center gap-1 text-xs font-medium">
                    <FilePenLine className="h-3.5 w-3.5" />
                    {STATUS_LABEL.changed}
                    {m.line ? <span className="font-normal text-muted-foreground">· {m.line}줄{m.page ? ` · ${m.page}쪽` : ""}</span> : null}
                  </div>
                  <BeforeAfter before={m.quote} after={m.now || ""} />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button onClick={show} className="h-7 rounded-md border border-border bg-background px-2 text-xs hover:bg-accent">
                      문서에서 보기
                    </button>
                    <button disabled={busy === m.id} onClick={() => accept(m, m.start!, m.end!)} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2 text-xs font-medium text-primary-foreground disabled:opacity-50">
                      <Check className="h-3.5 w-3.5" />
                      확인 · 바뀐 문장으로 저장
                    </button>
                  </div>
                </>
              ) : m.status === "ambiguous" ? (
                <>
                  <div className="mb-1 text-xs font-medium">{STATUS_LABEL.ambiguous}</div>
                  <p className="mb-1.5 text-xs text-muted-foreground">
                    저장: <span className="text-foreground">{flat(m.quote)}</span>
                  </p>
                  <div className="divide-y divide-border rounded-md border border-border bg-background">
                    {m.candidates.map((h) => (
                      <div key={h.start} className="flex items-start gap-2 px-2 py-1.5">
                        <button onClick={() => onShow({ start: h.start, end: h.end, quote: h.quote, line: h.line, page: h.page })} className="min-w-0 flex-1 text-left text-xs leading-5 hover:underline">
                          <span className="mr-1 tabular-nums text-muted-foreground">{h.line}줄</span>
                          <span className="text-muted-foreground">…{flat(h.prefix).slice(-14)}</span>
                          <mark>{flat(h.quote)}</mark>
                        </button>
                        <button disabled={busy === m.id} onClick={() => accept(m, h.start, h.end)} className="h-6 shrink-0 rounded border border-border px-1.5 text-[11px] hover:bg-accent disabled:opacity-50">
                          이곳으로
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              ) : m.status === "gone" ? (
                <>
                  <div className="mb-1 text-xs font-medium">{STATUS_LABEL.gone}</div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    저장 당시: …{flat(m.prefix).slice(-20)} <span className="rounded-sm bg-muted px-0.5 text-foreground">{flat(m.quote)}</span> {flat(m.suffix).slice(0, 20)}…
                  </p>
                  <button disabled={busy === m.id} onClick={() => forget(m)} className="mt-2 inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs hover:bg-accent disabled:opacity-50">
                    <Trash2 className="h-3.5 w-3.5" />
                    저장 지우기
                  </button>
                </>
              ) : (
                <button onClick={show} className="block w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent">
                  <span className="line-clamp-2">{flat(m.now ?? m.quote)}</span>
                  <span className="text-[11px] text-muted-foreground">{STATUS_LABEL[m.status]}</span>
                </button>
              )}
              {m.prevQuote && m.status !== "changed" && (
                <details className="mt-1 px-2 text-[11px] text-muted-foreground">
                  <summary className="cursor-pointer select-none">이전 문장 ({m.prevAt ? fmtDate(m.prevAt) : ""} 확인)</summary>
                  <div className="mt-1">
                    <BeforeAfter before={m.prevQuote} after={m.quote} compact />
                  </div>
                </details>
              )}
            </div>
          );
        })}
      </div>
      {err && <p className="mt-2 text-xs text-bad">{err}</p>}
    </section>
  );
}

/** Home: saved passages whose documents changed. */
export function ChangedMarks({ changes, onOpen }: { changes: MarkChange[]; onOpen: (id: string) => void }) {
  return (
    <section className="rounded-xl border border-hl/70 bg-card p-4" aria-label="바뀐 구절">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <FilePenLine className="h-4 w-4" />
        저장한 구절이 바뀌었어요 <span className="font-normal text-muted-foreground">{changes.length}</span>
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">문서가 고쳐진 뒤 저장한 구절이 달라졌어요. 눌러서 확인하세요.</p>
      <div className="mt-2 divide-y divide-border">
        {changes.slice(0, 5).map((c) => (
          <button key={c.mark.id} onClick={() => onOpen(c.itemId)} className="block w-full py-2.5 text-left hover:bg-accent/40">
            <div className="mb-1 truncate text-xs font-medium">{c.itemTitle}</div>
            {c.mark.status === "changed" ? (
              <BeforeAfter before={c.mark.quote} after={c.mark.now || ""} compact />
            ) : (
              <p className="text-xs leading-5 text-muted-foreground">
                <span className="line-clamp-1 text-foreground">{flat(c.mark.quote)}</span>
                {c.mark.status === "gone" ? "지금 문서에는 없어요" : `비슷한 곳 ${c.mark.candidates.length}군데 · 골라 주세요`}
              </p>
            )}
          </button>
        ))}
      </div>
      {changes.length > 5 && <p className="mt-1 text-xs text-muted-foreground">외 {changes.length - 5}개</p>}
    </section>
  );
}
