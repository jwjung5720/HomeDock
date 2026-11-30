import { useEffect, useMemo, useState } from "react";
import { NotebookPen } from "lucide-react";
import type { MapData, MapNode } from "../../shared/types.ts";
import { alsoTied, mapConnections, why } from "../../shared/mapLinks.ts";
import { mapApi } from "../api.ts";
import { KIND } from "./ui.tsx";

// the map is the same for every memo: fetched once per page, again only after a reload
let mapOnce: Promise<MapData> | null = null;
const loadMap = () => (mapOnce ??= mapApi().catch((e) => { mapOnce = null; throw e; }));

const W = 400, H = 250, CY = H / 2;

function Chip({ node, x, y, dim, onOpen }: { node: MapNode | { id: string; title: string; kind: "note" }; x: number; y: number; dim?: boolean; onOpen: () => void }) {
  const I = node.kind === "note" ? NotebookPen : KIND[node.kind].Icon;
  return (
    <button type="button" className="rf-gn" data-dim={dim || undefined} data-kind={node.kind} style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }} onClick={onOpen} title={node.title}>
      <span className="rf-ty" data-kind={node.kind}><I size={12} /></span><span className="rf-gn-t">{node.title}</span>
    </button>
  );
}

/**
 * The memo in the middle, the originals it quotes around it, and (dashed, further out) documents tied to those
 * originals that it does not quote yet — the same ties as the map, drawn small and still beside the memo.
 */
export default function NoteGraph({ noteId, cited, onOpenItem, onOpenNote }: { noteId: string; cited: string[]; onOpenItem: (id: string) => void; onOpenNote: (id: string) => void }) {
  const [map, setMap] = useState<MapData | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { void loadMap().then(setMap, () => setErr(true)); }, []);
  const key = cited.join(",");
  const view = useMemo(() => {
    if (!map) return null;
    const byId = new Map(map.nodes.map((n) => [n.id, n]));
    const links = mapConnections(map);
    const me = "note:" + noteId;
    const inner = [...new Set(cited)].map((id) => byId.get(id)).filter((n): n is MapNode => !!n).slice(0, 6);
    // other memos quoting the same originals count as ties too
    const listed = new Set([me, ...inner.map((n) => n.id)]);
    const related = alsoTied(inner.map((n) => n.id), links, listed, { min: 0.25, limit: 6 })
      .map((r) => ({ ...r, node: byId.get(r.id) }))
      .filter((r): r is typeof r & { node: MapNode } => !!r.node);
    return { inner, related };
  }, [map, noteId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (id: string) => (id.startsWith("note:") ? onOpenNote(id.slice(5)) : onOpenItem(id));
  if (err) return <p className="rf-quiet">연결 그림을 불러오지 못했어요.</p>;
  if (!view) return <p role="status" className="rf-quiet">연결을 그리는 중…</p>;
  const { inner, related } = view;
  // three columns, left to right: this memo → the originals it quotes → documents tied to them (not quoted yet)
  const col = (n: number, i: number) => (H / (n + 1)) * (i + 1);
  const ip = inner.map((_, i) => ({ x: 205, y: col(inner.length, i) }));
  const op = related.map((_, i) => ({ x: 335, y: col(related.length, i) }));
  return (
    <div>
      <div className="rf-graph" role="group" aria-label="이 메모의 연결">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          {ip.map((p, i) => <path key={"i" + i} d={`M62 ${CY} C 135 ${CY}, 135 ${p.y}, ${p.x} ${p.y}`} />)}
          {related.map((r, i) => {
            const from = inner.findIndex((n) => n.id === r.from);
            const a = from >= 0 ? ip[from] : { x: 62, y: CY };
            return <path key={"o" + i} d={`M${a.x} ${a.y} C ${a.x + 65} ${a.y}, ${op[i].x - 65} ${op[i].y}, ${op[i].x} ${op[i].y}`} className="dash" />;
          })}
        </svg>
        <span className="rf-gn me" style={{ left: `${(62 / W) * 100}%`, top: "50%" }}>이 메모</span>
        {inner.map((n, i) => <Chip key={n.id} node={n} x={ip[i].x} y={ip[i].y} onOpen={() => open(n.id)} />)}
        {related.map((r, i) => <Chip key={r.id} node={r.node} x={op[i].x} y={op[i].y} dim onOpen={() => open(r.id)} />)}
        {!inner.length && <p className="rf-graph-empty">인용한 원문이 생기면 여기에 이어져요.</p>}
      </div>
      {related.length > 0 && (
        <section aria-labelledby={"tied-" + noteId} className="mt-5">
          <h3 id={"tied-" + noteId} className="rf-side-h">아직 인용 안 한 관련 자료 <span>{related.length}</span></h3>
          <ul className="rf-rows">
            {related.map((r) => {
              const I = r.node.kind === "note" ? NotebookPen : KIND[r.node.kind].Icon;
              const from = inner.find((n) => n.id === r.from);
              return <li key={r.id}><button type="button" onClick={() => open(r.id)}>
                <span className="rf-ty" data-kind={r.node.kind}><I size={14} /></span>
                <span className="rf-row-m"><b>{r.node.title}</b><small>{from ? `${from.title}와 ${why(r.link)}` : why(r.link)}{r.node.preview ? ` · ${r.node.preview}` : ""}</small></span>
                <em>열기</em>
              </button></li>;
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
