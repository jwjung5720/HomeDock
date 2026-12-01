import { Check, ExternalLink, History, LayoutGrid, List, Plus, Search, Tag, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Item, Kind, LibraryEntry } from "../../shared/types.ts";
type Passage = Item["passage"];
import { applyFilter, emptyFilter, facets, groupRows, sortEntries, sourceOf, type LibraryFilter, type LibrarySort, type LibraryUse } from "../../shared/library.ts";
import { api, notesApi } from "../api.ts";
import { isoDay } from "./Calendar.tsx";
import { Recent, TodayTodos } from "./Home.tsx";
import AiSummaryBox from "./AiSummary.tsx";
import { fmtDate, KIND, LoadFailed, Segs } from "./ui.tsx";

const SORTS: [LibrarySort, string][] = [["added", "최근 넣은 순"], ["added-old", "오래된 순"], ["opened", "최근 연 순"], ["name", "이름순"]];
const USES: [LibraryUse, string][] = [["all", "전체"], ["cited", "메모에 인용함"], ["unused", "아직 안 씀"], ["opened", "열어 본 것"]];
const STEP = 150; // rows added each time the end of the list comes into view
const read = <T,>(k: string, d: T): T => { try { return (JSON.parse(localStorage.getItem(k) || "null") as T) ?? d; } catch { return d; } };
const keep = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } };

/**
 * 자료함: every stored item at once (a personal library is hundreds to a few thousand), narrowed with counted
 * filters on the left, listed by date in the middle, previewed on the right. Typing filters instantly by name,
 * site and tags; the server's text search adds items whose body matches. Nothing is paged: the list grows as you
 * scroll. ↑↓ choose, Enter opens, X ticks a row for tagging or removing several at once.
 */
