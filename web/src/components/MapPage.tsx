import { useEffect, useState } from "react";
import type { MapData } from "../../shared/types.ts";
import { mapApi } from "../api.ts";
import MapView from "./MapView.tsx";

export default function MapPage({ selected, onOpen, onCompare }: { selected: string | null; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void }) {
  const [map, setMap] = useState<MapData | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    mapApi().then(
      (data) => { if (active) setMap(data); },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [reload]);

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-10 pt-8 sm:px-12 sm:pt-12">
      <p className="text-sm text-muted-foreground">도구</p>
      <header className="mb-5 mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">3D 자료 지도</h1>
        {map && <p className="text-sm text-muted-foreground">자료 {map.nodes.length.toLocaleString()}개 · 연결 {map.links.length.toLocaleString()}개</p>}
      </header>
      {error && <p role="alert" className="rounded-xl border border-bad/30 bg-card p-4 text-sm text-bad">
        자료 지도를 불러오지 못했어요.{" "}
        <button className="font-medium underline underline-offset-4" onClick={() => { setError(false); setReload((n) => n + 1); }}>다시 시도</button>
      </p>}
      {!map && !error && <p role="status" className="text-sm text-muted-foreground">자료 지도를 불러오는 중…</p>}
      {map && (map.nodes.length
        ? <MapView data={map} selected={selected} onOpen={onOpen} onCompare={onCompare} />
        : <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">지도에 표시할 자료가 아직 없어요.</p>)}
    </div>
  );
}
