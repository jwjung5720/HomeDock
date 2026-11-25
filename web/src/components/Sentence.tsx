import { FileText, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Hit } from "../../shared/locate.ts";
import type { LocateDoc, LocateResponse } from "../../shared/types.ts";
import { locateApi } from "../api.ts";
import { KIND, Source } from "./ui.tsx";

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

const lines = (h: Hit) => (h.line === h.lineEnd ? `${h.line}줄` : `${h.line}–${h.lineEnd}줄`);
const flat = (s: string) => s.replace(/\s+/g, " ");

/** Results of "문장으로 찾기": one row per place, grouped by document (rows ≠ documents). */
export default function Sentence({ q, onPick, lastKey }: { q: string; onPick: (p: Place, key: string) => void; lastKey: string | null }) {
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
  // coming back from a document: put focus back on the place you opened
  useEffect(() => {
    if (r && lastKey) box.current?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(lastKey)}"]`)?.focus();
  }, [r, lastKey]);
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
    <div className="mx-auto max-w-4xl p-4 sm:p-6" ref={box} onKeyDown={move}>
      <div className="text-xs font-medium text-muted-foreground">문장으로 찾기</div>
      <h1 className="mt-1 line-clamp-3 whitespace-pre-line text-lg font-semibold leading-snug tracking-tight sm:text-xl">{q}</h1>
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
            <p>지금까지 확인한 문서에는 이 문장이 없어요. 아직 확인하지 않은 후보가 남아 있어요.</p>
          ) : (
            <p>이 문장이 그대로 나오는 곳이 없어요 (0곳). 띄어쓰기는 달라도 찾지만, 글자가 다르면 못 찾아요.</p>
          )}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-live="polite">
            <span>
              후보 문서 {r.checked.size}건 확인{!r.next && !busy ? " · 모두 확인함" : ""}
            </span>
            {busy && (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> 확인하는 중
              </span>
            )}
            {!busy && r.next && (
              <button onClick={() => check(q, r.next, r)} className="rounded border border-border px-2 py-0.5 font-medium text-foreground hover:bg-accent/60">
                남은 후보 계속 확인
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
        {r?.docs.map((d) => <DocBlock key={d.item.id} d={d} onPick={onPick} />)}
      </div>
    </div>
  );
}

function DocBlock({ d, onPick }: { d: LocateDoc; onPick: (p: Place, key: string) => void }) {
  const { Icon } = KIND[d.item.kind] || { Icon: FileText };
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-border px-4 py-2.5">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{d.item.title}</div>
          <div className="text-xs text-muted-foreground">
            <Source item={d.item} />
          </div>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">
          {d.total}곳{d.total > d.hits.length ? ` · 앞 ${d.hits.length}곳만 보여요` : ""}
        </span>
      </div>
      <div className="divide-y divide-border">
        {d.hits.map((h) => {
          const key = `${d.item.id}:${h.start}`;
          return (
            <button key={key} data-key={key} onClick={() => onPick({ itemId: d.item.id, revision: d.revision, hit: h }, key)} className="flex w-full gap-3 px-4 py-3 text-left hover:bg-accent/60 focus:bg-accent/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground">
              <span className="w-16 shrink-0 pt-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                {lines(h)}
                {h.page ? <span className="block font-normal">{h.page}쪽</span> : null}
              </span>
              <span className="min-w-0 flex-1 text-[13px] leading-6">
                <span className="text-muted-foreground">…{flat(h.prefix)}</span>
                <mark>{flat(h.quote)}</mark>
                <span className="text-muted-foreground">{flat(h.suffix)}…</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
