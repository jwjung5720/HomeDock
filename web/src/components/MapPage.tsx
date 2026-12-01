import MapView from "./MapView.tsx";
import { useMap } from "./useMap.ts";
import { useDark } from "./ui.tsx";

/** The full map: a wall of cards fills the page; search, shelves and the chosen card float over it. */
export default function MapPage({ selected, onSelect, onOpen, onCompare, visible = true }: { visible?: boolean; selected: string | null; onSelect: (id: string | null) => void; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void }) {
  const { map, error, retry } = useMap();
  const dark = useDark(); // the page around the map follows the theme too (loading, empty, error)
  return (
    <div className={`rf-space h-full ${dark ? "rf-dark" : ""}`}>
      {error && <p role="alert" className="p-6 text-sm text-[var(--s-muted)]">
        자료 지도를 불러오지 못했어요.{" "}
        <button className="font-medium text-[var(--s-text)] underline underline-offset-4" onClick={retry}>다시 시도</button>
      </p>}
      {!map && !error && <p role="status" className="p-6 text-sm text-[var(--s-muted)]">자료 지도를 불러오는 중…</p>}
      {map && (map.nodes.length
        ? <MapView visible={visible} data={map} selected={selected} onSelect={onSelect} onOpen={onOpen} onCompare={onCompare} />
        : <p className="p-6 text-sm text-[var(--s-muted)]">지도에 표시할 자료가 아직 없어요.</p>)}
    </div>
  );
}
