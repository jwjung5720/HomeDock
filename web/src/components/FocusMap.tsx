// The "자료 지도": start from one item and see what it is connected to (Connected Papers / local graph style),
// rather than one big graph of everything (which stops being readable as the collection grows).
import { useEffect, useMemo, useRef, useState } from "react";
import type { Kind, MapData, MapLink, MapNode } from "../../shared/types.ts";
import { mapApi } from "../api.ts";
import { KIND } from "./ui.tsx";

export type NodeKind = Kind | "note";
export const KIND_COLOR: Record<NodeKind, string> = {
  pdf: "#c4443f",
  image: "#d9730d",
  text: "#448361",
  link: "#9065b0",
  file: "#8a8884",
  note: "hsl(var(--primary))",
};
export const kindName = (k: NodeKind) => (k === "note" ? "메모" : KIND[k].label);

export interface Edge {
  id: string;
  type: MapLink["type"];
  score: number;
}
export interface MapIndex {
  byId: Map<string, MapNode>;
  adj: Map<string, Edge[]>;
}
export function indexMap(data: MapData): MapIndex {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const adj = new Map<string, Edge[]>();
  const add = (from: string, e: Edge) => {
    if (!byId.has(from) || !byId.has(e.id)) return;
    const list = adj.get(from) ?? [];
    list.push(e);
    adj.set(from, list);
  };
  for (const l of data.links) {
    add(l.a, { id: l.b, type: l.type, score: l.score });
    add(l.b, { id: l.a, type: l.type, score: l.score });
  }
  return { byId, adj };
}

/** How strongly two things are tied, 0..1: the same file, then a memo citing it, then text similarity. */
export const strength = (e: Edge) => (e.type === "same" ? 1 : e.type === "evidence" ? 0.9 : Math.max(0, Math.min(1, e.score)));
/** Why two things are joined, in one short line. */
export const why = (e: Edge) => (e.type === "same" ? "같은 파일" : e.type === "evidence" ? "메모가 근거로 걸었어요" : `${Math.round(e.score * 100)}% 비슷한 글`);

/** The strongest direct connections of one item (one entry per neighbour, strongest tie kept). */
export function neighborhood(ix: MapIndex, focus: string, limit = 20): { node: MapNode; edge: Edge }[] {
  const best = new Map<string, Edge>();
  for (const e of ix.adj.get(focus) ?? []) {
    const had = best.get(e.id);
    if (!had || strength(e) > strength(had)) best.set(e.id, e);
  }
  return [...best.values()]
    .sort((a, b) => strength(b) - strength(a))
    .slice(0, limit)
    .map((edge) => ({ node: ix.byId.get(edge.id)!, edge }));
}