export default function Library({ query, global, onScope, kind, tag, onQuery, onKind, onTag, onAdd, onOpen, children }: {
  query: string; global: boolean; onScope: (global: boolean) => void; kind: Kind | null; tag: string;
  onQuery: (text: string) => void; onKind: (kind: Kind | null) => void; onTag: (tag: string) => void;
  onAdd: () => void; onOpen: (item: Pick<Item, "id" | "passage">) => void; children?: React.ReactNode;
}) {
  const [all, setAll] = useState<LibraryEntry[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<LibraryFilter>(() => ({ ...emptyFilter, kinds: kind ? [kind] : [], tags: tag ? [tag] : [], text: global ? "" : query }));
  const [sort, setSort] = useState<LibrarySort>(() => read("refind-lib-sort", "added"));
  const [grid, setGrid] = useState<boolean>(() => read("refind-lib-grid", false));
  const [shown, setShown] = useState(STEP);
  const [focus, setFocus] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [activity, setActivity] = useState(false);
  const [body, setBody] = useState<{ text: string; hits: Map<string, Passage | null> } | null>(null);
  const [globalInput, setGlobalInput] = useState(query);
  const listRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // the whole library; refreshed (past the server's short cache) whenever the app changes it
  useEffect(() => {
    const controller = new AbortController();
    api.libraryAll(attempt > 0, controller.signal).then((r) => { setAll(r.items); setError(""); }, (e) => { if (!controller.signal.aborted) setError((e as Error).message); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") setAttempt(x=>x+1); };
    window.addEventListener("focus",refresh);
    document.addEventListener("visibilitychange",refresh);
    return () => {
      window.removeEventListener("focus",refresh);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[]);
  useEffect(() => {
    const again = () => setAttempt((n) => n + 1);
    addEventListener("refind:library-changed", again);
    return () => removeEventListener("refind:library-changed", again);
  }, []);
  // a filter chosen elsewhere (home "PDF 더 보기", a tag link) arrives through the address
  useEffect(() => { setFilter((f) => ({ ...f, kinds: kind ? [kind] : f.kinds.length === 1 && !kind ? [] : f.kinds })); }, [kind]);
  useEffect(() => { if (tag) setFilter((f) => (f.tags.includes(tag) ? f : { ...f, tags: [...f.tags, tag] })); }, [tag]);
  useEffect(() => keep("refind-lib-sort", sort), [sort]);
  useEffect(() => keep("refind-lib-grid", grid), [grid]);
  // the server looks in the text too, a moment after typing stops
  useEffect(() => {
    const text = filter.text.trim();
    if (text.length < 2) { setBody(null); return; }
    const controller = new AbortController();
    const t = setTimeout(() => {
      api.items(text, controller.signal).then((r) => setBody({ text, hits: new Map(r.map((i) => [i.id, i.passage])) }), () => {});
    }, 350);
    return () => { clearTimeout(t); controller.abort(); };
  }, [filter.text]);

  const hits = useMemo(() => (body && body.text === filter.text.trim() ? new Set(body.hits.keys()) : undefined), [body, filter.text]);
  const rows = useMemo(() => (all ? sortEntries(applyFilter(all, filter, hits), sort) : []), [all, filter, hits, sort]);
  const counts = useMemo(() => (all ? facets(all, filter, hits) : null), [all, filter, hits]);
  const groups = useMemo(() => groupRows(rows.slice(0, shown), sort, new Date()), [rows, shown, sort]);
  useEffect(() => setShown(STEP), [filter, sort]);
  useEffect(() => {
    const el = endRef.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) setShown((n) => n + STEP); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [rows.length, grid]);
  const active = (focus && rows.find((r) => r.id === focus)) || null;
  const filtered = filter.kinds.length + filter.sources.length + filter.tags.length + (filter.use !== "all" ? 1 : 0) + (filter.text.trim() ? 1 : 0);

  const toggle = <K extends "kinds" | "sources" | "tags">(key: K, value: LibraryFilter[K][number]) => setFilter((f) => {
    const list = f[key] as string[];
    const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    if (key === "kinds") onKind(next.length === 1 ? (next[0] as Kind) : null);
    if (key === "tags" && !next.includes(tag)) onTag("");
    return { ...f, [key]: next };
  });
  const clear = () => { setFilter(emptyFilter); onKind(null); onTag(""); };
  const tick = (id: string) => setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const move = (dir: number) => {
    if (!rows.length) return;
    const i = focus ? rows.findIndex((r) => r.id === focus) : -1;
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + dir))];
    setFocus(next.id);
    if (rows.indexOf(next) >= shown - 5) setShown((n) => n + STEP);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  const open = (r: LibraryEntry) => onOpen({ id: r.id, passage: hits?.has(r.id) ? body!.hits.get(r.id) ?? null : null });
  const changed = () => { dispatchEvent(new Event("refind:library-changed")); setTicked(new Set()); };

  const bulkTag = async () => {
    const name = prompt(`고른 ${ticked.size}개에 붙일 태그`)?.trim();
    if (!name) return;
    const failed = (await Promise.allSettled([...ticked].map((id) => api.tagItem(id, { add: [name] })))).filter((x) => x.status === "rejected").length;
    if (failed) alert(`${failed}개에는 태그를 붙이지 못했어요.`);
    changed();
  };
  const bulkRemove = async () => {
    if (!confirm(`고른 자료 ${ticked.size}개를 자료함에서 지울까요?\n원본 파일(NAS)과 메모는 그대로 남아요. 메모의 인용은 "원문 없음"으로 보여요.`)) return;
    const failed = (await Promise.allSettled([...ticked].map((id) => api.removeItem(id)))).filter((x) => x.status === "rejected").length;
    if (failed) alert(`${failed}개는 지우지 못했어요.`);
    if (focus && ticked.has(focus)) setFocus(null);
    changed();
  };

  const row = (r: LibraryEntry) => {
    const { Icon, label } = KIND[r.kind];
    const passage = hits?.has(r.id) ? body!.hits.get(r.id) : null;
    const on = ticked.has(r.id);
    return <div key={r.id} role="option" aria-selected={r.id === focus} data-row={r.id} data-ticked={on || undefined} className={grid ? "rf-lib-card" : "rf-lib-row"}
      onClick={() => setFocus(r.id)} onDoubleClick={() => open(r)}>
      <button type="button" className="rf-lib-tick" aria-label={`${r.title} ${on ? "고르기 해제" : "고르기"}`} aria-pressed={on} onClick={(e) => { e.stopPropagation(); tick(r.id); }}>{on && <Check size={13} />}</button>
      {grid
        ? <span className="rf-lib-thumb" data-kind={r.kind}>{r.thumb ? <img src={r.thumb} alt="" loading="lazy" /> : <Icon size={28} aria-hidden />}</span>
        : <span className="rf-ty" data-kind={r.kind} title={label}><Icon size={15} aria-hidden /></span>}
      <span className="rf-lib-main">
        <b title={r.title}>{r.title}</b>
        {passage?.segs ? <small className="rf-lib-hit"><Segs segs={passage.segs} /></small>
          : <small>{sourceOf(r)}{r.copies?.length ? ` · ${r.copies[0]}에도 있음` : ""}{r.tags.length ? ` · ${r.tags.slice(0, 3).map((t) => "#" + t.name).join(" ")}` : ""}</small>}
      </span>
      {!grid && <span className="rf-lib-meta">{r.cited > 0 && <em title="이 자료를 인용한 메모">메모 {r.cited}</em>}<time dateTime={r.createdAt}>{fmtDate(sort === "opened" && r.lastOpened ? r.lastOpened : r.createdAt)}</time></span>}
      {r.processing && <span className="rf-lib-busy">처리 중</span>}
    </div>;
  };

  return <section className="rf-lib" aria-label="자료함">
    <header className="rf-lib-head">
      <h1>자료함 {all && <span>{filtered ? `${rows.length} / ${all.length}` : all.length}개</span>}</h1>
      <div>
        <button type="button" className="rf-chip-btn" onClick={() => setActivity(true)}><History size={16} /><span className="rf-lib-wide">최근 활동과 할 일</span></button>
        <button type="button" className="rf-new !m-0 !h-9 px-3" onClick={onAdd}><Plus size={16} />자료 넣기</button>
      </div>
    </header>

    <aside className="rf-lib-facets" aria-label="걸러 보기">
      {counts && <>
        <Facet title="쓰임">
          {USES.map(([u, l]) => <FacetRow key={u} label={l} count={counts.use[u]} on={filter.use === u} onClick={() => setFilter((f) => ({ ...f, use: u }))} radio />)}
        </Facet>
        <Facet title="종류">
          {counts.kinds.map(({ value, count }) => { const K = KIND[value as Kind]; return <FacetRow key={value} label={K.label} icon={<K.Icon size={14} aria-hidden />} count={count} on={filter.kinds.includes(value as Kind)} onClick={() => toggle("kinds", value as Kind)} />; })}
        </Facet>
        <Facet title="출처">
          {counts.sources.map(({ value, count }) => <FacetRow key={value} label={value} count={count} on={filter.sources.includes(value)} onClick={() => toggle("sources", value)} />)}
        </Facet>
        {counts.tags.length > 0 && <Facet title="태그" fold={12}>
          {counts.tags.map(({ value, count }) => <FacetRow key={value} label={"#" + value} count={count} on={filter.tags.includes(value)} onClick={() => toggle("tags", value)} />)}
        </Facet>}
        {filtered > 0 && <button type="button" className="rf-lib-clear" onClick={clear}><X size={14} />조건 모두 지우기</button>}
      </>}
    </aside>

    <div className="rf-lib-center">
      <div className="rf-lib-tools">
        {global
          ? <form className="rf-lib-filter" role="search" onSubmit={(e) => { e.preventDefault(); onQuery(globalInput.trim()); }}>
              <Search size={16} aria-hidden /><input type="search" aria-label="메모와 NAS까지 검색" placeholder="메모·자료함·NAS에서 찾기 (Enter)" value={globalInput} onChange={(e) => setGlobalInput(e.target.value)} />
            </form>
          : <label className="rf-lib-filter"><Search size={16} aria-hidden />
              <input type="search" aria-label="자료함에서 찾기" placeholder="이름·사이트·태그로 거르기, 본문도 찾아요" value={filter.text}
                onChange={(e) => setFilter((f) => ({ ...f, text: e.target.value }))}
                onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); listRef.current?.focus(); move(1); } }} />
              {filter.text && <button type="button" aria-label="찾기 지우기" onClick={() => setFilter((f) => ({ ...f, text: "" }))}><X size={15} /></button>}
            </label>}
        <select className="rf-chip-btn" aria-label="찾는 범위" value={global ? "global" : "library"} onChange={(e) => onScope(e.target.value === "global")}>
          <option value="library">자료함만</option><option value="global">메모·NAS까지</option>
        </select>
        <select className="rf-chip-btn" aria-label="정렬" value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)}>
          {SORTS.map(([s, l]) => <option key={s} value={s}>{l}</option>)}
        </select>
        <div className="rf-lib-view" role="group" aria-label="보기">
          <button type="button" aria-pressed={!grid} title="목록" aria-label="목록으로 보기" onClick={() => setGrid(false)}><List size={16} /></button>
          <button type="button" aria-pressed={grid} title="그리드" aria-label="그리드로 보기" onClick={() => setGrid(true)}><LayoutGrid size={16} /></button>
        </div>
      </div>
      {ticked.size > 0 && <div className="rf-lib-bulk" role="toolbar" aria-label="고른 자료">
        <b>{ticked.size}개 고름</b>
        <button type="button" onClick={() => void bulkTag()}><Tag size={14} />태그 붙이기</button>
        <button type="button" onClick={() => void bulkRemove()}><Trash2 size={14} />자료함에서 지우기</button>
        <button type="button" onClick={() => setTicked(new Set(rows.map((r) => r.id)))}>보이는 것 모두 고르기</button>
        <button type="button" onClick={() => setTicked(new Set())}>고르기 해제</button>
      </div>}
      {children}
      {!global && <div ref={listRef} tabIndex={0} role="listbox" aria-label="자료 목록" aria-busy={!all} aria-activedescendant={undefined}
        className={grid ? "rf-lib-list rf-lib-grid" : "rf-lib-list"}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); move(grid ? 3 : 1); }
          else if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); move(grid ? -3 : -1); }
          else if (grid && e.key === "ArrowRight") { e.preventDefault(); move(1); }
          else if (grid && e.key === "ArrowLeft") { e.preventDefault(); move(-1); }
          else if (e.key === "Enter" && active) { e.preventDefault(); open(active); }
          else if ((e.key === "x" || e.key === " ") && active) { e.preventDefault(); tick(active.id); }
          else if (e.key === "Escape" && ticked.size) { e.preventDefault(); setTicked(new Set()); }
        }}>
        {error && <LoadFailed className="m-4" what="자료를" err={error} onRetry={() => setAttempt((n) => n + 1)} />}
        {!all && !error && <p className="rf-lib-empty" role="status">자료를 불러오는 중…</p>}
        {all && !rows.length && <div className="rf-lib-empty">
          {all.length === 0 ? <>아직 넣은 자료가 없어요.<button type="button" className="rf-new !m-0 !mt-3 !h-9 px-3" onClick={onAdd}><Plus size={16} />첫 자료 넣기</button></>
            : <>조건에 맞는 자료가 없어요.{filtered > 0 && <button type="button" className="rf-chip-btn mt-3" onClick={clear}>조건 지우기</button>}</>}
        </div>}
        {groups.map((g, gi) => <div key={(g.label ?? "") + gi} role="group" aria-label={g.label ?? "자료"}>
          {g.label && <h2 className="rf-lib-day">{g.label}<span>{g.items.length}</span></h2>}
          <div className={grid ? "rf-lib-cards" : undefined}>{g.items.map(row)}</div>
        </div>)}
        <div ref={endRef} aria-hidden />
        {all && rows.length > shown && <p className="rf-lib-empty">더 불러오는 중…</p>}
      </div>}
    </div>

    {!global && <aside className="rf-lib-preview" aria-label="미리보기">
      {active ? <Preview key={active.id} r={active} onOpen={() => open(active)} onChanged={changed} />
        : <p className="rf-lib-hint">자료를 고르면 여기서 미리 봐요.<br /><kbd>↑</kbd><kbd>↓</kbd> 고르기 · <kbd>Enter</kbd> 열기 · <kbd>X</kbd> 여러 개 고르기</p>}
    </aside>}
    {activity && <LibraryActivity close={() => setActivity(false)} />}
  </section>;
}

