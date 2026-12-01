import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Orbit, RotateCcw, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { MapLink, MapNode } from "../../shared/types.ts";
import { api, notesApi } from "../api.ts";
import { kindName, mapConnections, strength } from "./mapShared.ts";
import { useMap } from "./useMap.ts";
import { useDark } from "./ui.tsx";
import TemporalScene, { LAYER_SLOTS, type TimeLayer } from "./TemporalScene.tsx";
import "./floatingMap.css";

type Match = { excerpt: string; page: number | null; line: number | null };
type OpenHint = { query?: string; page: number | null; line: number | null };
const monthOf = (date: string) => /^\d{4}-(0[1-9]|1[0-2])/.exec(date)?.[0] ?? "";
const monthTitle = (key: string) => key ? `${key.slice(0, 4)}년 ${Number(key.slice(5))}월` : "날짜 미상";
const tieTitle = (link: MapLink, id: string) => link.type === "evidence"
  ? (link.a === id ? "이 메모가 인용한 원문" : "이 자료를 인용한 메모")
  : link.type === "same" ? "같은 원본" : "본문이 비슷함";

export default function FloatingMap({ focus, onSelect, onOpenItem, onOpenNote }: {
  focus: string | null; onSelect: (id: string | null) => void;
  onOpenItem: (id: string, hint?: OpenHint) => void; onOpenNote: (id: string, line?: number | null) => void;
}) {
  const { map, error, retry } = useMap();
  const dark = useDark();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ query: string; matches: Map<string, Match> } | null>(null);
  const [period, setPeriod] = useState(0);
  const [page, setPage] = useState<number | null>(null);
  const [reset, setReset] = useState(0);
  const [trail, setTrail] = useState<{ period: number; page: number; id: string | null }[]>([]);
  const { layers, byId, locations, links } = useMemo(() => {
    const byId = new Map(map?.nodes.map((node) => [node.id, node]));
    const buckets = new Map<string, MapNode[]>();
    for (const node of byId.values()) {
      const key = monthOf(node.date);
      const month = buckets.get(key) ?? [];
      month.push(node);
      buckets.set(key, month);
    }
    const locations = new Map<string, number>();
    const layers: TimeLayer[] = [...buckets.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([key, nodes], i) => {
      for (const node of nodes) locations.set(node.id, i);
      return { key, label: monthTitle(key), nodes: nodes.sort((a, b) => b.date.localeCompare(a.date)) };
    });
    return { layers, byId, locations, links: map ? mapConnections(map) : new Map<string, MapLink[]>() };
  }, [map]);

  useEffect(() => {
    if (!query) return;
    let active = true;
    const abort = new AbortController();
    Promise.allSettled([api.items(query, abort.signal), notesApi.list(query, { limit: 100, signal: abort.signal })]).then(([items, memos]) => {
      if (!active) return;
      const matches = new Map<string, Match>();
      const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
      for (const node of byId.values()) {
        const text = [node.title, node.preview, ...node.tags ?? []].filter(Boolean).join(" ").toLocaleLowerCase();
        if (words.every((word) => text.includes(word))) matches.set(node.id, { excerpt: "", page: null, line: null });
      }
      if (items.status === "fulfilled") for (const item of items.value) if (byId.has(item.id)) {
        matches.set(item.id, { excerpt: item.passage?.segs.map((part) => part.t).join("") ?? "", page: item.passage?.page ?? null, line: null });
      }
      if (memos.status === "fulfilled") for (const note of memos.value.notes) if (byId.has("note:" + note.id)) {
        matches.set("note:" + note.id, { excerpt: note.snippet?.text ?? "", page: null, line: note.snippet?.line ?? null });
      }
      setResults({ query, matches });
    });
    return () => { active = false; abort.abort(); };
  }, [query, byId]);

  const selected = focus ? byId.get(focus) : undefined;
  const active = Math.min(selected ? locations.get(selected.id) ?? period : period, Math.max(0, layers.length - 1));
  const matches = query && results?.query === query ? results.matches : null;
  const matching = useMemo(() => matches ? new Set(matches.keys()) : null, [matches]);
  const activeLayer = layers[active];
  const pageOf = (id: string, layer: number) =>
    Math.floor(Math.max(0, layers[layer]?.nodes.findIndex((node) => node.id === id) ?? 0) / LAYER_SLOTS);
  const pageCount = Math.max(1, Math.ceil((activeLayer?.nodes.length ?? 0) / LAYER_SLOTS));
  const safePage = Math.min(page ?? (selected ? pageOf(selected.id, active) : 0), pageCount - 1);
  const edges = useMemo(() => (selected ? [...links.get(selected.id) ?? []].sort((a, b) => strength(b) - strength(a)) : []), [selected, links]);
  const details = useMemo(() => {
    const peers = new Map<string, { node: MapNode; link: MapLink }>();
    if (selected) for (const link of edges) {
      const id = link.a === selected.id ? link.b : link.a;
      const node = byId.get(id);
      if (node && !peers.has(id)) peers.set(id, { node, link });
    }
    return [...peers.values()];
  }, [byId, selected, edges]);
  const remember = () => setTrail((previous) => [...previous.slice(-19), { period: active, page: safePage, id: selected?.id ?? null }]);
  const select = (id: string) => {
    if (selected?.id === id) return;
    remember();
    const next = locations.get(id) ?? active;
    setPeriod(next);
    setPage(pageOf(id, next));
    onSelect(id);
  };
  const move = (i: number) => {
    if (i === active && !selected) return;
    remember();
    setPeriod(Math.min(Math.max(i, 0), layers.length - 1));
    setPage(0);
    onSelect(null);
  };
  const travel = (i: number) => {
    setPeriod(i);
    setPage(0);
    onSelect(null);
  };
  const back = () => {
    const last = trail.at(-1);
    if (!last) return;
    setTrail((previous) => previous.slice(0, -1));
    setPeriod(last.period);
    setPage(last.page);
    onSelect(last.id);
  };
  const hit = selected && matches?.get(selected.id);
  const open = (node: MapNode) => {
    if (node.kind === "note") return onOpenNote(node.id.slice(5), hit?.line);
    return onOpenItem(node.id, hit?.page || hit?.line ? { query, page: hit?.page ?? null, line: hit?.line ?? null } : undefined);
  };
  const resultRows = matches ? [...matches.keys()].map((id) => byId.get(id)!).filter(Boolean) : [];
  const displayed = query ? resultRows : activeLayer?.nodes ?? [];

  return <section className="rf-float-map rf-time-map" aria-label="3D 자료 지도">
    <header className="rf-float-top">
      <div className="rf-float-heading"><Orbit size={19} aria-hidden /><h1>3D 자료 지도</h1></div>
      {activeLayer && <span className="rf-time-current">{activeLayer.label}</span>}
    </header>
    {error ? <p role="alert">자료 지도를 불러오지 못했어요. <button onClick={retry}>다시 시도</button></p>
      : !map ? <p role="status">자료 지도를 불러오는 중…</p>
      : !layers.length ? <p>지도에 표시할 자료가 아직 없어요.</p>
      : <div className="rf-float-content rf-time-content">
        <nav className="rf-time-sidebar" aria-label="검색과 시기 이동">
          <form className="rf-float-search" role="search" onSubmit={(event) => { event.preventDefault(); setQuery(input.trim()); }}>
            <Search size={16} aria-hidden />
            <input aria-label="지도에서 시작할 자료 찾기" placeholder="기억나는 단서로 검색" value={input} onChange={(event) => setInput(event.target.value)} />
            {input && <button type="button" aria-label="검색어 지우기" onClick={() => { setInput(""); setQuery(""); }}><X size={15} /></button>}
          </form>
          <div className="rf-time-periods" aria-label="시기">
            <h2><CalendarDays size={14} /> 저장 시기</h2>
            {layers.map((group, i) => {
              const count = matching ? group.nodes.filter((n) => matching.has(n.id)).length : group.nodes.length;
              return <button type="button" key={group.key} aria-pressed={active === i} onClick={() => move(i)}>
                <strong>{group.label}</strong><small>{count}개</small>
              </button>;
            })}
          </div>
          <div className="rf-time-results">
            <h2>{query ? `검색 결과 ${matches?.size ?? ""}` : "이 시기의 자료"}</h2>
            {query && !matches ? <p role="status">자료를 찾는 중…</p> : !displayed.length ? <p>해당하는 자료가 없어요.</p> : (
              <ul aria-label={query ? "지도 검색 결과" : "이 시기의 자료"}>
                {displayed.map((node) => <li key={node.id}><button type="button" aria-pressed={selected?.id === node.id} onClick={() => select(node.id)}>
                  <strong>{node.title}</strong><small>{query ? monthTitle(monthOf(node.date)) + " · " : ""}{kindName(node.kind)}</small>
                </button></li>)}
              </ul>
            )}
          </div>
        </nav>
        <div className="rf-float-stage rf-time-stage" onContextMenu={(event) => { if (trail.length) { event.preventDefault(); back(); } }}>
          <TemporalScene layers={layers} active={active} page={safePage} selected={selected?.id ?? null} matching={matching} ties={edges} reset={reset} dark={dark}
            onPick={select} onTravel={travel} />
          <div className="rf-time-stage-title">
            <small>{active + 1} / {layers.length}{pageCount > 1 ? ` · 묶음 ${safePage + 1}/${pageCount}` : ""}</small>
            <h2>{query ? `“${query}”의 자료` : activeLayer.label}</h2>
          </div>
          <div className="rf-graph-tools">
            {pageCount > 1 && <>
              <button type="button" aria-label="이전 묶음" title="이 시기 이전 자료" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}><ChevronLeft size={16} /></button>
              <button type="button" aria-label="다음 묶음" title="이 시기 다음 자료" disabled={safePage + 1 >= pageCount} onClick={() => setPage(safePage + 1)}><ChevronRight size={16} /></button>
            </>}
            <button type="button" aria-label="시점 초기화" title="시점 초기화" onClick={() => setReset((n) => n + 1)}><RotateCcw size={16} /></button>
            <button type="button" aria-label="최근 시기로" title="최근 시기로" disabled={active === 0} onClick={() => move(active - 1)}><ArrowUp size={16} /></button>
            <button type="button" aria-label="이전 시기로" title="이전 시기로" disabled={active + 1 === layers.length} onClick={() => move(active + 1)}><ArrowDown size={16} /></button>
          </div>
          <div className="rf-graph-guide">드래그로 회전 · 휠로 앞뒤 이동 · 휠을 눌러 드래그하면 상하좌우 이동</div>
        </div>
        {!selected ? <aside className="rf-graph-inspector rf-graph-inspector-idle" aria-label="중심 자료 미리보기">
          <h2>자료를 골라 보세요</h2>
          <p className="rf-graph-place">선택하면 본문 미리보기와 연결된 자료가 표시됩니다.</p>
        </aside> : <aside className="rf-graph-inspector" aria-label="중심 자료 미리보기">
          <div className="rf-graph-inspector-head">
            {trail.length > 0 ? <button type="button" className="rf-graph-back" onClick={back}><ArrowLeft size={15} /> 이전 자료</button> : <span />}
            <button type="button" className="rf-graph-close" aria-label="미리보기 닫기" title="미리보기 닫기" onClick={() => { setPeriod(active); onSelect(null); }}><X size={15} /></button>
          </div>
          <div className="rf-graph-inspector-top">
            <small>{kindName(selected.kind)} · {monthTitle(monthOf(selected.date))}</small>
            <h2>{selected.title}</h2>
            <p className="rf-graph-place">{selected.where.detail || selected.where.label}{hit?.page ? ` · ${hit.page}쪽` : hit?.line ? ` · ${hit.line}줄` : ""}</p>
            {(hit?.excerpt || selected.preview) && <blockquote>{hit?.excerpt || selected.preview}</blockquote>}
            <button type="button" className="rf-float-open" onClick={() => open(selected)}>{selected.kind === "note" ? "메모 열기" : "원문 열기"}<ArrowUpRight size={16} /></button>
          </div>
          <div className="rf-graph-filters">
            <h3>{details.length ? `연결된 자료 ${details.length}개` : "연결된 자료 없음"}</h3>
            <ul className="rf-time-related" aria-label="연결된 자료">{details.map(({ node, link }) => <li key={node.id}>
              <button type="button" aria-label={`${node.title} 중심으로 보기`} onClick={() => select(node.id)}>
                <strong>{node.title}</strong><small>{monthTitle(monthOf(node.date))} · {tieTitle(link, selected.id)}</small>
              </button>
            </li>)}</ul>
          </div>
        </aside>}
      </div>}
  </section>;
}
