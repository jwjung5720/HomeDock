// What the card map shows and where, kept apart from the view so it can be tested.
// The map is a wall of cards on a gently curved arc: one page of documents at a time, in a stable order.
import type { MapData, MapLink, MapNode } from "./types.ts";

export type MapSort = "recent" | "linked" | "name";
export type MapDensity = "big" | "many";
export type Grid = { cols: number; rows: number };

/** Cards per page for the room the map has: four columns on a wide screen, fewer on a narrow one. */
export function wallGrid(width: number, height: number, density: MapDensity): Grid {
  if (width < 560) return density === "big" ? { cols: 1, rows: 3 } : { cols: 2, rows: 3 };
  if (width < 900 || width / Math.max(1, height) < 1.15) return density === "big" ? { cols: 3, rows: 2 } : { cols: 3, rows: 3 };
  return density === "big" ? { cols: 4, rows: 2 } : { cols: 4, rows: 3 };
}

/** How many ties of each kind a document has; memo evidence counts first in "연결순". */
export function tieCounts(connections: Map<string, MapLink[]>, id: string) {
  const links = connections.get(id) ?? [];
  return { evidence: links.filter((l) => l.type === "evidence").length, all: links.length };
}

/** The documents in the order the wall shows them. Ties are broken by id so the same data always gives the same order. */
export function sortNodes(nodes: readonly MapNode[], sort: MapSort, connections: Map<string, MapLink[]>): MapNode[] {
  const out = [...nodes];
  const byDate = (a: MapNode, b: MapNode) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id);
  if (sort === "recent") out.sort(byDate);
  else if (sort === "name") out.sort((a, b) => a.title.localeCompare(b.title, "ko") || byDate(a, b));
  else out.sort((a, b) => {
    const x = tieCounts(connections, a.id), y = tieCounts(connections, b.id);
    return y.evidence - x.evidence || y.all - x.all || byDate(a, b);
  });
  return out;
}

const fold = (v: string) => v.normalize("NFC").toLocaleLowerCase();
/** Words typed into the map's search box, folded the way they are matched. */
export const searchTerms = (query: string) => fold(query.trim()).split(/\s+/).filter(Boolean);
/** Documents whose title, place, summary or tags contain every word. */
export function localMatches(nodes: readonly MapNode[], query: string): string[] {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  return nodes.filter((n) => {
    const text = fold([n.title, n.group, n.where.detail, n.preview ?? "", ...(n.tags ?? [])].join(" "));
    return terms.every((t) => text.includes(t));
  }).map((n) => n.id);
}

/** The shelves (서재 묶음): the map's groups in the order the server gives them, never re-sorted by the view. */
export function shelves(data: MapData) {
  return data.groups.filter((g) => g.count > 0);
}

/** The first index of the page that holds `index`. */
export const pageStart = (index: number, perPage: number) => Math.max(0, Math.floor(index / Math.max(1, perPage)) * Math.max(1, perPage));

export type Slot = { x: number; y: number; z: number; yaw: number; row: number; col: number };
export const CARD_W = 2.7;
export const CARD_H = 1.72;
/** the arc the wall stands on (world units); its ends come towards the viewer like an amphitheatre */
export const WALL_RADIUS = 16.5;
const GAP_X = 0.34;
const GAP_Y = 0.36;

/**
 * Where each card of one page stands: rows from the top, each row centred and bent along the arc,
 * the cards at the ends turned a little towards the middle.
 */
export function wallSlots(count: number, grid: Grid): Slot[] {
  const rows = Math.max(1, Math.ceil(count / grid.cols));
  const step = (CARD_W + GAP_X) / WALL_RADIUS;
  const out: Slot[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / grid.cols);
    const col = i % grid.cols;
    const rowLen = Math.min(grid.cols, count - row * grid.cols);
    const angle = (col - (rowLen - 1) / 2) * step;
    out.push({
      x: Math.sin(angle) * WALL_RADIUS,
      y: ((rows - 1) / 2 - row) * (CARD_H + GAP_Y),
      z: WALL_RADIUS - Math.cos(angle) * WALL_RADIUS,
      yaw: -angle * 0.62,
      row,
      col,
    });
  }
  return out;
}
