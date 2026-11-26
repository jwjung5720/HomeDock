import { ChevronRight, ExternalLink, GitCompareArrows, Loader2, NotebookPen, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MapNode, OpenedItem } from "../../shared/types.ts";
import { todosApi } from "../api.ts";
import { FocusGraph, indexMap, KIND_COLOR, kindName, neighborhood, useMapData, why, type Layout, type MapIndex } from "./FocusMap.tsx";
import { fmtDate } from "./ui.tsx";

const LIMIT = 20;
const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, "");

/** 자료 지도: pick an item, see its strongest connections, follow them. */
export default function MapPage({
  focus,
  setFocus,
  onOpen,
  onOpenNote,
  onCompare,
}: {
  focus: string | null;
  setFocus: (id: string | null) => void;
  onOpen: (id: string) => void;
  onOpenNote: (id: string) => void;
  onCompare: (a: string, b: string) => void;
}) {
  const { data, error, retry } = useMapData();
  const ix = useMemo(() => (data ? indexMap(data) : null), [data]);
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return localStorage.getItem("refind-map-layout") === "time" ? "time" : "near";
    } catch {
      return "near";
    }
  });
  const pickLayout = (l: Layout) => {
    setLayout(l);
    try {
      localStorage.setItem("refind-map-layout", l);
    } catch {}
  };
  const [trail, setTrail] = useState<string[]>(() => (focus ? [focus] : []));
  const [hover, setHover] = useState<string | null>(null);
  const [overview, setOverview] = useState(false);
  // a focus set from outside (viewer "지도에서 보기", a search result) starts a new trail
  useEffect(() => {
    if (focus && trail[trail.length - 1] !== focus) setTrail([focus]);
    if (!focus) setTrail([]);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (id: string) => {
    setHover(null);
    setOverview(false);
    const at = trail.indexOf(id);
    setTrail(at >= 0 ? trail.slice(0, at + 1) : [...trail, id].slice(-8));
    setFocus(id);
  };
  const open = (n: MapNode) => (n.kind === "note" ? onOpenNote(n.id.slice(5)) : onOpen(n.id));
  const center = focus && ix ? ix.byId.get(focus) : null;

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-10 pt-8 sm:px-12 sm:pt-12">
      <p className="text-sm text-muted-foreground">도구</p>
      <header className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">자료 지도</h1>
        {data && <span className="text-sm text-muted-foreground">자료 {data.nodes.filter((n) => n.kind !== "note").length}개 · 메모 {data.nodes.filter((n) => n.kind === "note").length}개 · 연결 {data.links.length}개</span>}
        {ix && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {center && !overview && (
              <div role="radiogroup" aria-label="배치" className="flex rounded bg-muted p-0.5 text-sm">
                {([["near", "가까운 정도"], ["time", "시간순"]] as const).map(([l, label]) => (
                  <button key={l} role="radio" aria-checked={layout === l} onClick={() => pickLayout(l)} className={`h-7 rounded-sm px-2.5 ${layout === l ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => setOverview((o) => !o)} aria-pressed={overview} className={`h-8 rounded px-2.5 text-sm ${overview ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
              전체 보기
            </button>
          </div>
        )}
      </header>

      {error && (
        <p role="alert" className="mt-6 text-sm text-bad">
          자료 지도를 불러오지 못했어요.{" "}
          <button className="font-medium underline underline-offset-4" onClick={retry}>다시 시도</button>
        </p>
      )}
      {!ix && !error && <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />자료 지도를 불러오는 중…</p>}

      {ix && (
        <>
          <Finder ix={ix} onPick={go} big={!center && !overview} />
          {center && !overview && trail.length > 1 && (
            <nav aria-label="지나온 길" className="mt-3 flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
              {trail.map((id, i) => {
                const n = ix.byId.get(id);
                if (!n) return null;
                const last = i === trail.length - 1;
                return (
                  <span key={id + i} className="inline-flex min-w-0 items-center gap-1">
                    {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                    {last ? <span className="max-w-[16rem] truncate font-medium text-foreground">{n.title}</span> : <button onClick={() => go(id)} className="max-w-[12rem] truncate rounded px-1 hover:bg-accent hover:text-foreground">{n.title}</button>}
                  </span>
                );
              })}
            </nav>
          )}
          {overview ? (
            <Overview ix={ix} onPick={go} />
          ) : center ? (
            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0 rounded-lg border border-border">
                {neighborhood(ix, center.id, LIMIT).length ? (
                  <FocusGraph ix={ix} focus={center.id} limit={LIMIT} layout={layout} hover={hover} setHover={setHover} onPick={go} onOpenFocus={() => open(center)} />
                ) : (
                  <p className="p-10 text-center text-sm text-muted-foreground">이 자료는 아직 이어진 자료가 없어요. 비슷한 글이 생기거나 메모에 근거로 걸면 여기에 나타나요.</p>
                )}
                <Legend />
              </div>
              <Panel ix={ix} node={center} hover={hover} setHover={setHover} onPick={go} onOpen={open} onCompare={(b) => onCompare(center.id, b)} />
            </div>
          ) : (
            <Start ix={ix} onPick={go} />
          )}
        </>
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-xs text-muted-foreground">
      {(["pdf", "image", "text", "link", "note"] as const).map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[k] }} />
          {kindName(k)}
        </span>
      ))}
      <span className="ml-auto inline-flex items-center gap-1.5"><svg width="22" height="6" aria-hidden><line x1="0" y1="3" x2="22" y2="3" stroke="currentColor" strokeWidth="2" /></svg>같은 파일</span>
      <span className="inline-flex items-center gap-1.5"><svg width="22" height="6" aria-hidden><line x1="0" y1="3" x2="22" y2="3" stroke="currentColor" strokeWidth="1.6" strokeDasharray="5 4" /></svg>비슷한 글</span>
      <span className="inline-flex items-center gap-1.5"><svg width="22" height="6" aria-hidden><line x1="0" y1="3" x2="22" y2="3" stroke="hsl(var(--primary))" strokeWidth="2" /></svg>메모 근거</span>
      <span>· 점을 누르면 그 자료가 가운데로, 가운데 점을 누르면 열려요</span>
    </div>
  );
}

/** Find a starting item by name (titles only, on the client). */
function Finder({ ix, onPick, big }: { ix: MapIndex; onPick: (id: string) => void; big: boolean }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const hits = useMemo(() => {
    const k = norm(q);
    if (!k) return [];
    return [...ix.byId.values()].filter((n) => norm(n.title).includes(k)).slice(0, 8);
  }, [ix, q]);
  const pick = (id: string) => {
    setQ("");
    onPick(id);
  };
  return (
    <div className={`relative ${big ? "mt-8 max-w-2xl" : "mt-5 max-w-md"}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input
        value={q}
        onChange={(e) => (setQ(e.target.value), setActive(0))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(a + 1, hits.length - 1)));
          if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
          if (e.key === "Enter" && hits[active]) (e.preventDefault(), pick(hits[active].id));
          if (e.key === "Escape") setQ("");
        }}
        placeholder={big ? "어떤 자료에서 시작할까요? 이름으로 찾기" : "다른 자료에서 시작하기"}
        aria-label="지도에서 자료 찾기"
        role="combobox"
        aria-expanded={hits.length > 0}
        aria-controls="map-finder"
        className={`w-full rounded border border-border bg-background pl-9 pr-9 outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/20 ${big ? "h-11 text-base" : "h-9 text-sm"}`}
      />
      {q && (
        <button onClick={() => setQ("")} aria-label="찾기 지우기" className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-accent">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      {q && (
        <ul id="map-finder" role="listbox" className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-border bg-background p-1 shadow-xl">
          {!hits.length && <li className="px-3 py-2 text-sm text-muted-foreground">이름에 “{q}”가 들어간 자료가 없어요</li>}
          {hits.map((n, i) => (
            <li key={n.id} role="option" aria-selected={i === active}>
              <button onMouseEnter={() => setActive(i)} onClick={() => pick(n.id)} className={`flex w-full min-w-0 items-center gap-2.5 rounded px-2.5 py-1.5 text-left text-sm ${i === active ? "bg-accent" : ""}`}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KIND_COLOR[n.kind] }} />
                <span className="truncate">{n.title}</span>
                <span className="ml-auto shrink-0 truncate text-xs text-muted-foreground">{n.kind === "note" ? "메모" : n.where.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** No focus yet: recently opened items and the most connected ones as starting points. */
function Start({ ix, onPick }: { ix: MapIndex; onPick: (id: string) => void }) {
  const [recent, setRecent] = useState<OpenedItem[] | null>(null);
  useEffect(() => void todosApi.recent().then(setRecent, () => setRecent([])), []);
  const hubs = useMemo(
    () =>
      [...ix.byId.values()]
        .map((n) => ({ n, d: new Set((ix.adj.get(n.id) ?? []).map((e) => e.id)).size }))
        .filter((x) => x.d > 0)
        .sort((a, b) => b.d - a.d)
        .slice(0, 8),
    [ix],
  );
  const rec = (recent ?? []).map((o) => ix.byId.get(o.itemId)).filter((n): n is MapNode => !!n).slice(0, 8);
  const row = (n: MapNode, extra: string) => (
    <li key={n.id}>
      <button onClick={() => onPick(n.id)} className="flex w-full min-w-0 items-center gap-3 rounded px-2 py-2 text-left hover:bg-accent">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KIND_COLOR[n.kind] }} />
        <span className="min-w-0 flex-1 truncate text-base">{n.title}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{extra}</span>
      </button>
    </li>
  );
  return (
    <div className="mt-10 grid gap-10 lg:grid-cols-2">
      <section aria-labelledby="map-recent" className="min-w-0">
        <h2 id="map-recent" className="border-b border-border pb-2 text-xl font-semibold tracking-tight">최근에 연 자료에서 시작</h2>
        {recent === null && <p className="mt-3 text-sm text-muted-foreground">불러오는 중…</p>}
        {recent && !rec.length && <p className="mt-3 text-sm text-muted-foreground">최근에 연 자료가 없어요.</p>}
        <ul className="mt-1">{rec.map((n) => row(n, `이어진 것 ${new Set((ix.adj.get(n.id) ?? []).map((e) => e.id)).size}`))}</ul>
      </section>
      <section aria-labelledby="map-hubs" className="min-w-0">
        <h2 id="map-hubs" className="border-b border-border pb-2 text-xl font-semibold tracking-tight">많이 이어진 자료</h2>
        {!hubs.length && <p className="mt-3 text-sm text-muted-foreground">아직 이어진 자료가 없어요.</p>}
        <ul className="mt-1">{hubs.map(({ n, d }) => row(n, `이어진 것 ${d}`))}</ul>
      </section>
    </div>
  );
}

/** The selected item and everything it is tied to, with why. */
function Panel({ ix, node, hover, setHover, onPick, onOpen, onCompare }: { ix: MapIndex; node: MapNode; hover: string | null; setHover: (id: string | null) => void; onPick: (id: string) => void; onOpen: (n: MapNode) => void; onCompare: (b: string) => void }) {
  const ring = neighborhood(ix, node.id, 200);
  return (
    <aside aria-label="가운데 자료" className="min-w-0 rounded-lg border border-border p-4">
      <h2 className="break-keep text-xl font-bold leading-snug [overflow-wrap:anywhere]">{node.title}</h2>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[node.kind] }} />{kindName(node.kind)}</span>
        {node.kind !== "note" && <span className="truncate">· {node.where.label}</span>}
        <span>· {fmtDate(node.date)}</span>
      </p>
      <button onClick={() => onOpen(node)} className="mt-3 inline-flex h-8 items-center gap-1.5 rounded bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90">
        {node.kind === "note" ? <NotebookPen className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}
        {node.kind === "note" ? "메모 열기" : "원문 열기"}
      </button>
      <h3 className="mt-5 border-b border-border pb-1.5 text-sm font-semibold text-muted-foreground">이어진 것 {ring.length}{ring.length > LIMIT ? ` · 지도에는 가까운 ${LIMIT}개` : ""}</h3>
      {!ring.length && <p className="mt-2 text-sm text-muted-foreground">아직 없어요.</p>}
      <ul className="scroll-thin -mx-2 mt-1 max-h-[420px] overflow-auto">
        {ring.map(({ node: n, edge }) => (
          <li key={n.id} className={`group flex items-center gap-1 rounded ${hover === n.id ? "bg-accent" : ""}`} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}>
            <button onClick={() => onPick(n.id)} title="가운데로" className="flex min-w-0 flex-1 items-start gap-2.5 px-2 py-1.5 text-left">
              <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KIND_COLOR[n.kind] }} />
              <span className="min-w-0">
                <span className="block truncate text-sm">{n.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{why(edge)}{n.kind !== "note" ? ` · ${n.where.label}` : ""}</span>
              </span>
            </button>
            {edge.type === "similar" && node.kind !== "note" && (
              <button onClick={() => onCompare(n.id)} title="어떤 문단이 비슷한지 보기" aria-label={`${n.title}와 비교`} className="mr-1 grid h-7 w-7 shrink-0 place-items-center rounded text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus:opacity-100 group-hover:opacity-100">
                <GitCompareArrows className="h-4 w-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** Lay out one connected group with a small force simulation; returns local coordinates. */
function forceLayout(n: number, edges: [number, number, number][]) {
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // deterministic start on a spiral, so the picture does not jump between visits
    const a = i * 2.39996;
    const r = 30 * Math.sqrt(i + 1);
    x[i] = Math.cos(a) * r;
    y[i] = Math.sin(a) * r;
  }
  const k = 90; // wanted distance between linked dots, in px
  for (let it = 0; it < 300; it++) {
    const t = 20 * (1 - it / 300) + 0.5;
    const dx = new Float64Array(n);
    const dy = new Float64Array(n);
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const ux = x[i] - x[j];
        const uy = y[i] - y[j];
        const d2 = ux * ux + uy * uy + 0.01;
        const f = (k * k) / d2;
        dx[i] += ux * f; dy[i] += uy * f; dx[j] -= ux * f; dy[j] -= uy * f;
      }
    for (const [a, b, w] of edges) {
      const ux = x[a] - x[b];
      const uy = y[a] - y[b];
      const d = Math.sqrt(ux * ux + uy * uy) + 0.01;
      const f = (d / k) * (0.5 + w);
      dx[a] -= ux * f; dy[a] -= uy * f; dx[b] += ux * f; dy[b] += uy * f;
    }
    for (let i = 0; i < n; i++) {
      dx[i] -= x[i] * 0.03;
      dy[i] -= y[i] * 0.03;
      const m = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) + 0.01;
      x[i] += (dx[i] / m) * Math.min(m, t);
      y[i] += (dy[i] / m) * Math.min(m, t);
    }
  }
  return [...x].map((v, i) => ({ x: v, y: y[i] }));
}

/**
 * Everything with at least one tie: each connected group laid out on its own, then the groups set in rows,
 * biggest first (one force layout for all pushes small groups into the corners). A secondary view.
 */
function Overview({ ix, onPick }: { ix: MapIndex; onPick: (id: string) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const groups = useMemo(() => {
    const ids = [...ix.byId.keys()].filter((id) => (ix.adj.get(id) ?? []).length > 0).slice(0, 400);
    const inSet = new Set(ids);
    const seen = new Set<string>();
    const out: { ids: string[]; pts: { x: number; y: number }[]; w: number; h: number }[] = [];
    for (const start of ids) {
      if (seen.has(start)) continue;
      const comp: string[] = [];
      const stack = [start];
      seen.add(start);
      while (stack.length) {
        const id = stack.pop()!;
        comp.push(id);
        for (const e of ix.adj.get(id) ?? []) if (inSet.has(e.id) && !seen.has(e.id)) (seen.add(e.id), stack.push(e.id));
      }
      const at = new Map(comp.map((id, i) => [id, i]));
      const edges: [number, number, number][] = [];
      for (const id of comp) for (const e of ix.adj.get(id) ?? []) if (at.has(e.id) && id < e.id) edges.push([at.get(id)!, at.get(e.id)!, e.type === "similar" ? e.score : 1]);
      const pts = forceLayout(comp.length, edges);
      const minX = Math.min(...pts.map((p) => p.x)), minY = Math.min(...pts.map((p) => p.y));
      const norm = pts.map((p) => ({ x: p.x - minX, y: p.y - minY }));
      out.push({ ids: comp, pts: norm, w: Math.max(...norm.map((p) => p.x)), h: Math.max(...norm.map((p) => p.y)) });
    }
    return out.sort((a, b) => b.ids.length - a.ids.length);
  }, [ix]);
  // shelf packing: groups left to right, wrapping into rows; room on the right of each for its labels
  const pad = 24;
  const labelRoom = 150;
  const placed: { id: string; x: number; y: number }[] = [];
  let cx = pad, cy = pad, rowH = 0;
  for (const g of groups) {
    const gw = g.w + labelRoom;
    if (cx + gw > W - pad && cx > pad) (cx = pad, cy += rowH + 40, rowH = 0);
    g.ids.forEach((id, i) => placed.push({ id, x: cx + g.pts[i].x + 8, y: cy + g.pts[i].y + 8 }));
    cx += gw + 32;
    rowH = Math.max(rowH, g.h + 16);
  }
  const H = Math.max(240, cy + rowH + pad);
  const P = new Map(placed.map((p) => [p.id, p]));
  if (!placed.length) return <p className="mt-8 text-sm text-muted-foreground">아직 이어진 자료가 없어요.</p>;
  const deg = (id: string) => new Set((ix.adj.get(id) ?? []).map((e) => e.id)).size;
  const lines: [string, string][] = [];
  for (const { id } of placed) for (const e of ix.adj.get(id) ?? []) if (P.has(e.id) && id < e.id) lines.push([id, e.id]);
  const hi = hover ? new Set([hover, ...(ix.adj.get(hover) ?? []).map((e) => e.id)]) : null;
  const many = placed.length > 60;
  return (
    <div ref={box} className="mt-4 rounded-lg border border-border">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block h-auto w-full select-none" role="group" aria-label={`이어진 자료 전체 ${placed.length}개, 묶음 ${groups.length}개`} onMouseLeave={() => setHover(null)}>
        {lines.map(([a, b]) => (
          <line key={a + b} x1={P.get(a)!.x} y1={P.get(a)!.y} x2={P.get(b)!.x} y2={P.get(b)!.y} stroke="hsl(var(--muted-foreground))" strokeOpacity={hi ? (hi.has(a) && hi.has(b) ? 0.7 : 0.05) : 0.3} />
        ))}
        {placed.map(({ id, x, y }) => {
          const n = ix.byId.get(id)!;
          return (
            <g key={id} transform={`translate(${x} ${y})`} opacity={hi && !hi.has(id) ? 0.2 : 1} role="button" tabIndex={0} aria-label={`${n.title} · 여기서 시작`} className="cursor-pointer outline-none"
              onMouseEnter={() => setHover(id)} onFocus={() => setHover(id)} onClick={() => onPick(id)} onKeyDown={(e) => e.key === "Enter" && onPick(id)}>
              <circle r={10} fill="transparent" />
              <circle r={4 + Math.min(5, Math.sqrt(deg(id)) * 1.4)} fill={KIND_COLOR[n.kind]} stroke="hsl(var(--background))" strokeWidth="1.5" />
              {(!many || deg(id) >= 3 || hover === id) && (
                <text x="9" y="4" fontSize="12" fill="hsl(var(--foreground))" stroke="hsl(var(--background))" strokeWidth="3" paintOrder="stroke">{n.title.length > 18 ? n.title.slice(0, 17) + "…" : n.title}</text>
              )}
            </g>
          );
        })}
      </svg>
      <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">연결이 하나 이상인 자료 {placed.length}개 · 묶음 {groups.length}개{placed.length >= 400 ? " (최대 400개)" : ""} · 점을 누르면 그 자료에서 시작해요</p>
    </div>
  );
}