function Facet({ title, children, fold }: { title: string; children: React.ReactNode[] | React.ReactNode; fold?: number }) {
  const [more, setMore] = useState(false);
  const list = Array.isArray(children) ? children : [children];
  const cut = fold && !more && list.length > fold;
  return <section className="rf-lib-facet" role="group" aria-label={title}><h2 aria-hidden>{title}</h2>{cut ? list.slice(0, fold) : list}
    {cut && <button type="button" className="rf-lib-more" onClick={() => setMore(true)}>{list.length - fold!}개 더</button>}
  </section>;
}
function FacetRow({ label, count, on, onClick, icon, radio }: { label: string; count: number; on: boolean; onClick: () => void; icon?: React.ReactNode; radio?: boolean }) {
  return <button type="button" className="rf-lib-frow" role={radio ? "radio" : undefined} aria-checked={radio ? on : undefined} aria-pressed={radio ? undefined : on} disabled={!on && count === 0} onClick={onClick}>
    {icon}<span title={label}>{label}</span><em>{count}</em>
  </button>;
}

/** the chosen item: what it is, where it lives, its tags (editable), its summary and the memos quoting it */
function Preview({ r, onOpen, onChanged }: { r: LibraryEntry; onOpen: () => void; onChanged: () => void }) {
  const [citing, setCiting] = useState<{ id: string; title: string }[] | null>(null);
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { notesApi.citing(r.id).then((x) => setCiting(x.notes.map((n) => ({ id: n.id, title: n.title.trim() || "제목 없는 메모" }))), () => setCiting([])); }, [r.id]);
  const { Icon, label } = KIND[r.kind];
  const tagChange = async (change: { add?: string[]; remove?: string[] }) => {
    setBusy(true);
    try { await api.tagItem(r.id, change); onChanged(); } catch (e) { alert(`태그를 바꾸지 못했어요: ${(e as Error).message}`); } finally { setBusy(false); }
  };
  return <div className="rf-lib-pv">
    {r.thumb ? <img className="rf-lib-pv-img" src={r.thumb} alt="" /> : <div className="rf-lib-pv-img" data-kind={r.kind}><Icon size={40} aria-hidden /></div>}
    <span className="rf-ty-label" data-kind={r.kind}>{label}</span>
    <h2>{r.title}</h2>
    <dl>
      <dt>출처</dt><dd title={r.where.detail}>{r.where.type === "web" && r.url ? <a href={r.url} target="_blank" rel="noreferrer">{r.site || r.url}<ExternalLink size={12} /></a> : r.where.label}</dd>
      <dt>넣은 날</dt><dd>{fmtDate(r.createdAt)}</dd>
      {r.lastOpened && <><dt>최근 연 날</dt><dd>{fmtDate(r.lastOpened)}</dd></>}
    </dl>
    <div className="rf-lib-pv-actions">
      <button type="button" className="rf-new !m-0 !h-9 px-4" onClick={onOpen}>열기</button>
      {r.original && r.where.type !== "web" && <a className="rf-chip-btn" href={r.original} download>원본 받기</a>}
    </div>
    <h3>태그</h3>
    <div className="rf-lib-pv-tags">
      {r.tags.map((t) => <span key={t.name}>#{t.name}<button type="button" disabled={busy} aria-label={`${t.name} 태그 떼기`} onClick={() => void tagChange({ remove: [t.name] })}><X size={12} /></button></span>)}
      <form onSubmit={(e) => { e.preventDefault(); const v = adding.trim(); if (v) { setAdding(""); void tagChange({ add: [v] }); } }}>
        <input value={adding} disabled={busy} onChange={(e) => setAdding(e.target.value)} placeholder="+ 태그" aria-label="태그 붙이기" />
      </form>
    </div>
    {r.summary && <><h3>요약</h3><p className="rf-lib-pv-sum">{r.summary}</p></>}
    <AiSummaryBox id={r.id} hasText={r.kind !== "image" || !!r.summary} />
    <h3>이 자료를 인용한 메모 {citing && <span>{citing.length}</span>}</h3>
    {citing === null ? <p className="rf-lib-pv-none">확인하는 중…</p>
      : citing.length ? <ul className="rf-lib-pv-notes">{citing.map((n) => <li key={n.id}><a href={`#view=notes&note=${encodeURIComponent(n.id)}`}>{n.title}</a></li>)}</ul>
      : <p className="rf-lib-pv-none">아직 어느 메모도 인용하지 않았어요.</p>}
  </div>;
}

function LibraryActivity({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="rf-library-activity" aria-labelledby="library-activity-title" onCancel={close}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="rf-library-activity-content">
      <header><h2 id="library-activity-title">최근 활동과 할 일</h2><button type="button" aria-label="최근 활동 닫기" className="rf-icon" onClick={close}><X size={19} /></button></header>
      <TodayTodos today={isoDay(new Date())} readOnly />
      <Recent now={Date.now()} />
    </div>
  </dialog>;
}