// the map changes slowly: one request shared by the map page and the small maps in the viewer
let cached: { at: number; p: Promise<MapData> } | null = null;
export function useMapData() {
  const [data, setData] = useState<MapData | null>(null);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    if (!cached || Date.now() - cached.at > 30_000) cached = { at: Date.now(), p: mapApi() };
    const mine = cached;
    mine.p.then(
      (d) => live && setData(d),
      () => {
        if (cached === mine) cached = null;
        if (live) setError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [tick]);
  return { data, error, retry: () => (setError(false), setTick((t) => t + 1)) };
}

type Pt = { x: number; y: number };
export type Layout = "near" | "time";

const day = (iso: string) => Math.floor(Date.parse(iso) / 864e5);
const md = (d: number) => {
  const t = new Date(d * 864e5);
  return `${t.getMonth() + 1}월 ${t.getDate()}일`;
};

/** Where each node goes: the focus in the middle (or at its date), stronger ties closer. */
function place(focus: MapNode, ring: { node: MapNode; edge: Edge }[], layout: Layout, W: number, H: number) {
  const pos = new Map<string, Pt>();
  const cx = W / 2;
  const cy = H / 2;
  let axis: { from: number; to: number; x0: number; x1: number; even: boolean } | null = null;
  if (layout === "near") {
    pos.set(focus.id, { x: cx, y: cy });
    const rMin = Math.min(W, H) * 0.2;
    const rMax = Math.min(W * 0.46, H * 0.44);
    const n = ring.length;
    ring.forEach(({ node, edge }, i) => {
      // even angles, strongest first; radius by strength so near = alike
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(n, 1) + (n > 8 && i % 2 ? Math.PI / n : 0);
      const r = rMin + (1 - strength(edge)) * (rMax - rMin) + (n > 10 && i % 2 ? (rMax - rMin) * 0.18 : 0);
      pos.set(node.id, { x: cx + Math.cos(a) * Math.min(r, rMax) * (W / H > 1.4 ? 1.35 : 1), y: cy + Math.sin(a) * Math.min(r, rMax) });
    });
  } else {
    const all = [focus, ...ring.map((r) => r.node)];
    const days = all.map((n) => day(n.date));
    const from = Math.min(...days);
    const to = Math.max(...days);
    const x0 = W * 0.08;
    const x1 = W * 0.92;
    const even = to - from < 1; // all on one day: spread evenly instead of piling up
    const order = [...all].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const xOf = (n: MapNode) => (even ? x0 + ((order.indexOf(n) + 0.5) / order.length) * (x1 - x0) : x0 + ((day(n.date) - from) / (to - from)) * (x1 - x0));
    axis = { from, to, x0, x1, even };
    pos.set(focus.id, { x: xOf(focus), y: cy - H * 0.06 });
    ring.forEach(({ node, edge }, i) => {
      const side = i % 2 ? 1 : -1;
      const off = H * 0.12 + (1 - strength(edge)) * H * 0.26 + ((i >> 1) % 2) * H * 0.04;
      pos.set(node.id, { x: xOf(node), y: cy - H * 0.06 + side * off });
    });
  }
  return { pos, axis };
}

/** Move the dots smoothly to their new places when the focus or layout changes. */
function useTween(target: Map<string, Pt>, ms = 320) {
  const [cur, setCur] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = performance.now();
    const base = new Map(from.current);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = target;
      setCur(target);
      return;
    }
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - (1 - k) ** 3;
      const next = new Map<string, Pt>();
      for (const [id, p] of target) {
        const a = base.get(id) ?? p;
        next.set(id, { x: a.x + (p.x - a.x) * e, y: a.y + (p.y - a.y) * e });
      }
      from.current = next;
      setCur(next);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return cur;
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/**
 * The focus graph itself (SVG). Clicking a dot refocuses on it; clicking the middle dot opens it.
 * `hover` is shared with the list beside it, so pointing at either lights up the same item.
 */
export function FocusGraph({
  ix,
  focus,
  limit = 20,
  layout = "near",
  compact = false,
  hover,
  setHover,
  onPick,
  onOpenFocus,
}: {
  ix: MapIndex;
  focus: string;
  limit?: number;
  layout?: Layout;
  compact?: boolean;
  hover: string | null;
  setHover: (id: string | null) => void;
  onPick: (id: string) => void;
  onOpenFocus?: () => void;
}) {
  // draw at the real width, so 13px text is 13px on screen
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(compact ? 340 : 900);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = width;
  const H = compact ? 220 : Math.round(Math.min(620, Math.max(360, width * 0.62)));
  const center = ix.byId.get(focus);
  const ring = useMemo(() => (center ? neighborhood(ix, focus, limit) : []), [ix, focus, limit, center]);
  const { pos: target, axis } = useMemo(() => (center ? place(center, ring, layout, W, H) : { pos: new Map<string, Pt>(), axis: null }), [center, ring, layout, W, H]);
  const pos = useTween(target);
  if (!center) return <div ref={box} />;
  const shown = new Set([focus, ...ring.map((r) => r.node.id)]);
  // ties among the neighbours themselves, drawn faintly
  const side: { a: string; b: string; e: Edge }[] = [];
  for (const { node } of ring)
    for (const e of ix.adj.get(node.id) ?? []) if (e.id !== focus && shown.has(e.id) && node.id < e.id) side.push({ a: node.id, b: e.id, e });
  const lit = hover ? new Set([hover, ...(ix.adj.get(hover) ?? []).map((e) => e.id)]) : null;
  const dim = (id: string) => (lit && !lit.has(id) && id !== focus ? 0.18 : 1);
  const deg = (id: string) => new Set((ix.adj.get(id) ?? []).map((e) => e.id)).size;
  const radius = (id: string) => (id === focus ? (compact ? 9 : 13) : (compact ? 4 : 5) + Math.min(compact ? 3 : 6, Math.sqrt(deg(id)) * (compact ? 1 : 1.6)));
  const stroke = (e: Edge) =>
    e.type === "evidence"
      ? { stroke: "hsl(var(--primary))", strokeWidth: 2 }
      : e.type === "same"
        ? { stroke: "hsl(var(--muted-foreground))", strokeWidth: 2.2 }
        : { stroke: "hsl(var(--muted-foreground))", strokeWidth: 1 + e.score * 1.6, strokeDasharray: "5 4", strokeOpacity: 0.35 + e.score * 0.5 };
  const label = (n: MapNode) => cut(n.title, compact ? 12 : n.id === focus ? (W < 500 ? 16 : 34) : W < 500 ? 10 : 22);
  const P = (id: string) => pos.get(id) ?? target.get(id)!;
  const hoverEdge = hover && hover !== focus ? ring.find((r) => r.node.id === hover)?.edge : null;
  return (
    <div ref={box}>
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block h-auto w-full select-none" role="group" aria-label={`${center.title}과 이어진 자료 ${ring.length}개`} onMouseLeave={() => setHover(null)}>
      {axis && !compact && (
        <g className="text-muted-foreground" fill="currentColor" fontSize="12">
          <line x1={axis.x0} x2={axis.x1} y1={H - 28} y2={H - 28} stroke="currentColor" strokeOpacity=".25" />
          {axis.even ? (
            <text x={W / 2} y={H - 10} textAnchor="middle">모두 {md(axis.from)} — 같은 날이라 넣은 순서대로 펼쳤어요</text>
          ) : (
            <>
              <text x={axis.x0} y={H - 10}>{md(axis.from)}</text>
              <text x={axis.x1} y={H - 10} textAnchor="end">{md(axis.to)}</text>
              <text x={W / 2} y={H - 10} textAnchor="middle">← 예전 · 넣은 날/고친 날 · 최근 →</text>
            </>
          )}
        </g>
      )}
      {side.map(({ a, b, e }) => (
        <line key={a + b} x1={P(a).x} y1={P(a).y} x2={P(b).x} y2={P(b).y} {...stroke(e)} opacity={lit ? (lit.has(a) && lit.has(b) ? 0.6 : 0.06) : 0.22} />
      ))}
      {ring.map(({ node, edge }) => (
        <line key={node.id} x1={P(focus).x} y1={P(focus).y} x2={P(node.id).x} y2={P(node.id).y} {...stroke(edge)} opacity={dim(node.id) === 1 ? 1 : 0.12} />
      ))}
      {[...ring.map((r) => r.node), center].map((n) => {
        const p = P(n.id);
        const r = radius(n.id);
        const right = n.id === focus || p.x >= W / 2 || compact;
        const isFocus = n.id === focus;
        const e = ring.find((x) => x.node.id === n.id)?.edge;
        return (
          <g
            key={n.id}
            transform={`translate(${p.x} ${p.y})`}
            opacity={dim(n.id)}
            role="button"
            tabIndex={0}
            aria-label={isFocus ? `${n.title} · 가운데 자료 · 열기` : `${n.title} · ${kindName(n.kind)} · ${e ? why(e) : ""} · 가운데로`}
            className="cursor-pointer outline-none [&:focus-visible>circle:first-child]:stroke-[hsl(var(--primary))] [&:focus-visible>circle:first-child]:[stroke-width:3px]"
            onMouseEnter={() => setHover(n.id)}
            onFocus={() => setHover(n.id)}
            onBlur={() => setHover(null)}
            onClick={() => (isFocus ? onOpenFocus?.() : onPick(n.id))}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                if (isFocus) onOpenFocus?.();
                else onPick(n.id);
              }
            }}
          >
            <circle r={r + 6} fill="transparent" stroke="transparent" />
            {isFocus && <circle r={r + 5} fill={KIND_COLOR[n.kind]} opacity=".15" />}
            <circle r={r} fill={KIND_COLOR[n.kind]} stroke="hsl(var(--background))" strokeWidth="1.5" />
            <text
              x={compact ? 0 : right ? r + 6 : -(r + 6)}
              y={compact ? r + 12 : 4}
              textAnchor={compact ? "middle" : right ? "start" : "end"}
              fontSize={compact ? 10 : isFocus ? 15 : 13}
              fontWeight={isFocus ? 700 : 400}
              fill="hsl(var(--foreground))"
              stroke="hsl(var(--background))"
              strokeWidth="3"
              paintOrder="stroke"
            >
              {compact && !isFocus && hover !== n.id ? cut(n.title, 8) : label(n)}
            </text>
          </g>
        );
      })}
      {hoverEdge && !compact && (
        <text x={P(hover!).x} y={P(hover!).y - radius(hover!) - 10} textAnchor="middle" fontSize="12" fill="hsl(var(--muted-foreground))" stroke="hsl(var(--background))" strokeWidth="3" paintOrder="stroke">
          {why(hoverEdge)}
        </text>
      )}
    </svg>
    </div>
  );
}

/** A small map of what one item is tied to, for the viewer's info panel. Any dot opens the big map there. */
export function MiniMap({ id, onMap }: { id: string; onMap: (id: string) => void }) {
  const { data } = useMapData();
  const ix = useMemo(() => (data ? indexMap(data) : null), [data]);
  const [hover, setHover] = useState<string | null>(null);
  if (!ix || !ix.byId.has(id) || !(ix.adj.get(id) ?? []).length) return null;
  return (
    <section aria-label="주변 지도">
      <div className="mb-1.5 flex items-center text-xs font-medium text-muted-foreground">
        주변 지도
        <button onClick={() => onMap(id)} className="ml-auto rounded px-1 hover:bg-accent hover:text-foreground">크게 보기</button>
      </div>
      <div className="rounded border border-border">
        <FocusGraph ix={ix} focus={id} limit={8} compact hover={hover} setHover={setHover} onPick={onMap} onOpenFocus={() => onMap(id)} />
      </div>
    </section>
  );
}
