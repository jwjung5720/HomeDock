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
/** Documents whose title, shelf, place, summary or tags contain every word. */
export function localMatches(nodes: readonly MapNode[], query: string): string[] {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  return nodes.filter((n) => {
    const text = fold([n.title, n.group, n.where.label, n.where.detail, n.preview ?? "", ...(n.tags ?? [])].join(" "));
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

/** the shelf for documents no memo quotes yet, and for memos without a project */
export const UNUSED_SHELF = "메모에 아직 안 쓴 자료";
export const NO_PROJECT = "프로젝트 없음";

/**
 * Shelves by project instead of by where a file lives: a memo sits on its project's shelf, a document on the
 * shelf of the memos that quote it (the project quoting it most; ties go to the first one met), and a document
 * nothing quotes yet on its own shelf, last. Projects come by size, "프로젝트 없음" after them.
 */
export function shelveByProject(nodes: readonly MapNode[], links: readonly MapLink[], projectOf: (noteId: string) => string): { nodes: MapNode[]; groups: MapData["groups"] } {
  const votes = new Map<string, Map<string, number>>();
  for (const l of links) {
    if (l.type !== "evidence") continue;
    const [note, doc] = l.a.startsWith("note:") ? [l.a, l.b] : [l.b, l.a];
    const p = projectOf(note);
    const v = votes.get(doc) ?? new Map<string, number>();
    v.set(p, (v.get(p) ?? 0) + 1);
    votes.set(doc, v);
  }
  const out = nodes.map((n) => {
    if (n.kind === "note") return { ...n, group: projectOf(n.id) };
    const v = votes.get(n.id);
    if (!v) return { ...n, group: UNUSED_SHELF };
    let best = "", most = 0;
    for (const [p, c] of v) if (c > most) { best = p; most = c; }
    return { ...n, group: best };
  });
  return { nodes: out, groups: countShelves(out) };
}

/** shelf sizes in shelf order: projects by size (then name), then "프로젝트 없음", then the unused documents */
export function countShelves(nodes: readonly MapNode[]): MapData["groups"] {
  const count = new Map<string, number>();
  for (const n of nodes) count.set(n.group, (count.get(n.group) ?? 0) + 1);
  const rank = (id: string) => (id === UNUSED_SHELF ? 2 : id === NO_PROJECT ? 1 : 0);
  return [...count].map(([id, c]) => ({ id, count: c }))
    .sort((a, b) => rank(a.id) - rank(b.id) || b.count - a.count || a.id.localeCompare(b.id, "ko"));
}

export type Stacked = {
  data: MapData;
  /** for each card that stands for several stored copies: the other copies (newest first) */
  copies: Map<string, MapNode[]>;
  /** every document id → the id of the card it is shown as */
  cardOf: Map<string, string>;
};

/**
 * One card per file, however many times it was stored: copies are documents tied as "same" (the same bytes), or
 * with the same name and practically the same text (a PDF and its extracted text, a NAS file and its upload).
 * The card a stack shows is the copy a memo quotes, else the original format over extracted text, else the newest.
 * Ties between copies disappear; ties of any copy are carried by the card, the strongest kept once per pair.
 */
export function stackCopies(data: MapData, near = 0.98): Stacked {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const parent = new Map<string, string>();
  const root = (id: string): string => {
    let r = id;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(id, r);
    return r;
  };
  for (const l of data.links) {
    const a = byId.get(l.a), b = byId.get(l.b);
    if (!a || !b || a.kind === "note" || b.kind === "note") continue;
    const copy = l.type === "same" || (l.type === "similar" && l.score >= near && sameTitle(a.title, b.title));
    if (copy) parent.set(root(l.a), root(l.b));
  }
  const quoted = new Set(data.links.filter((l) => l.type === "evidence").flatMap((l) => [l.a, l.b]));
  const better = (x: MapNode, y: MapNode) =>
    (quoted.has(y.id) ? 1 : 0) - (quoted.has(x.id) ? 1 : 0) ||
    (y.kind !== "text" ? 1 : 0) - (x.kind !== "text" ? 1 : 0) ||
    y.date.localeCompare(x.date) || x.id.localeCompare(y.id);
  const stacks = new Map<string, MapNode[]>();
  for (const n of data.nodes) {
    const r = root(n.id);
    stacks.set(r, [...(stacks.get(r) ?? []), n]);
  }
  const cardOf = new Map<string, string>();
  const copies = new Map<string, MapNode[]>();
  const nodes: MapNode[] = [];
  for (const members of stacks.values()) {
    const [card, ...rest] = [...members].sort(better);
    nodes.push(card);
    for (const m of members) cardOf.set(m.id, card.id);
    if (rest.length) copies.set(card.id, rest.sort((x, y) => y.date.localeCompare(x.date) || x.id.localeCompare(y.id)));
  }
  const kept = new Map<string, MapLink>();
  for (const l of data.links) {
    const a = cardOf.get(l.a), b = cardOf.get(l.b);
    if (!a || !b || a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const had = kept.get(key);
    const next = { ...l, a, b };
    if (!had || rankTie(next) > rankTie(had)) kept.set(key, next);
  }
  const order = new Map(data.nodes.map((n, i) => [n.id, i]));
  nodes.sort((x, y) => order.get(x.id)! - order.get(y.id)!);
  const groups = data.groups.map((g) => ({ id: g.id, count: nodes.filter((n) => n.group === g.id).length })).filter((g) => g.count > 0);
  return { data: { ...data, nodes, links: [...kept.values()], groups }, copies, cardOf };
}
const sameTitle = (a: string, b: string) => a.normalize("NFC").trim().toLocaleLowerCase() === b.normalize("NFC").trim().toLocaleLowerCase();
/** memo evidence first, then the same file, then similarity by score */
const rankTie = (l: MapLink) => (l.type === "evidence" ? 3 : l.type === "same" ? 2 : 0) + (l.type === "similar" ? l.score : 0);

/** Real document links first, then explicit project context for continuing from an unlinked note. */
export function mindBranches(active: MapNode, nodes: MapNode[], links: MapLink[], previous?: string) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set([active.id, previous]);
  const out: { node: MapNode; reason: string }[] = [];
  const ordered = [...links].sort((a, b) => Number(b.type === "evidence") - Number(a.type === "evidence") || b.score - a.score);
  for (const l of ordered) {
    if (l.type === "same") continue;
    const id = l.a === active.id ? l.b : l.a;
    const node = byId.get(id);
    if (!node || seen.has(id)) continue;
    seen.add(id);
    out.push({ node, reason: l.type === "evidence" ? (l.a === active.id ? "인용한 근거" : "이 자료를 인용한 메모") : "내용 유사" });
  }
  if (active.group && active.group !== NO_PROJECT && active.group !== UNUSED_SHELF) {
    for (const node of nodes) {
      if (node.group === active.group && !seen.has(node.id)) out.push({ node, reason: "같은 프로젝트" });
    }
  }
  return out;
}

export type MindNode = { id: string; parent: string | null; reason: string };

/** Keep the first discovery of each card. An unrelated search result starts its own tree. */
export function extendMindTree(tree: MindNode[], id: string, branches: ReturnType<typeof mindBranches>): MindNode[] {
  const known = new Set(tree.map((n) => n.id));
  const added: MindNode[] = [];
  if (!known.has(id)) {
    added.push({id, parent: null, reason: ""});
    known.add(id);
  }
  for (const {node, reason} of branches) {
    if (known.has(node.id)) continue;
    added.push({id: node.id, parent: id, reason});
    known.add(node.id);
  }
  return added.length ? [...tree, ...added] : tree;
}

export function mindPath(tree: MindNode[], id: string) {
  const byId = new Map(tree.map((n) => [n.id, n]));
  const path = new Set<string>();
  for (let n = byId.get(id); n && !path.has(n.id); n = n.parent ? byId.get(n.parent) : undefined) path.add(n.id);
  return [...path].reverse();
}

/** Keep nearby generations in view and give space to the active route before its siblings. */
export function visibleMindTree(tree: MindNode[], id: string, narrow: boolean, preferred: string[] = []) {
  const path = mindPath(tree, id);
  const root = path[0];
  const byId = new Map(tree.map((n) => [n.id, n]));
  const rootNode = root && byId.get(root);
  if (!rootNode) return [];
  const children = new Map<string, MindNode[]>();
  for (const n of tree) {
    if (!n.parent) continue;
    const siblings = children.get(n.parent);
    if (siblings) siblings.push(n);
    else children.set(n.parent, [n]);
  }
  const levels: MindNode[][] = [[rootNode]];
  for (;;) {
    const next = levels[levels.length - 1].flatMap((n) => children.get(n.id) ?? []);
    if (!next.length) break;
    levels.push(next);
  }
  const depth = Math.max(0, levels.findIndex((level) => level.some((n) => n.id === id)));
  const first = Math.max(0, depth - (narrow ? 1 : 2));
  const priority = new Set([...path, ...preferred]);
  return levels.slice(first, Math.max(3, depth + 2)).flatMap((level, row) => {
    const capacity = narrow ? 2 : 3;
    const kept = new Set([...level.filter((n) => priority.has(n.id)), ...level.filter((n) => !priority.has(n.id))].slice(0, capacity).map((n) => n.id));
    return level.filter((n) => kept.has(n.id)).map((n) => ({...n, row}));
  });
}

/** Spread branches to either side of the root. Narrow screens read the same tree from top to bottom. */
export function mindSlots(nodes: (MindNode & { row: number })[], narrow: boolean): Slot[] {
  const sides = new Map<string, number>();
  const lane = new Map<string, typeof nodes>();
  for (const n of nodes) {
    const inherited = n.parent ? sides.get(n.parent) : undefined;
    const left = lane.get(`${n.row}:-1`)?.length ?? 0;
    const right = lane.get(`${n.row}:1`)?.length ?? 0;
    const side = n.row === 0 || narrow ? 0 : inherited || (left <= right ? -1 : 1);
    sides.set(n.id, side);
    const key = `${n.row}:${side}`;
    const siblings = lane.get(key);
    if (siblings) siblings.push(n);
    else lane.set(key, [n]);
  }
  const last = Math.max(0, ...nodes.map((n) => n.row));
  return nodes.map((n) => {
    const {row} = n;
    const side = sides.get(n.id)!;
    const siblings = lane.get(`${row}:${side}`)!;
    const col = siblings.indexOf(n);
    const offset = (col - (siblings.length - 1) / 2);
    const x = narrow ? offset * 3.08 : side * row * 3.35 + offset * (side ? 0 : 3.45);
    const y = narrow ? (last / 2 - row) * 2.27 : -offset * 2.15 - side * 0.8;
    return {x, y, z:-row * 0.58, yaw:narrow ? 0 : -x * 0.027, row, col};
  });
}
