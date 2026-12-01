import { ArrowUpRight, ListFilter, Loader2, Map as MapIcon, Orbit, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Evidence, Item, Kind, MapData, MapNode } from "../../shared/types.ts";
import type { OpenHint } from "./Detail.tsx";
import { KIND_COLOR, kindName, mapConnections, strength, why } from "./mapShared.ts";
import { alsoTied } from "../../shared/mapLinks.ts";
import { quoteForPlace } from "../../shared/match.ts";
import { ResultRow } from "./ResultCard.tsx";
import { KIND, LoadFailed, Segs, Source, STATE_LABEL, placeLabel, useDark } from "./ui.tsx";
import { useMap } from "./useMap.ts";

const MapView = lazy(() => import("./MapView.tsx"));
const KINDS: (Kind | null)[] = [null, "image", "pdf", "text", "link"];

type Props = {
  q: string;
  items: Item[] | null; // everything the search found (before the kind filter)
  /** the search found more than `items` holds (only the best ones are listed) */
  more?: boolean;
  shown: Item[]; // after the kind filter
  err: string;
  onRetry?: () => void;
  counts: Record<string, number>;
  kind: Kind | null;
  setKind: (k: Kind | null) => void;
  sourceFilter?: string;
  tagFilter?: string;
  /** the selected document (map node id = result id); shared with the URL (#focus=) */
  sel: string | null;
  setSel: (id: string | null) => void;
  evidenceOf: Map<string, Evidence>;
  tells: Map<string, string>;
  onOpen: (id: string, hint?: OpenHint | null) => void; // an original ("note:…" ids are memos and are opened by the caller)
  onCompare: (a: string, b: string) => void;
  onFullMap: () => void;
  onEditSearch: () => void;
  /** the question's reading, answer and memo matches, shown above the results */
  head?: React.ReactNode;
  /** memos that match (listed in the head), counted beside the documents */
  memos?: number;
  /** the original open beside this view (its own panel already shows it: no sheet repeating it) */
  openId?: string | null;
};

/**
 * The search workspace: results on the left, the 3D map focused on the selected result in the middle,
 * where it came from and what it is tied to on the right. Narrower than 1024px the same parts become a
 * list / map switch with the selection as a sheet from the bottom.
 */
