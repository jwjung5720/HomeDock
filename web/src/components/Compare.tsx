// "비슷한 글 근거 보기": the paragraphs that made two documents "비슷한 글" on the map, side by side.
import { ArrowLeft, ArrowLeftRight, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { SimilarEvidence } from "../../shared/types.ts";
import { similarApi } from "../api.ts";
import type { Place } from "./Sentence.tsx";
import { KIND } from "./ui.tsx";

const num = (n: number) => n.toLocaleString("ko-KR");
const pct = (x: number) => `${Math.round(x * 100)}%`;
const lines = (h: { line: number; lineEnd: number; page: number | null }) =>
  (h.line === h.lineEnd ? `${h.line}줄` : `${h.line}–${h.lineEnd}줄`) + (h.page ? ` · ${h.page}쪽` : "");

const WORD = /[\p{L}\p{N}]+/gu;
const norm = (w: string) => w.normalize("NFC").toLowerCase();
const wordsOf = (t: string) => new Set((t.match(WORD) || []).map(norm).filter((w) => w.length >= 2 || /\p{N}/u.test(w)));

/** words that also appear in the other paragraph (anywhere) are marked */
function Common({ text, other }: { text: string; other: Set<string> }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    if (!other.has(norm(m[0]))) continue;
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push(
      <mark key={m.index} className="rounded-sm bg-hl/45 text-inherit">
        {m[0]}
      </mark>,
    );
    last = m.index! + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

export default function Compare({ a, b, onClose, onPlace }: { a: string; b: string; onClose: () => void; onPlace: (p: Place) => void }) {
  const [e, setE] = useState<SimilarEvidence | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    setE(null);
    setErr("");
    similarApi.evidence(a, b).then((x) => live && setE(x), (x) => live && setErr(x.message));
    return () => {
      live = false;
    };
  }, [a, b]);
  useEffect(() => {
    const k = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopImmediatePropagation(); // close only this layer, not the document under it
      onClose();
    };
    addEventListener("keydown", k, true);
    return () => removeEventListener("keydown", k, true);
  }, [onClose]);

  const range = (s: SimilarEvidence["a"]) => (s.total > s.used ? `앞 ${num(s.used)}자 (전체 ${num(s.total)}자)` : `전체 ${num(s.total)}자`);
  const cut = e && (e.a.total > e.a.used || e.b.total > e.b.used);
  const top = e?.pairs[0];
  const headerOnly = !!top && top.aIndex === 0 && top.bIndex === 0 && top.share >= 0.6;

  return (
    <div role="dialog" aria-modal="true" aria-label="비슷한 글 근거" className="fixed inset-0 z-50 flex flex-col bg-background">
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-2 sm:px-3">
        <button onClick={onClose} className="rounded-md p-2 hover:bg-accent" aria-label="닫기">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium">비슷한 글 근거</span>
      </div>
      {err && <p className="p-8 text-center text-sm text-bad">{err}</p>}
      {!e && !err && (
        <div className="grid flex-1 place-items-center text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      )}
      {e && (
        <div className="scroll-thin min-h-0 flex-1 overflow-auto bg-page">
          <div className="mx-auto max-w-5xl p-4 sm:p-6">
            {/* the two documents */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 sm:gap-4">
              {[e.a, e.b].map((s, i) => {
                const { Icon } = KIND[s.item.kind];
                return (
                  <div key={s.item.id} className={`min-w-0 rounded-lg border border-border bg-card p-3 ${i === 1 ? "col-start-3" : ""}`}>
                    <div className="flex items-center gap-1.5">
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="truncate text-sm font-medium">{s.item.title}</span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">{s.item.where.label}</div>
                    <div className="mt-1 text-xs text-muted-foreground">비교한 범위: {range(s)}</div>
                  </div>
                );
              })}
              <ArrowLeftRight className="col-start-2 row-start-1 mt-4 h-4 w-4 text-muted-foreground" />
            </div>

            {/* the verdict, in plain words */}
            <div className="mt-4 rounded-lg border border-border bg-card p-4 text-sm leading-relaxed">
              <p>
                {e.link ? (
                  <>
                    <b className="font-semibold">{Math.round(e.link.score * 100)}%</b> 비슷
                    {e.link.type === "same" ? " · 같은 파일이에요" : ""}
                  </>
                ) : (
                  "지도에서는 두 문서가 연결되어 있지 않아요"
                )}
                <span className="text-muted-foreground"> · 두 글이 함께 쓰는 표현 {num(e.shared)}개(글자 두 개 단위)</span>
              </p>
              {headerOnly ? (
                <p className="mt-1 font-medium">공통 표현의 {pct(top!.share)}가 두 문서의 첫 문단에 있어요. 머리말이 비슷해서 이어진 것일 수 있어요.</p>
              ) : top ? (
                <p className="mt-1">가장 비슷한 문단 {e.pairs.length}쌍을 찾았어요. 각 쌍에 공통 표현이 얼마나 들어 있는지 함께 보여 드려요.</p>
              ) : (
                <p className="mt-1">문단 단위로 뚜렷하게 겹치는 곳은 없어요. 글 곳곳의 표현이 조금씩 비슷해서 이어졌어요.</p>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                지도는 각 문서의 앞 {num(e.rangeChars)}자로 비슷한 정도를 계산해요.{cut ? " 이 범위 밖의 내용은 점수에도, 아래 근거에도 들어가지 않았어요." : ""}
              </p>
            </div>

            {/* paragraph pairs */}
            <div className="mt-4 space-y-3">
              {e.pairs.map((p, i) => {
                const wa = wordsOf(p.a.quote);
                const wb = wordsOf(p.b.quote);
                const first = p.aIndex === 0 && p.bIndex === 0;
                return (
                  <section key={i} className="overflow-hidden rounded-lg border border-border bg-card" aria-label={`근거 ${i + 1}`}>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-4 py-2 text-xs">
                      <b className="font-semibold">근거 {i + 1}</b>
                      <span className="text-muted-foreground">이 문단 {Math.round(p.score * 100)}% 비슷</span>
                      <span className="text-muted-foreground">· 공통 표현의 {pct(p.share)}</span>
                      {first && <span className="rounded bg-muted px-1.5 py-px font-medium">두 문서의 첫 문단</span>}
                    </div>
                    <div className="grid divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                      {([
                        [e.a, p.a, wb],
                        [e.b, p.b, wa],
                      ] as const).map(([doc, hit, other]) => (
                        <div key={doc.item.id} className="min-w-0 p-4">
                          <div className="mb-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="min-w-0 flex-1 truncate">
                              {doc.item.title} · {lines(hit)}
                            </span>
                            <button
                              onClick={() => onPlace({ itemId: doc.item.id, revision: doc.revision, hit })}
                              className="shrink-0 rounded border border-border px-1.5 py-0.5 text-foreground hover:bg-accent"
                            >
                              원문에서 보기
                            </button>
                          </div>
                          <p className="max-h-60 overflow-auto whitespace-pre-wrap text-sm leading-6">
                            <Common text={hit.quote.replace(/\r/g, "")} other={other} />
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">노란 표시는 짝이 된 두 문단에 모두 나오는 낱말이에요.</p>
          </div>
        </div>
      )}
    </div>
  );
}
