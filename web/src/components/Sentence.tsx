import { FileText, FolderOpen, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Hit } from "../../shared/locate.ts";
import type { LocateDoc, LocateResponse } from "../../shared/types.ts";
import { locateApi } from "../api.ts";
import { distinguish } from "../../shared/distinguish.ts";
import { KIND, placeLabel, Source } from "./ui.tsx";

export interface Place {
  itemId: string;
  revision: string;
  hit: Hit;
}

/** What all batches so far have found, for one query. */
interface Found {
  docs: LocateDoc[];
  places: number;
  checked: Set<string>;
  failed: Map<string, string>; // id → title, never read
  next: string | null;
}
const EMPTY: Found = { docs: [], places: 0, checked: new Set(), failed: new Map(), next: null };
const AUTO_ROUNDS = 10; // batches read automatically while nothing is found (≈ 1,000 documents)
function merge(a: Found, b: LocateResponse): Found {
  const ids = new Set(a.docs.map((d) => d.item.id));
  const docs = [...a.docs, ...b.docs.filter((d) => !ids.has(d.item.id))];
  const checked = new Set([...a.checked, ...b.checkedIds]);
  const failed = new Map(a.failed);
  for (const f of b.failed) if (!checked.has(f.id)) failed.set(f.id, f.title);
  for (const id of checked) failed.delete(id);
  return { docs, places: docs.reduce((n, d) => n + d.total, 0), checked, failed, next: b.next };
}

const at = (h: Hit) => [h.page ? `PDF ${h.page}쪽` : "", placeLabel({ line: h.line, lineEnd: h.lineEnd })].filter(Boolean).join(" · ");
const flat = (s: string) => s.replace(/\s+/g, " ");

/** Results of "문장으로 찾기": one row per place, grouped by document (rows ≠ documents). */
export default function Sentence({ q, onPick }: { q: string; onPick: (p: Place) => void }) {
  const [r, setR] = useState<Found | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const run = useRef(0); // only the newest search may change what is shown
  const ctl = useRef<AbortController | null>(null);

  // read candidates batch by batch; while nothing is found keep going, so "0곳" means every candidate was checked
  const check = async (query: string, cursor: string | null, prev: Found) => {
    const my = run.current;
    ctl.current?.abort();
    const ac = new AbortController();
    ctl.current = ac;
    setBusy(true);
    let cur = prev;
    try {
      for (let round = 0; ; round++) {
        const res = await locateApi.find(query, cursor, ac.signal);
        if (my !== run.current) return;
        cur = merge(cur, res);
        setR(cur);
        cursor = res.next;
        if (!cursor || cur.places > 0 || round >= AUTO_ROUNDS) break;
      }
    } catch (e) {
      if (my === run.current && !ac.signal.aborted) setErr((e as Error).message);
    } finally {
      if (my === run.current) setBusy(false);
    }
  };
  useEffect(() => {
    const my = ++run.current;
    setR(null);
    setErr("");
    check(q, null, EMPTY);
    return () => {
      if (run.current === my) run.current++;
      ctl.current?.abort();
    };
  }, [q]);
  // Coming back from a document, App puts focus back on the place that was opened (this list stays mounted meanwhile).
  // Refocusing here on every new batch would pull the page back while more candidates are still being checked.
  const tells = useMemo(() => distinguish(r?.docs.map((d) => d.item) ?? []), [r]);
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>("[data-key]") || [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = all[Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  return (
    <div className="mx-auto max-w-[900px] px-4 pb-16 pt-8 sm:px-12 sm:pt-12" ref={box} onKeyDown={move}>
      <p className="text-sm text-muted-foreground">문장 그대로 찾기</p>
      <h1 className="mt-1 line-clamp-3 whitespace-pre-line text-xl font-bold leading-snug tracking-tight">{q}</h1>
      {!r && !err && (
        <div className="grid place-items-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      )}
      {err && <p className="mt-6 text-sm text-bad">{err}</p>}
      {r && (
        <div className="mt-2 space-y-1 text-sm text-muted-foreground">
          {r.places ? (
            <p>
              문서 <b className="font-semibold text-foreground">{r.docs.length}건</b> · 위치 <b className="font-semibold text-foreground">{r.places}곳</b>
              <span className="ml-2 hidden sm:inline">↑↓로 고르고 Enter로 열어요</span>
            </p>
          ) : busy ? null : r.next ? (
            <p>지금까지 확인한 문서에는 이 문장이 없어요. 아직 살펴보지 않은 문서가 남아 있어요.</p>
          ) : (
            <p>이 문장이 그대로 나오는 곳이 없어요 (0곳). 띄어쓰기는 달라도 찾지만, 글자가 다르면 못 찾아요.</p>
          )}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-live="polite">
            <span>
              {!r.next && !busy ? `문서 ${r.checked.size}개를 모두 살펴봤어요` : `문서 ${r.checked.size}개 살펴봄`}
            </span>
            {busy && (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> 확인하는 중
              </span>
            )}
            {!busy && r.next && (
              <button onClick={() => check(q, r.next, r)} className="rounded border border-border px-2 py-0.5 font-medium text-foreground hover:bg-accent/60">
                남은 문서 계속 살펴보기
              </button>
            )}
          </p>
          {r.failed.size > 0 && (
            <p className="text-xs text-bad">
              원문을 읽지 못해 확인하지 못한 문서 {r.failed.size}건: {[...r.failed.values()].slice(0, 3).join(", ")}
              {r.failed.size > 3 ? ` 외 ${r.failed.size - 3}건` : ""}
            </p>
          )}
        </div>
      )}
      <div className="mt-5 space-y-4">
        {r?.docs.map((d) => <DocBlock key={d.item.id} d={d} tell={tells.get(d.item.id)} onPick={onPick} />)}
      </div>
    </div>
  );
}

function DocBlock({ d, tell, onPick }: { d: LocateDoc; tell?: string; onPick: (p: Place) => void }) {
  const { Icon } = KIND[d.item.kind] || { Icon: FileText };
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card shadow-sm" aria-label={d.item.title}>
      <div className="flex items-start gap-2.5 border-b border-border px-4 py-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-2 break-keep text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{d.item.title}</h2>
          {tell && (
            <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-foreground/75" title={d.item.where.detail}>
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{tell}</span>
            </p>
          )}
        </div>
        <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">
          {d.total}곳{d.total > d.hits.length ? ` · 앞 ${d.hits.length}곳만 보여요` : ""}
        </span>
      </div>
      <div className="divide-y divide-border">
        {d.hits.map((h) => {
          const key = `${d.item.id}:${h.start}`;
          return (
            <button key={key} data-key={key} onClick={() => onPick({ itemId: d.item.id, revision: d.revision, hit: h })} className="block w-full px-4 py-3 text-left hover:bg-accent/60 focus:bg-accent/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
              <span className="block text-sm leading-6">
                <span className="text-muted-foreground">…{flat(h.prefix)}</span>
                <mark>{flat(h.quote)}</mark>
                <span className="text-muted-foreground">{flat(h.suffix)}…</span>
              </span>
              <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span className="shrink-0 rounded bg-hl/25 px-1.5 py-0.5 font-medium tabular-nums text-foreground">{at(h)}</span>
                <Source item={d.item} className="max-w-[70%]" />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
