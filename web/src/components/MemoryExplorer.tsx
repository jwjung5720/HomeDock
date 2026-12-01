import { ArrowLeft, ArrowUpRight, Boxes, List, Search, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Item, Kind } from "../../shared/types.ts";
import { findEvidence } from "../../shared/evidence.ts";
import { applyMemFilter, mergeRanked, noFilter, type MemFilter, type MemKind, type MemOrigin, type MemResult, type Period } from "../../shared/memory.ts";
import { api, notesApi, similarApi, todosApi } from "../api.ts";
import { KIND, Segs } from "./ui.tsx";

const MemorySpace = lazy(() => import("./MemorySpace.tsx"));

const KIND_LABEL: Record<MemKind, string> = { note: "메모", pdf: "PDF", image: "이미지", text: "텍스트", link: "웹 페이지", file: "파일" };
const ORIGIN_LABEL: Record<MemOrigin, string> = { memo: "내 메모", library: "자료함", web: "자료함", nas: "NAS" };
const PERIODS: [Period, string][] = [["all", "전체 기간"], ["week", "최근 7일"], ["month", "최근 한 달"], ["year", "올해"]];
const day = (iso: string | null) => { if (!iso) return "날짜 모름"; const d = new Date(iso); return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`; };
const read = <T,>(k: string, d: T): T => { try { return (JSON.parse(localStorage.getItem(k) || "null") as T) ?? d; } catch { return d; } };

const fromItem = (i: Item, found: MemResult["found"] = "search"): MemResult => ({
  id: i.id, kind: i.kind as MemKind, origin: i.id.startsWith("nas:") ? "nas" : "library",
  title: i.title, date: i.createdAt, place: i.where.label + (i.copies?.length ? ` · ${i.copies[0]}에도 있음` : ""),
  excerpt: i.passage?.segs ?? null, page: i.passage?.page ?? null, line: null, tags: i.tags.map((t) => t.name), found,
});
/** a memo's matching line, with the searched words marked (the line is real; only the marking is added) */
function marked(text: string, q: string) {
  const words = q.trim().split(/\s+/).filter((w) => w.length > 0).map((w) => w.toLocaleLowerCase());
  if (!words.length) return [{ t: text, hit: false }];
  const out: { t: string; hit: boolean }[] = [];
  let rest = text;
  while (rest) {
    const low = rest.toLocaleLowerCase();
    let at = -1, len = 0;
    for (const w of words) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) { at = i; len = w.length; } }
    if (at < 0) { out.push({ t: rest, hit: false }); break; }
    if (at) out.push({ t: rest.slice(0, at), hit: false });
    out.push({ t: rest.slice(at, at + len), hit: true });
    rest = rest.slice(at + len);
  }
  return out;
}

/**
 * 기억 탐색: find something remembered only vaguely. Search by any words you recall, narrow by time, kind and
 * source, read the real matching passage, follow what is tied to it (only ties the data shows), and open the
 * original at its page or line. The list is the main view; the space view shows the same results by time and source.
 */
export default function MemoryExplorer({ focus, onOpenItem, onOpenNote }: {
  /** start from this item ("주변 자료 탐색" on a memo or an original): it is chosen and its ties are loaded */
  focus?: string | null;
  onOpenItem: (id: string, hint: { query: string; page: number | null; line: number | null }) => void;
  onOpenNote: (id: string) => void;
}) {
  const [input, setInput] = useState(() => read("refind-mem-q", ""));
  const [q, setQ] = useState(input);
  const [filter, setFilter] = useState<MemFilter>(noFilter);
  const [found, setFound] = useState<{ q: string; results: MemResult[]; failed: string[] } | null>(null);
  const [start, setStart] = useState<{ recent: MemResult[]; memos: MemResult[]; opened: MemResult[] } | null>(null);
  const [extra, setExtra] = useState<MemResult[]>([]); // neighbours brought in by "주변 자료 보기"
  const [sel, setSel] = useState<string | null>(() => read<string | null>("refind-mem-sel", null)); // kept across opening an original and coming back
  const [trail, setTrail] = useState<string[]>([]);
  const [space, setSpace] = useState<boolean>(() => read("refind-mem-space", false));
  const [busy, setBusy] = useState(false);
  const [nbBusy, setNbBusy] = useState(false);
  const [nbNote, setNbNote] = useState<Record<string, string>>({});
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => { const t = setTimeout(() => setQ(input.trim()), 300); return () => clearTimeout(t); }, [input]);
  useEffect(() => { try { localStorage.setItem("refind-mem-q", JSON.stringify(input)); localStorage.setItem("refind-mem-space", JSON.stringify(space)); localStorage.setItem("refind-mem-sel", JSON.stringify(sel)); } catch { /* private */ } }, [input, space, sel]);

  // nothing typed: real starting points (what was saved lately, memos, what was opened)
  useEffect(() => {
    let live = true;
    void Promise.allSettled([api.libraryAll(), notesApi.list("", { limit: 8 }), todosApi.recent()]).then(([lib, notes, opened]) => {
      if (!live) return;
      const recent = lib.status === "fulfilled" ? [...lib.value.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12).map((i) => fromItem(i, "start")) : [];
      const memos = notes.status === "fulfilled" ? notes.value.notes.filter((n) => n.title.trim() || n.snippet).map((n): MemResult => ({ id: "note:" + n.id, kind: "note", origin: "memo", title: n.title.trim() || n.snippet?.text || "제목 없는 메모", date: n.updatedAt, place: n.project || "메모", excerpt: n.snippet ? [{ t: n.snippet.text, hit: false }] : null, page: null, line: n.snippet?.line ?? null, tags: [], found: "start" })) : [];
      const byId = new Map(recent.map((r) => [r.id, r]));
      const openedRows = opened.status === "fulfilled" ? opened.value.slice(0, 8).map((o): MemResult => byId.get(o.itemId) ?? ({ id: o.itemId, kind: "file", origin: o.itemId.startsWith("nas:") ? "nas" : "library", title: o.itemTitle || "이름 없는 자료", date: o.lastOpened, place: "최근에 열어 봄", excerpt: null, page: null, line: null, tags: [], found: "start" })) : [];
      setStart({ recent, memos, opened: openedRows });
    });
    return () => { live = false; };
  }, []);

  // a search: library + NAS (their own ranking, with the real passage) and memos, merged by rank
  useEffect(() => {
    if (!q) { setFound(null); return; }
    let live = true;
    setBusy(true);
    setExtra([]);
    void Promise.allSettled([api.items(q), notesApi.list(q, { limit: 30 })]).then(([items, notes]) => {
      if (!live) return;
      const failed: string[] = [];
      const lists: MemResult[][] = [];
      if (items.status === "fulfilled") lists.push(items.value.map((i) => fromItem(i))); else failed.push("자료함·NAS");
      if (notes.status === "fulfilled") lists.push(notes.value.notes.map((n): MemResult => ({ id: "note:" + n.id, kind: "note", origin: "memo", title: n.title.trim() || n.snippet?.text || "제목 없는 메모", date: n.updatedAt, place: n.project || "메모", excerpt: n.snippet ? marked(n.snippet.text, q) : null, page: null, line: n.snippet?.line ?? null, tags: [], found: "search" })));
      else failed.push("메모");
      setFound({ q, results: mergeRanked(lists), failed });
      setBusy(false);
    });
    return () => { live = false; };
  }, [q]);

  const now = Date.now();
  const base = found?.results ?? [];
  const all = useMemo(() => [...base, ...extra.filter((x) => !base.some((b) => b.id === x.id))], [base, extra]);
  const shown = useMemo(() => applyMemFilter(all, filter, now), [all, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const startRows = useMemo(() => {
    if (!start) return [];
    const seen = new Set<string>();
    return [...start.memos, ...start.recent, ...start.opened, ...extra].filter((r) => !seen.has(r.id) && seen.add(r.id));
  }, [start, extra]);
  const pool = q ? all : startRows;
  const active = pool.find((r) => r.id === sel) ?? null;
  const kindsHere = useMemo(() => [...new Set(pool.map((r) => r.kind))], [pool]);
  // where it is kept (자료함 / NAS); memos and web pages are already told apart by their kind
  const originsHere = useMemo(() => [...new Set(pool.map((r) => r.origin))].filter((o) => o === "library" || o === "nas"), [pool]);
  const filtered = filter.period !== "all" || filter.kinds.length > 0 || filter.origins.length > 0;

  const choose = (id: string) => { setSel(id); setTrail((t) => (t.at(-1) === id ? t : [...t, id].slice(-12))); };
  const back = () => setTrail((t) => { const next = t.slice(0, -1); setSel(next.at(-1) ?? null); return next; });
  const open = (r: MemResult) => (r.kind === "note" ? onOpenNote(r.id.slice(5)) : onOpenItem(r.id, { query: q, page: r.page, line: r.line }));

  // one step out from the chosen item: only ties the data shows, each with its reason
  async function neighbours(r: MemResult) {
    setNbBusy(true);
    const got: MemResult[] = [];
    try {
      if (r.kind === "note") {
        const note = await notesApi.get(r.id.slice(5));
        const ids = [...new Set(findEvidence(note?.body ?? "").map((e) => e.itemId))].slice(0, 8);
        const items = await Promise.allSettled(ids.map((id) => api.item(id, "")));
        for (const x of items) if (x.status === "fulfilled") got.push({ ...fromItem(x.value as Item, "neighbor"), excerpt: null, reason: "이 메모가 인용함", from: r.id });
      } else {
        const [rel, citing] = await Promise.allSettled([similarApi.related(r.id), notesApi.citing(r.id)]);
        if (citing.status === "fulfilled") for (const n of citing.value.notes) got.push({ id: "note:" + n.id, kind: "note", origin: "memo", title: n.title.trim() || "제목 없는 메모", date: n.updatedAt, place: "메모", excerpt: null, page: null, line: null, tags: [], found: "neighbor", reason: "이 자료를 인용한 메모", from: r.id });
        if (rel.status === "fulfilled") for (const x of rel.value) {
          const n = x.node;
          got.push({ id: n.id, kind: (n.kind === "note" ? "note" : n.kind) as MemKind, origin: n.id.startsWith("note:") ? "memo" : n.id.startsWith("nas:") ? "nas" : "library", title: n.title, date: n.date, place: n.where.label, excerpt: n.preview ? [{ t: n.preview, hit: false }] : null, page: null, line: null, tags: n.tags ?? [], found: "neighbor", reason: x.type === "same" ? "같은 파일" : x.type === "evidence" ? "메모가 인용함" : "본문 내용이 비슷함", from: r.id });
        }
      }
    } finally { setNbBusy(false); }
    const fresh = got.filter((g) => g.id !== r.id && !pool.some((p) => p.id === g.id));
    setExtra((old) => [...old, ...fresh.filter((g) => !old.some((o) => o.id === g.id))]);
    setNbNote((m) => ({ ...m, [r.id]: got.length ? `${got.length}개를 찾았어요${fresh.length < got.length ? ` (그중 ${got.length - fresh.length}개는 이미 목록에 있어요)` : ""}` : "이어진 자료가 없어요" }));
  }

  // opened from a memo or an original: that item first, with what it is tied to
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || focused.current === focus) return;
    focused.current = focus;
    void (async () => {
      let it: MemResult | null = null;
      if (focus.startsWith("note:")) {
        const n = await notesApi.get(focus.slice(5)).catch(() => null);
        if (n) it = { id: focus, kind: "note", origin: "memo", title: n.title.trim() || n.body.trim().split("\n")[0] || "제목 없는 메모", date: n.updatedAt, place: n.project || "메모", excerpt: null, page: null, line: null, tags: [], found: "start" };
      } else {
        const x = await api.item(focus, "").catch(() => null);
        if (x) it = fromItem(x as Item, "start");
      }
      if (!it) return;
      setInput(""); setQ("");
      setExtra((old) => (old.some((o) => o.id === it!.id) ? old : [it!, ...old]));
      choose(it.id);
      void neighbours(it);
    })();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = q ? shown : applyMemFilter(startRows, filter, now);
  const toggle = <K extends "kinds" | "origins">(k: K, v: MemFilter[K][number]) => setFilter((f) => ({ ...f, [k]: (f[k] as string[]).includes(v) ? (f[k] as string[]).filter((x) => x !== v) : [...(f[k] as string[]), v] }));

  const row = (r: MemResult) => {
    const Icon = r.kind === "note" ? null : KIND[r.kind as Kind]?.Icon;
    return <li key={r.id}><button type="button" className="rf-me-row" aria-current={r.id === sel || undefined} onClick={() => choose(r.id)} onDoubleClick={() => open(r)}>
      <span className="rf-me-kind">{Icon ? <Icon size={13} aria-hidden /> : null}{KIND_LABEL[r.kind]}</span>
      <span className="rf-me-main">
        <b>{r.title}</b>
        <small>{r.place} · {day(r.date)}{r.page ? ` · ${r.page}쪽` : ""}{r.line ? ` · ${r.line}줄` : ""}</small>
        {r.excerpt && <span className="rf-me-ex"><Segs segs={r.excerpt} /></span>}
        {r.found === "neighbor" && <em className="rf-me-why">주변에서 발견 · {r.reason}</em>}
      </span>
    </button></li>;
  };

  return (
    <section className="rf-me" aria-label="기억 탐색">
      <div className="rf-me-left">
        <form className="rf-me-search" role="search" onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); }}>
          <Search size={17} aria-hidden />
          <input value={input} onChange={(e) => setInput(e.target.value)} aria-label="기억나는 내용으로 찾기" placeholder="기억나는 단어나 내용을 적어 보세요 · 예: 브랜드 신뢰 사례, 페이지 교체"
            onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); listRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); } }} />
          {input && <button type="button" aria-label="지우기" onClick={() => { setInput(""); setQ(""); setSel(null); }}><X size={15} /></button>}
        </form>
        <div className="rf-me-filters">
          <select aria-label="기간" value={filter.period} onChange={(e) => setFilter((f) => ({ ...f, period: e.target.value as Period }))}>{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          {originsHere.map((o) => <button key={o} type="button" aria-pressed={filter.origins.includes(o)} onClick={() => toggle("origins", o)}>{ORIGIN_LABEL[o]}</button>)}
          <span className="rf-me-sep" aria-hidden />
          {kindsHere.map((k) => <button key={k} type="button" aria-pressed={filter.kinds.includes(k)} onClick={() => toggle("kinds", k)}>{KIND_LABEL[k]}</button>)}
          {filtered && <button type="button" className="rf-me-clear" onClick={() => setFilter(noFilter)}>조건 지우기</button>}
          <div className="rf-me-view" role="group" aria-label="보기">
            <button type="button" aria-pressed={!space} onClick={() => setSpace(false)}><List size={15} aria-hidden />목록</button>
            <button type="button" aria-pressed={space} onClick={() => setSpace(true)}><Boxes size={15} aria-hidden />공간</button>
          </div>
        </div>
        <p className="rf-me-status" role="status">
          {busy ? "찾는 중…" : q ? `${rows.length}개${found?.failed.length ? ` · ${found.failed.join(", ")}에서는 지금 찾지 못했어요` : ""}${extra.length ? ` · 주변에서 ${extra.length}개 더 발견` : ""}` : start ? "최근에 쓰거나 넣거나 연 자료예요. 하나를 고르면 이어진 자료를 따라갈 수 있어요." : "불러오는 중…"}
        </p>
        {space
          ? <Suspense fallback={<p className="rf-quiet p-6">공간 보기를 여는 중…</p>}><MemorySpace results={rows} ranked={!!q} selected={sel} onSelect={choose} /></Suspense>
          : <ul ref={listRef} className="rf-me-list" aria-label="찾은 자료">
              {rows.map(row)}
              {q && !busy && !rows.length && <li className="rf-me-empty">
                {filtered ? <>조건에 맞는 자료가 없어요. <button type="button" onClick={() => setFilter(noFilter)}>조건 지우기</button></> : "맞는 자료가 없어요. 다른 단어나 더 짧은 말로 찾아 보세요."}
              </li>}
              {!q && start && !rows.length && <li className="rf-me-empty">아직 자료가 없어요. 자료함에서 자료를 넣거나 메모를 써 보세요.</li>}
            </ul>}
      </div>

      <aside className="rf-me-right" aria-label="고른 자료">
        {trail.length > 1 && <div className="rf-me-trail">
          <button type="button" onClick={back}><ArrowLeft size={14} aria-hidden />뒤로</button>
          <span>{trail.length}단계 · {trail.slice(-3).map((id) => pool.find((r) => r.id === id)?.title ?? "").filter(Boolean).join(" › ")}</span>
        </div>}
        {active ? <div className="rf-me-pv">
          <p className="rf-me-pvk">{KIND_LABEL[active.kind]} · {active.place}</p>
          <h2>{active.title}</h2>
          <p className="rf-me-pvd">{day(active.date)}{active.page ? ` · ${active.page}쪽에서 찾음` : active.kind === "pdf" && q ? " · 쪽 위치는 확인하지 못했어요" : ""}{active.line ? ` · ${active.line}줄` : ""}</p>
          {active.found === "neighbor" && <p className="rf-me-why">주변에서 발견 · {active.reason}</p>}
          <h3>{q && active.found === "search" ? "검색어와 맞는 부분" : "내용"}</h3>
          {active.excerpt ? <blockquote className="rf-me-quote"><Segs segs={active.excerpt} /></blockquote>
            : <p className="rf-quiet">{q && active.found === "search" ? "본문에서 맞는 구절은 없고 제목·정보로 찾았어요." : "미리 볼 본문이 없어요. 원문을 열어 보세요."}</p>}
          <div className="rf-me-actions">
            <button type="button" className="rf-new !m-0 !h-9 px-4" onClick={() => open(active)}>원문 열기<ArrowUpRight size={15} aria-hidden /></button>
            <button type="button" className="rf-chip-btn" disabled={nbBusy} onClick={() => void neighbours(active)}>{nbBusy ? "찾는 중…" : "주변 자료 보기"}</button>
          </div>
          {nbNote[active.id] && <p className="rf-me-nb">{nbNote[active.id]}</p>}
          {extra.some((x) => x.from === active.id) && <>
            <h3>이어진 자료</h3>
            <ul className="rf-me-list rf-me-sub">{extra.filter((x) => x.from === active.id).map(row)}</ul>
          </>}
        </div> : <p className="rf-me-hint">{q ? "목록에서 자료를 고르면 맞는 구절과 이어진 자료가 여기 보여요." : "기억나는 단어로 찾거나, 왼쪽의 최근 자료에서 시작해 보세요."}<br /><kbd>↓</kbd> 목록으로 · <kbd>Enter</kbd> 고르기 · 두 번 누르면 원문</p>}
      </aside>
    </section>
  );
}
