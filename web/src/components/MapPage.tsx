import { useEffect, useState } from "react";
import type { MapData } from "../../shared/types.ts";
import { mapApi } from "../api.ts";
import MapView, { MapFallback, webglOk } from "./MapView.tsx";

export default function MapPage({ selected, onOpen, onCompare }: { selected: string | null; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void }) {
  const [map, setMap] = useState<MapData | null>(null);
  const [error, setError] = useState("");
  const [gl] = useState(webglOk);
  useEffect(() => {
    let active = true;
    mapApi().then(
      (data) => { if (active) setMap(data); },
      (e: Error) => { if (active) setError(e.message); },
    );
    return () => { active = false; };
  }, []);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-8">
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-xl font-semibold tracking-tight">3D 자료 지도</h1>
        {map && <span className="text-sm text-muted-foreground">자료 {map.nodes.length}개 · 연결 {map.links.length}개</span>}
      </div>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {!map && !error && <p role="status" className="text-sm text-muted-foreground">자료 지도를 불러오는 중…</p>}
      {map && (gl
        ? <MapView data={map} selected={selected} onOpen={onOpen} onCompare={onCompare} />
        : <MapFallback data={map} onOpen={onOpen} />)}
    </div>
  );
}