export default function SearchWorkspace(p: Props) {
  // wide by the room this view has, not the window: an original docked beside it takes half the screen
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(() => innerWidth);
  useEffect(() => {
    if (!box) return;
    const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    o.observe(box);
    return () => o.disconnect();
  }, [box]);
  const wide = width >= 720;
  const [pane, setPane] = useState<"list" | "map">("list");
  const { map, error, retry } = useMap();
  const { shown, items, sel, setSel } = p;
  const nodes = useMemo(() => new Map((map?.nodes ?? []).map((n) => [n.id, n])), [map]);
  const links = useMemo(() => (map ? mapConnections(map) : new Map()), [map]);
  const marked = useMemo(() => shown.map((i) => i.id).filter((id) => nodes.has(id)), [shown, nodes]);
  // what the top results are tied to on the map but the words did not find (a page about "3NF" for "정규화")
  const tied = useMemo(() => {
    if (!map || !shown.length) return [];
    const listed = new Set((items ?? []).map((i) => i.id));
    return alsoTied(shown.slice(0, 3).map((i) => i.id), links, listed, {
      keep: (id) => {
        const n = nodes.get(id);
        if (!n || id.startsWith("note:")) return false;
        if (p.kind && n.kind !== p.kind) return false;
        if (p.sourceFilter && n.where.type !== p.sourceFilter) return false;
        if (p.tagFilter && !(n.tags ?? []).includes(p.tagFilter)) return false;
        return true;
      },
    })
      .map((t) => ({ ...t, node: nodes.get(t.id)!, fromTitle: shown.find((i) => i.id === t.from)?.title ?? "" }));
  }, [map, shown, items, links, nodes, p.kind, p.sourceFilter, p.tagFilter]);
  const dark = useDark();

  // a new set of results: keep the selection if it is among them, else (on a desk) the first result, on a phone none
  const key = items ? shown.map((i) => i.id).join("\n") : null;
  useEffect(() => {
    if (key === null) return;
    if (sel && shown.some((i) => i.id === sel)) return;
    setSel(wide && shown.length ? shown[0].id : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wide]);

  const item = sel ? shown.find((i) => i.id === sel) ?? items?.find((i) => i.id === sel) ?? null : null;
  const node = sel ? nodes.get(sel) ?? null : null;
  const inspector = sel && (item || node) ? (
    <Inspector
      id={sel}
      item={item}
      node={node}
      map={map}
      links={links}
      nodes={nodes}
      evidence={item ? p.evidenceOf.get(item.id) : undefined}
      onOpen={(id, hint) => p.onOpen(id, hint)}
      onPick={setSel}
      onCompare={p.onCompare}
      onClose={() => setSel(null)}
    />
  ) : null;

  const results = (
    <>
      {p.head}
      {p.err && <LoadFailed className="mt-4" what="검색 결과를" err={p.err} onRetry={p.onRetry} />}
      {!items && !p.err && <div className="grid place-items-center py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>}
      {items && !p.err && !shown.length && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          “{p.q}”에 맞는 자료가 없어요.<br />다른 단어로 찾거나{p.kind ? " 종류 필터를 풀어 보세요" : " 띄어쓰기를 바꿔 보세요"}.
        </p>
      )}
      {!!shown.length && (
        <div className="mt-2">
          <h2 className="sr-only">검색 결과 {shown.length}개</h2>
          {shown.map((it) => {
            const e = p.evidenceOf.get(it.id);
            const page = e?.page ?? it.passage?.page ?? null;
            const line = e?.line ?? null;
            return <ResultRow key={it.id} item={it} n={e?.n} page={page} line={line} quote={e?.quote} tell={p.tells.get(it.id)} selected={sel === it.id} onOpen={() => setSel(it.id)} />;
          })}
          {!map && !error && (
            <p role="status" className="mt-4 px-2 text-xs text-muted-foreground">이어진 자료를 찾는 중…</p>
          )}
          {error && (
            <p role="alert" className="mt-4 flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span>이어진 자료를 불러오지 못했어요.</span>
              <button onClick={retry} className="font-medium text-primary underline-offset-4 hover:underline">다시 시도</button>
            </p>
          )}
          {!!tied.length && (
            <section aria-label="검색어는 없지만 이어진 자료" className="mt-6">
              <h3 className="flex items-baseline justify-between gap-2 border-b border-border pb-2 text-sm font-semibold text-muted-foreground">
                <span>검색어는 없지만 이어진 자료 {tied.length}</span>
                <button onClick={p.onFullMap} className="inline-flex shrink-0 items-center gap-1 text-xs font-normal text-primary hover:underline"><Orbit className="h-3.5 w-3.5" />지도에서 연결 보기</button>
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">위 결과와 내용이 비슷해서 지도에서 이어진 자료예요. 찾는 내용이 다른 말로 쓰여 있을 수 있어요.</p>
              <ul className="-mx-2 mt-1">
                {tied.map((t) => (
                  <li key={t.id}>
                    <button onClick={() => setSel(t.id)} aria-current={sel === t.id || undefined} className={`flex min-h-11 w-full min-w-0 items-start gap-2 rounded px-2 py-2 text-left hover:bg-accent ${sel === t.id ? "bg-accent" : ""}`}>
                      <span className="mt-2 h-2 w-2 shrink-0 rounded-full" style={{ background: KIND_COLOR[dark ? "dark" : "light"][t.node.kind] }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base">{t.node.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">{t.node.where.detail || t.node.where.label}</span>
                        {t.node.preview && <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground/90">{t.node.preview}</span>}
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{why(t.link)} · ‘{t.fromTitle}’과</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {p.more && <p role="note" data-more className="px-1 py-4 text-sm leading-relaxed text-muted-foreground">관련도 높은 {items?.length}개까지만 보여요. 더 찾으려면 검색어를 구체적으로 쓰거나 종류로 좁혀 보세요.</p>}
        </div>
      )}
    </>
  );

  const header = (
    <div className="border-b border-border px-4 pb-3 pt-4">
      <div className="flex items-baseline gap-2">
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight">
          <button onClick={p.onEditSearch} title="검색어 바꾸기" className="max-w-full truncate rounded text-left hover:text-primary">{p.q}</button>
        </h1>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{items ? `${p.memos ? `메모 ${p.memos} · ` : ""}자료 ${shown.length}${p.more ? "+" : ""}${tied.length ? ` · 이어진 자료 ${tied.length}` : ""}` : "찾는 중"}</span>
      </div>
      <div role="group" aria-label="종류" className="mt-2.5 flex flex-wrap gap-1.5">
        {KINDS.map((k) => (
          <button key={k ?? "all"} onClick={() => p.setKind(k)} aria-pressed={p.kind === k} className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-sm ${p.kind === k ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground"}`}>
            {k ? KIND[k].label : "전체"}
            <span className="text-xs tabular-nums opacity-70">{k ? p.counts[k] || 0 : (items || []).length}</span>
          </button>
        ))}
      </div>
    </div>
  );

  const mapPane = (
    <MapPane map={map} error={error} retry={retry} sel={sel} inMap={!!node} hasSel={!!(sel && item)} marked={marked}
      onSelect={(id) => setSel(id)} onOpen={(id) => p.onOpen(id)} onCompare={p.onCompare} onFullMap={p.onFullMap} />
  );

  // a desk: the results take the width (the map is one click away, not a column squeezing the list), and what is
  // picked shows on the right
  if (wide)
    return (
      <div ref={setBox} className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(300px,360px)] xl:grid-cols-[minmax(0,1fr)_400px]">
        <section aria-label="검색 결과" className="flex min-h-0 flex-col bg-background">
          {header}
          <div className="flex items-center gap-1 border-b border-border px-3 py-1.5">
            <div role="tablist" aria-label="보기" className="flex items-center gap-1">
              {([["list", "목록", ListFilter], ["map", "3D 지도", MapIcon]] as const).map(([id, label, Icon]) => (
                <button key={id} role="tab" aria-selected={pane === id} onClick={() => setPane(id)} className={`inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm ${pane === id ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                  <Icon className="h-4 w-4" />{label}
                </button>
              ))}
            </div>
          </div>
          {pane === "list"
            ? <div className="scroll-thin min-h-0 flex-1 overflow-auto px-2 pb-6 pt-1"><div className="mx-auto max-w-[860px]">{results}</div></div>
            : <div className="relative min-h-0 flex-1">{mapPane}</div>}
        </section>
        <aside aria-label="선택한 자료" className="scroll-thin min-h-0 overflow-auto border-l border-border bg-background">
          {inspector ?? <p className="p-5 text-sm text-muted-foreground">{shown.length ? "왼쪽에서 자료를 고르면 출처와 이어진 자료가 여기에 나와요." : "검색 결과가 있으면 여기에 출처와 이어진 자료가 나와요."}</p>}
        </aside>
      </div>
    );

  return <div ref={setBox} className="h-full min-h-0"><Narrow header={header} results={results} mapPane={mapPane} inspector={sel && sel === p.openId ? null : inspector} sel={sel} setSel={setSel} onFullMap={p.onFullMap} /></div>;
}

/** Phones and narrow windows: a list / map switch, and the selection as a sheet over the bottom. */
function Narrow({ header, results, mapPane, inspector, sel, setSel, onFullMap }: { header: React.ReactNode; results: React.ReactNode; mapPane: React.ReactNode; inspector: React.ReactNode; sel: string | null; setSel: (id: string | null) => void; onFullMap: () => void }) {
  const [tab, setTab] = useState<"list" | "map">("list");
  const sheet = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (sel && inspector) sheet.current?.scrollTo({ top: 0 });
  }, [sel, !!inspector]);
  // narrow because an original is open beside it on a wide screen: a lower sheet, so the list stays in view
  const beside = innerWidth >= 1000;
  const open = !!(sel && inspector);
  return (
    <div className="relative flex h-full min-h-0 flex-col" onKeyDown={(e) => { if (e.key === "Escape" && sel && !(e.target as HTMLElement).matches("input,select,textarea")) setSel(null); }}>
      {header}
      <div className="flex items-center gap-1 border-b border-border px-3 py-1.5">
       <div
        role="tablist"
        aria-label="보기"
        className="flex items-center gap-1"
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
          e.preventDefault();
          const next = e.key === "Home" ? "list" : e.key === "End" ? "map" : tab === "list" ? "map" : "list";
          setTab(next);
          e.currentTarget.querySelector<HTMLButtonElement>(`#ws-tab-${next}`)?.focus();
        }}
       >
        {([["list", "목록", ListFilter], ["map", "3D 지도", MapIcon]] as const).map(([id, label, Icon]) => (
          <button key={id} id={`ws-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls="ws-tabpanel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} className={`inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm ${tab === id ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
       </div>
        <button onClick={onFullMap} className="ml-auto inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"><Orbit className="h-4 w-4" />전체 지도</button>
      </div>
      <div id="ws-tabpanel" role="tabpanel" aria-labelledby={`ws-tab-${tab}`} className="relative min-h-0 flex-1">
        {tab === "list" ? <div className={`scroll-thin h-full overflow-auto px-2 pt-1 ${open ? (beside ? "pb-[46vh]" : "pb-[70vh]") : "pb-24"}`}>{results}</div> : <div className="absolute inset-0">{mapPane}</div>}
        {sel && inspector && (
          <section ref={sheet} aria-label="선택한 자료" className={`scroll-thin absolute inset-x-0 bottom-0 z-20 ${beside ? "max-h-[42%]" : "max-h-[68%]"} overflow-auto rounded-t-lg border-t border-border bg-background shadow-[0_-8px_24px_rgba(0,0,0,0.18)]`}>
            <div className="sticky top-0 z-10 flex justify-end bg-background/95 px-2 pt-1 backdrop-blur-sm">
              <button ref={closeRef} onClick={() => setSel(null)} aria-label="선택 닫기" title="닫기 (Esc)" className="grid h-9 w-9 place-items-center rounded hover:bg-accent"><X className="h-4 w-4" /></button>
            </div>
            <div className="-mt-9">{inspector}</div>
          </section>
        )}
      </div>
    </div>
  );
}

function MapPane({ map, error, retry, sel, inMap, hasSel, marked, onSelect, onOpen, onCompare, onFullMap }: {
  map: MapData | null; error: boolean; retry: () => void; sel: string | null; inMap: boolean; hasSel: boolean; marked: string[];
  onSelect: (id: string | null) => void; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void; onFullMap: () => void;
}) {
  const note = "absolute left-3 top-14 z-10 max-w-[calc(100%-1.5rem)] rounded border border-border bg-background/90 px-2.5 py-1.5 text-xs text-muted-foreground backdrop-blur-sm";
  return (
    <div className="rf-space absolute inset-0" role="region" aria-label="자료 지도">
      {error && <p role="alert" className="p-4 text-sm text-bad">자료 지도를 불러오지 못했어요. <button className="font-medium underline underline-offset-4" onClick={retry}>다시 시도</button></p>}
      {!map && !error && <p role="status" className="p-4 text-sm text-muted-foreground">자료 지도를 불러오는 중…</p>}
      {map && !map.nodes.length && <p className="p-4 text-sm text-muted-foreground">지도에 표시할 자료가 아직 없어요.</p>}
      {map && !!map.nodes.length && (
        <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">3D 지도를 불러오는 중…</p>}>
          <MapView data={map} embedded selected={sel} marked={marked} onSelect={onSelect} onOpen={onOpen} onCompare={onCompare} />
        </Suspense>
      )}
      {map && !!map.nodes.length && hasSel && !inMap && <p className={note}>이 자료는 아직 지도에 없어요. 검색 결과 중 지도에 있는 자료는 밝게 보여요.</p>}
      {map && !!map.nodes.length && !sel && marked.length === 0 && <p className={note}>이 검색 결과 중 지도에 있는 자료가 없어요.</p>}
      <button onClick={onFullMap} className="rf-chip rf-frost absolute right-3 top-3 z-10 hidden h-8 items-center gap-1.5 !shadow-none lg:inline-flex"><Orbit className="h-3.5 w-3.5" />전체 지도</button>
    </div>
  );
}

/** Source and connections of the selected document, from the result itself and from the map. */
function Inspector({ id, item, node, map, links, nodes, evidence, onOpen, onPick, onCompare, onClose }: {
  id: string;
  item: Item | null;
  node: MapNode | null;
  map: MapData | null;
  links: Map<string, MapData["links"]>;
  nodes: Map<string, MapNode>;
  evidence?: Evidence;
  onOpen: (id: string, hint?: OpenHint | null) => void;
  onPick: (id: string) => void;
  onCompare: (a: string, b: string) => void;
  onClose: () => void;
}) {
  const dark = useDark();
  const palette = KIND_COLOR[dark ? "dark" : "light"];
  const title = item?.title ?? node?.title ?? "";
  const where = item?.where ?? node?.where;
  const kindLabel = node ? kindName(node.kind) : item ? KIND[item.kind].label : "";
  const isNote = id.startsWith("note:");
  const related = (links.get(id) ?? [])
    .map((link) => ({ link, other: nodes.get(link.a === id ? link.b : link.a) }))
    .filter((r): r is { link: MapData["links"][number]; other: MapNode } => !!r.other)
    .sort((a, b) => strength(b.link) - strength(a.link));
  const at = placeLabel({ page: evidence?.page ?? item?.passage?.page, line: evidence?.line });
  const hint = item ? { page: evidence?.page ?? item.passage?.page ?? null, line: evidence?.line ?? null } : null;
  const passage = item?.passage;
  const excerpt = quoteForPlace(passage, evidence?.page, evidence?.line, evidence?.quote);
  const st = where ? STATE_LABEL[where.state] : "";
  return (
    <div className="p-4 sm:p-5">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {node && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: palette[node.kind] }} />}
        <span>{kindLabel}{node ? ` · ${node.where.label}` : ""}</span>
        <button onClick={onClose} aria-label="선택 해제" title="선택 해제" className="ml-auto hidden h-7 w-7 place-items-center rounded hover:bg-accent lg:grid"><X className="h-4 w-4" /></button>
      </p>
      <h2 className="mt-1.5 break-words text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{title}</h2>
      <button onClick={() => onOpen(id, hint)} className="mt-3 inline-flex h-9 items-center gap-1.5 rounded bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:opacity-90">
        {isNote ? "메모 열기" : at ? `원문 열기 · ${at}` : "원문 열기"}<ArrowUpRight className="h-4 w-4" />
      </button>

      {(excerpt || passage) ? (
        <section aria-label="찾은 문장" className="mt-5">
          <h3 className="flex items-center justify-between text-xs font-medium text-muted-foreground"><span>찾은 문장</span>{at && <span className="tabular-nums text-foreground/80">{at}</span>}</h3>
          <p className="mt-1.5 rounded border-l-2 border-primary bg-muted/60 px-3 py-2 text-sm leading-relaxed">{excerpt || (passage && <Segs segs={passage.segs} />)}</p>
        </section>
      ) : node?.preview ? (
        <section aria-label="첫 문단" className="mt-5">
          <h3 className="text-xs font-medium text-muted-foreground">첫 문단</h3>
          <p className="mt-1.5 rounded border-l-2 border-border bg-muted/40 px-3 py-2 text-sm leading-relaxed text-muted-foreground">{node.preview}</p>
        </section>
      ) : null}

      <section aria-label="출처" className="mt-5">
        <h3 className="text-xs font-medium text-muted-foreground">출처</h3>
        {where ? (
          <dl className="mt-1.5 space-y-1 text-sm">
            <div className="flex min-w-0 items-center gap-2">{item ? <Source item={item} /> : <span className="truncate">{where.label}{st ? ` · ${st}` : ""}</span>}</div>
            <div className="break-all text-xs text-muted-foreground">{where.detail}</div>
          </dl>
        ) : null}
        {item?.summary && <p className="mt-2 line-clamp-4 text-sm leading-relaxed text-muted-foreground">{item.summary}</p>}
        {!!item?.tags.length && (
          <ul className="mt-2 flex flex-wrap gap-1" aria-label="태그">
            {item.tags.slice(0, 8).map((t) => <li key={t.name} className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground/80">{t.name}</li>)}
          </ul>
        )}
      </section>

      <section aria-label="이어진 자료" className="mt-5">
        <h3 className="text-xs font-medium text-muted-foreground">이어진 자료 {map ? related.length : ""}</h3>
        {!map && <p className="mt-1.5 text-sm text-muted-foreground">지도를 불러오는 중…</p>}
        {map && !node && <p className="mt-1.5 text-sm text-muted-foreground">이 자료는 아직 지도에 없어서 이어진 자료를 보여 줄 수 없어요.</p>}
        {map && node && !related.length && <p className="mt-1.5 text-sm text-muted-foreground">이어진 자료가 아직 없어요.</p>}
        <ul className="-mx-2 mt-1">
          {related.map(({ link, other }) => (
            <li key={other.id} className="flex items-center gap-1 rounded hover:bg-accent">
              <button onClick={() => onPick(other.id)} title={other.title} className="flex min-h-10 min-w-0 flex-1 items-start gap-2 px-2 py-1 text-left text-sm">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: palette[other.kind] }} />
                <span className="min-w-0">
                  <span className="block truncate">{other.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{why(link)} · {other.where.label}</span>
                </span>
              </button>
              {link.type === "evidence" ? (
                <span className="sr-only">메모 근거</span>
              ) : (
                <button onClick={() => onCompare(id, other.id)} className="mr-1 h-8 shrink-0 rounded px-2 text-xs text-muted-foreground hover:bg-background hover:text-foreground" aria-label={other.title + " 연결 근거 보기"}>비교</button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
