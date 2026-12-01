import { ArrowLeft, ArrowUpRight, Orbit, Pause, Play, RotateCcw, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { MapLink, MapNode } from "../../shared/types.ts";
import { kindName, mapConnections, strength } from "./mapShared.ts";
import { useMap } from "./useMap.ts";
import { useDark } from "./ui.tsx";
import "./floatingMap.css";

import GraphScene, { graphColors, graphRelation } from "./GraphScene.tsx";

const PAGE_SIZE = 6;
const kinds = [
  ["evidence", "인용"],
  ["similar", "본문 유사"],
  ["same", "같은 원본"],
] as const;

export default function FloatingMap({ focus, onSelect, onOpenItem, onOpenNote }: {
  focus: string | null; onSelect: (id: string) => void;
  onOpenItem: (id: string) => void; onOpenNote: (id: string) => void;
}) {
  const { map, error, retry } = useMap();
  const dark = useDark();
  const [query, setQuery] = useState("");
  const [trail, setTrail] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [reset, setReset] = useState(0);
  const [filter, setFilter] = useState<MapLink["type"] | null>(null);
  const [group, setGroup] = useState<{ id: string; index: number } | null>(null);
  const { byId, links, starters } = useMemo(() => {
    if (!map) return { byId: new Map<string, MapNode>(), links: new Map<string, MapLink[]>(), starters: [] };
    const byId = new Map(map.nodes.map((node) => [node.id, node]));
    const links = mapConnections(map);
    const starters = [...map.nodes].sort((a, b) =>
      Number(links.has(b.id)) - Number(links.has(a.id)) || b.date.localeCompare(a.date)).slice(0, 4);
    return { byId, links, starters };
  }, [map]);
  const center = focus ? byId.get(focus) : undefined;
  const matches = useMemo(() => {
    const terms = query.trim().normalize("NFC").toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return terms.length ? [...byId.values()].filter((node) => {
      const text = `${node.title} ${node.preview || ""} ${node.tags?.join(" ") || ""}`.normalize("NFC").toLocaleLowerCase();
      return terms.every((term) => text.includes(term));
    }).slice(0, 8) : [];
  }, [query, byId]);
  const neighbors = useMemo(() => {
    if (!center) return [];
    const found = new Map<string, { node: MapNode; link: MapLink }>();
    for (const link of [...(links.get(center.id) ?? [])].sort((a, b) =>
      Number(b.type === "evidence") - Number(a.type === "evidence") || strength(b) - strength(a))) {
      const id = link.a === center.id ? link.b : link.a;
      const node = byId.get(id);
      if (node && id !== center.id && !found.has(id)) found.set(id, { node, link });
    }
    return [...found.values()];
  }, [center, byId, links]);

  const select = (id: string) => {
    if (center && center.id !== id) setTrail((previous) => [...previous.slice(-19), center.id]);
    setGroup(null);
    setFilter(null);
    setQuery("");
    onSelect(id);
  };
  const back = () => {
    const id = trail.at(-1);
    if (!id) return;
    setTrail((previous) => previous.slice(0, -1));
    setGroup(null);
    setFilter(null);
    onSelect(id);
  };
  const applicable = useMemo(() => filter ? neighbors.filter(({ link }) => link.type === filter) : neighbors, [neighbors, filter]);
  const index = group && group.id === center?.id ? group.index : 0;
  const current = useMemo(() => applicable.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE), [applicable, index]);
  const previous = byId.get(trail.at(-1) ?? "");
  const incoming = previous && neighbors.find(({ node }) => node.id === previous.id)?.link;
  const open = (node: MapNode) => node.kind === "note" ? onOpenNote(node.id.slice(5)) : onOpenItem(node.id);
  const picker = (
    <form role="search" className="rf-float-search" onSubmit={(event) => {
      event.preventDefault();
      if (matches[0]) select(matches[0].id);
    }}>
      <Search size={16} aria-hidden />
      <input aria-label="지도에서 시작할 자료 찾기" placeholder="시작할 자료 찾기" value={query}
        onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} />
      {query && <button type="button" aria-label="검색어 지우기" onClick={() => setQuery("")}><X size={15} /></button>}
      {query.trim() && <ul aria-label="지도 검색 결과">
        {matches.map((node) => <li key={node.id}><button type="button" onClick={() => select(node.id)}>
          <span>{node.title}</span><small>{kindName(node.kind)}</small>
        </button></li>)}
        {!matches.length && <li className="rf-float-no-results">찾은 자료가 없어요.</li>}
      </ul>}
    </form>
  );
  return (
    <section className="rf-float-map" data-dark={dark || undefined} aria-label="3D 자료 지도">
      <header className="rf-float-top">
        <div className="rf-float-heading"><Orbit size={21} aria-hidden /><h1>3D 자료 지도</h1></div>
        {center && picker}
      </header>
      {error ? <p role="alert">자료 지도를 불러오지 못했어요. <button onClick={retry}>다시 시도</button></p>
        : !map ? <p role="status">자료 지도를 불러오는 중…</p>
        : !map.nodes.length ? <p>지도에 표시할 자료가 아직 없어요.</p>
        : !center ? <section className="rf-graph-start" aria-label="출발 자료 선택">
          <div className="rf-graph-start-inner">
            <h2>어떤 자료에서 시작할까요?</h2>
            {focus && <p role="status">선택했던 자료를 찾을 수 없어요.</p>}
            {picker}
            <ul aria-label="추천 출발 자료">
              {starters.map((node) => <li key={node.id}>
                <button type="button" onClick={() => select(node.id)}>
                  <span><small>{kindName(node.kind)} · {node.where.label}</small><strong>{node.title}</strong></span>
                  <span className="rf-graph-start-links">연결 {new Set((links.get(node.id) ?? []).map((link) => link.a === node.id ? link.b : link.a)).size}개 <ArrowUpRight size={14} aria-hidden /></span>
                </button>
              </li>)}
            </ul>
          </div>
        </section>
        : <>
          <div className="rf-float-content">
            <div className="rf-float-stage" onContextMenu={(event) => { if (trail.length) { event.preventDefault(); back(); } }}>
              <GraphScene center={center} branches={current} paused={paused} reset={reset} onSelect={select} />
              <div className="rf-graph-tools">
                <button type="button" aria-label="시점 초기화" title="시점 초기화" onClick={() => setReset((n) => n + 1)}><RotateCcw size={16} /></button>
                <button type="button" aria-pressed={paused} aria-label={paused ? "움직임 재개" : "움직임 멈추기"} title={paused ? "움직임 재개" : "움직임 멈추기"}
                  onClick={() => setPaused((value) => !value)}>{paused ? <Play size={16} /> : <Pause size={16} />}</button>
              </div>
              <div className="rf-graph-guide">드래그해 회전 · 휠로 확대</div>
            </div>
            <aside className="rf-graph-inspector" aria-label="중심 자료 미리보기">
              <div className="rf-graph-inspector-top">
                {previous && <button type="button" className="rf-graph-back" onClick={back} title={previous.title}><ArrowLeft size={15} /> 이전 자료</button>}
                <small>{kindName(center.kind)} · {center.where.label}</small>
                <h2>{center.title}</h2>
                {incoming && previous && <p className="rf-graph-incoming" style={{ borderColor: graphColors[incoming.type] }}>
                  {previous.title}에서 이동 · {graphRelation(incoming, previous.id)}
                </p>}
                {center.where.detail && <p className="rf-graph-place">{center.where.detail}</p>}
                {center.preview && <blockquote>{center.preview}</blockquote>}
                <button type="button" className="rf-float-open" onClick={() => open(center)}>
                  {center.kind === "note" ? "메모 열기" : "원문 열기"}<ArrowUpRight size={16} />
                </button>
              </div>
              <div className="rf-graph-filters">
                <h3>{neighbors.length ? `관련 자료 ${neighbors.length}개` : "연결된 자료 없음"}</h3>
                {neighbors.length > 0 && <div className="rf-graph-filter-buttons" role="group" aria-label="연결 종류">
                  <button type="button" aria-pressed={filter === null} onClick={() => { setFilter(null); setGroup(null); }}>전체</button>
                  {kinds.filter(([type]) => neighbors.some(({ link }) => link.type === type)).map(([type, name]) => (
                    <button key={type} type="button" aria-pressed={filter === type} onClick={() => { setFilter(type); setGroup(null); }}>
                      <i aria-hidden="true" style={{ background: graphColors[type] }} />{name}
                    </button>
                  ))}
                </div>}
                {applicable.length > PAGE_SIZE && <button type="button" className="rf-chip-btn" aria-label="다음 관련 자료"
                  onClick={() => setGroup({ id: center.id, index: (index + 1) % Math.ceil(applicable.length / PAGE_SIZE) })}>
                  다음 연결 · {index + 1}/{Math.ceil(applicable.length / PAGE_SIZE)}
                </button>}
              </div>
            </aside>
          </div>
        </>}
    </section>
  );
}
