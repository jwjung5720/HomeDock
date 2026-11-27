import MapView from "./MapView.tsx";
import { useMap } from "./useMap.ts";

export default function MapPage({ selected, onOpen, onCompare }: { selected: string | null; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void }) {
  const { map, error, retry } = useMap();

  return (
    <div className="mx-auto max-w-[1680px] px-3 pb-8 pt-6 sm:px-8 sm:pt-8">
      <header className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-3xl font-bold tracking-tight">3D 자료 지도</h1>
        {map && <p className="text-sm text-muted-foreground">자료 {map.nodes.length.toLocaleString()}개 · 연결 {map.links.length.toLocaleString()}개</p>}
      </header>
      {error && <p role="alert" className="rounded-xl border border-bad/30 bg-card p-4 text-sm text-bad">
        자료 지도를 불러오지 못했어요.{" "}
        <button className="font-medium underline underline-offset-4" onClick={retry}>다시 시도</button>
      </p>}
      {!map && !error && <p role="status" className="text-sm text-muted-foreground">자료 지도를 불러오는 중…</p>}
      {map && (map.nodes.length
        ? <MapView data={map} selected={selected} onOpen={onOpen} onCompare={onCompare} />
        : <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">지도에 표시할 자료가 아직 없어요.</p>)}
    </div>
  );
}
