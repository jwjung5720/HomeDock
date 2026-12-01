import { ArrowLeft, ArrowUpRight, Orbit, Search, X } from "lucide-react";
import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import type { MapLink, MapNode } from "../../shared/types.ts";
import { kindName, mapConnections, strength } from "./mapShared.ts";
import { useMap } from "./useMap.ts";
import { useDark } from "./ui.tsx";
import "./floatingMap.css";

const slots = [
  [-29, -24, 12], [0, -34, 34], [29, -24, 18],
  [29, 24, 32], [0, 34, 18], [-29, 24, 25],
] as const;
const slotOrder = [[], [2], [0, 3], [0, 2, 4], [0, 2, 3, 5], [0, 1, 2, 3, 5], [0, 1, 2, 3, 4, 5]];
const reason = (link: MapLink) => link.type === "evidence" ? "인용으로 연결" : link.type === "same" ? "같은 원본" : "본문이 비슷함";

export default function FloatingMap({ focus, onSelect, onOpenItem, onOpenNote }: {
  focus: string | null; onSelect: (id: string) => void;
  onOpenItem: (id: string) => void; onOpenNote: (id: string) => void;
}) {
  const { map, error, retry } = useMap();
  const dark = useDark();
  const [query, setQuery] = useState("");
  const [trail, setTrail] = useState<string[]>([]);
  const [group, setGroup] = useState<{ id: string; index: number } | null>(null);
  const { byId, links, initial } = useMemo(() => {
    if (!map) return { byId: new Map<string, MapNode>(), links: new Map<string, MapLink[]>(), initial: null };
    const byId = new Map(map.nodes.map((node) => [node.id, node]));
    const links = mapConnections(map);
    const initial = [...map.nodes].sort((a, b) =>
      Number(links.has(b.id)) - Number(links.has(a.id)) || b.date.localeCompare(a.date))[0] ?? null;
    return { byId, links, initial };
  }, [map]);
  const center = (focus && byId.get(focus)) || initial;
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
    setQuery("");
    onSelect(id);
  };
  const back = () => {
    const id = trail.at(-1);
    if (!id) return;
    setTrail((previous) => previous.slice(0, -1));
    setGroup(null);
    onSelect(id);
  };
  const tilt = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { currentTarget: scene, clientX, clientY } = event;
    const bounds = scene.getBoundingClientRect();
    scene.style.setProperty("--tilt-x", `${(0.5 - (clientY - bounds.top) / bounds.height) * 13}deg`);
    scene.style.setProperty("--tilt-y", `${((clientX - bounds.left) / bounds.width - 0.5) * 17}deg`);
  };

  const index = group && group.id === center?.id ? group.index : 0;
  const start = index * slots.length;
  const current = neighbors.slice(start, start + slots.length);
  const positions = slotOrder[current.length].map((slot) => slots[slot]);
  return (
    <section className="rf-float-map" data-dark={dark || undefined} aria-label="3D 자료 지도">
      <header className="rf-float-top">
        <div className="rf-float-heading"><Orbit size={21} aria-hidden /><h1>3D 자료 지도</h1></div>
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
      </header>
      {error ? <p role="alert">자료 지도를 불러오지 못했어요. <button onClick={retry}>다시 시도</button></p>
        : !map ? <p role="status">자료 지도를 불러오는 중…</p>
        : !center ? <p>지도에 표시할 자료가 아직 없어요.</p>
        : <>
          <div className="rf-float-stage" onPointerMove={tilt} onPointerLeave={(event) => {
            event.currentTarget.style.removeProperty("--tilt-x");
            event.currentTarget.style.removeProperty("--tilt-y");
          }} onContextMenu={(event) => { if (trail.length) { event.preventDefault(); back(); } }}>
            <div className="rf-float-world" key={`${center.id}:${index}`}>
              <svg className="rf-float-ties" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {current.map(({ node, link }, i) => {
                  const [x, y] = positions[i];
                  return <line key={node.id} x1={50} y1={50} x2={50 + x} y2={50 + y} pathLength={1}
                    className={link.type === "evidence" ? "rf-float-evidence" : undefined} style={{ animationDelay: `${i * 35}ms` }} />;
                })}
              </svg>
              <div className="rf-float-core">
                <small>{kindName(center.kind)} · 중심 자료</small>
                <strong title={center.title}>{center.title}</strong>
                <span>{neighbors.length ? `관련 자료 ${neighbors.length}개` : "연결된 자료 없음"}</span>
              </div>
              {current.map(({ node, link }, i) => {
                const [x, y, z] = positions[i];
                const position = { "--x": `${x}cqw`, "--y": `${y}cqh`, "--z": `${z}px`, "--delay": `${i * 35}ms`, "--drift": `${-i * 1.1}s` } as CSSProperties;
                return <div key={node.id} className="rf-float-node" style={position}>
                  <button type="button" className="rf-float-card" aria-label={`${node.title} 중심으로 보기`} onClick={() => select(node.id)}>
                    <small>{kindName(node.kind)}</small><strong title={node.title}>{node.title}</strong><span>{reason(link)}</span>
                  </button>
                </div>;
              })}
            </div>
          </div>
          <footer className="rf-float-bottom">
            <button type="button" className="rf-chip-btn" disabled={!trail.length} onClick={back}><ArrowLeft size={16} /> 이전 자료</button>
            {neighbors.length > slots.length && <button type="button" className="rf-chip-btn" aria-label="다음 관련 자료"
              onClick={() => setGroup({ id: center.id, index: (index + 1) % Math.ceil(neighbors.length / slots.length) })}>
              관련 자료 {index + 1}/{Math.ceil(neighbors.length / slots.length)}
            </button>}
            <button type="button" className="rf-float-open" onClick={() => center.kind === "note" ? onOpenNote(center.id.slice(5)) : onOpenItem(center.id)}>{center.kind === "note" ? "메모 열기" : "원문 열기"}<ArrowUpRight size={16} /></button>
          </footer>
        </>}
    </section>
  );
}
