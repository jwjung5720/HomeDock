import { ArrowUpRight, ChevronDown, List, Orbit, Search, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { MapData, MapLink } from "../../shared/types.ts";
import { mapApi } from "../api.ts";
import { KIND } from "./ui.tsx";

const Graph = lazy(() => import("./MapView.tsx"));
const PAGE_SIZE = 40;
const fold = (s: string) => s.normalize("NFC").toLocaleLowerCase();

export default function MapPage({ selected, onOpen, onCompare }: { selected: string | null; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void }) {
  const [map, setMap] = useState<MapData | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [mode, setMode] = useState<"list" | "graph">("list");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState(selected);
  useEffect(() => {
    let active = true;
    mapApi().then(
      (data) => { if (active) setMap(data); },
      (e: Error) => { if (active) setError(e.message); },
    );
    return () => { active = false; };
  }, [reload]);

  useEffect(() => {
    if (!selected) return;
    setMode("list");
    setExpanded(selected);
    setQuery("");
    setGroup("");
    setLimit(PAGE_SIZE);
  }, [selected]);

  const { nodes, connections } = useMemo(() => {
    const nodes = new Map(map?.nodes.map((node) => [node.id, node]));
    const connections = new Map<string, MapLink[]>();
    for (const link of map?.links ?? []) {
      for (const [id, otherId] of [[link.a, link.b], [link.b, link.a]]) {
        if (!nodes.has(otherId)) continue;
        const links = connections.get(id);
        if (links) links.push(link);
        else connections.set(id, [link]);
      }
    }
    return { nodes, connections };
  }, [map]);
  const visible = useMemo(() => {
    const terms = fold(query.trim()).split(/\s+/).filter(Boolean);
    return [...nodes.values()].filter((node) => {
      if (group && node.group !== group) return false;
      const haystack = fold([node.title, node.group, node.where.detail].join(" "));
      return terms.every((term) => haystack.includes(term));
    }).sort((a, b) => Number(b.id === selected) - Number(a.id === selected)
      || b.date.localeCompare(a.date)
      || a.title.localeCompare(b.title, "ko"));
  }, [nodes, query, group, selected]);

  const buttonClass = (on: boolean) => `inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 text-sm ${on ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground"}`;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-9">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">자료 지도</h1>
        {map && (
          <div role="group" aria-label="자료 보기 방식" className="inline-flex rounded-lg border border-border bg-muted p-0.5">
            <button aria-pressed={mode === "list"} onClick={() => setMode("list")} className={buttonClass(mode === "list")}><List className="h-4 w-4" />목록</button>
            <button aria-pressed={mode === "graph"} onClick={() => setMode("graph")} className={buttonClass(mode === "graph")}><Orbit className="h-4 w-4" />3D 보기</button>
          </div>
        )}
      </header>
      {error && (
        <p role="alert" className="rounded-lg border border-bad/30 bg-card p-4 text-sm text-bad">
          자료를 불러오지 못했어요.{" "}
          <button className="font-medium underline underline-offset-4" onClick={() => { setError(""); setReload((n) => n + 1); }}>다시 시도</button>
        </p>
      )}
      {!map && !error && <p role="status" className="text-sm text-muted-foreground">자료를 불러오는 중…</p>}
      {map && mode === "graph" && (
        <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">3D 보기를 여는 중…</p>}>
          <Graph data={map} selected={selected} onOpen={onOpen} onCompare={onCompare} />
        </Suspense>
      )}
      {map && mode === "list" && (
        <section aria-label="자료 목록" className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="grid gap-2 border-b border-border p-3 sm:grid-cols-[minmax(0,1fr)_15rem] sm:p-4">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
              <input aria-label="자료 제목이나 경로 찾기" placeholder="제목이나 경로 검색" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE_SIZE); }} className="h-11 w-full rounded-lg border border-border bg-background pl-9 pr-9 text-sm focus:outline-primary" />
              {query && <button aria-label="검색어 지우기" onClick={() => { setQuery(""); setLimit(PAGE_SIZE); }} className="absolute right-1.5 top-1.5 grid h-8 w-8 place-items-center rounded-md hover:bg-accent"><X className="h-4 w-4" /></button>}
            </div>
            <select aria-label="저장 위치" value={group} onChange={(e) => { setGroup(e.target.value); setLimit(PAGE_SIZE); }} className="h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-sm focus:outline-primary">
              <option value="">모든 저장 위치</option>
              {map.groups.map((g) => <option key={g.id} value={g.id}>{g.id} ({g.count})</option>)}
            </select>
          </div>
          <div className="border-b border-border px-4 py-2.5 text-xs text-muted-foreground" aria-live="polite">
            자료 {visible.length.toLocaleString()}개{visible.length < map.nodes.length ? ` / 전체 ${map.nodes.length.toLocaleString()}개` : ""}
          </div>
          {visible.length === 0 && <p className="p-6 text-sm text-muted-foreground">{map.nodes.length ? "조건에 맞는 자료가 없어요." : "지도에 표시할 자료가 아직 없어요."}</p>}
          <ul className="divide-y divide-border">
            {visible.slice(0, limit).map((node) => {
              const { Icon, label } = KIND[node.kind];
              const related = connections.get(node.id) ?? [];
              const open = expanded === node.id;
              return (
                <li key={node.id} className={open ? "bg-page/60" : ""}>
                  <div className="flex min-w-0 items-center gap-2 p-2.5 sm:gap-3 sm:px-4">
                    <button onClick={() => onOpen(node.id)} className="group flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:outline-primary">
                      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Icon className="h-4 w-4" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 break-words text-sm font-medium">{node.title}</span>
                        <span className="mt-1 block break-words text-xs text-muted-foreground">{label} · {node.where.type === "nas" ? node.where.detail || node.group : node.where.label || node.group}</span>
                      </span>
                      <ArrowUpRight className="mt-1 hidden h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary sm:block" />
                    </button>
                    {related.length > 0 && (
                      <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : node.id)} aria-label={`${node.title} 연결 ${related.length}개`} className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs hover:bg-accent">
                        연결 {related.length}<ChevronDown className={`h-3.5 w-3.5 ${open ? "rotate-180" : ""}`} />
                      </button>
                    )}
                  </div>
                  {open && related.length > 0 && (
                    <ul aria-label="연결된 자료" className="mx-4 mb-3 divide-y divide-border rounded-lg border border-border bg-background sm:ml-14">
                      {related.map((link) => {
                        const other = nodes.get(link.a === node.id ? link.b : link.a)!;
                        return (
                          <li key={other.id} className="flex items-center gap-2 px-2 py-1.5 sm:px-3">
                            <button onClick={() => onOpen(other.id)} className="min-h-10 min-w-0 flex-1 rounded-md px-1.5 py-1 text-left hover:bg-accent">
                              <span className="block break-words text-sm font-medium">{other.title}</span>
                              <span className="text-xs text-muted-foreground">{link.type === "same" ? "같은 파일" : "비슷한 글"} · {other.where.label || other.group}</span>
                            </button>
                            <button onClick={() => onCompare(node.id, other.id)} className="min-h-10 shrink-0 rounded-md border border-border px-2 text-xs hover:bg-accent">근거 보기</button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          {visible.length > limit && <div className="border-t border-border p-3 text-center"><button onClick={() => setLimit(limit + PAGE_SIZE)} className="min-h-10 rounded-lg border border-border px-4 text-sm hover:bg-accent">자료 더 보기</button></div>}
        </section>
      )}
    </div>
  );
}
