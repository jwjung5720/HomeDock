// 기억 탐색 (Memory Explorer): results from several sources merged by rank, narrowed by time / kind / origin,
// and placed on three readable axes for the space view (x = time, z = source lane, y = rank for the current search).
// Pure so it can be tested; the screen lives in src/components/MemoryExplorer.tsx.

export type MemOrigin = "memo" | "library" | "web" | "nas";
export type MemKind = "note" | "pdf" | "image" | "text" | "link" | "file";
export type Found = "search" | "neighbor" | "start";
export interface MemResult {
  id: string; // item id ("nas:…" or Karakeep) or "note:<id>"
  kind: MemKind;
  origin: MemOrigin;
  title: string;
  date: string | null; // when it was saved / last written
  place: string; // where it lives, as shown to people
  excerpt: { t: string; hit: boolean }[] | null; // the real matching words (never made up)
  page: number | null;
  line: number | null;
  tags: string[];
  found: Found;
  reason?: string; // for neighbours: why it is tied to the one it was found from
  from?: string; // the id it was found from
}

/** Reciprocal-rank fusion: each source's order counts, raw scores of different engines are never added up. */
export function mergeRanked(lists: MemResult[][], k = 60): MemResult[] {
  const score = new Map<string, { r: MemResult; s: number }>();
  for (const list of lists) list.forEach((r, i) => {
    const had = score.get(r.id);
    if (had) { had.s += 1 / (k + i + 1); if (!had.r.excerpt && r.excerpt) had.r = { ...had.r, excerpt: r.excerpt, page: r.page, line: r.line }; }
    else score.set(r.id, { r, s: 1 / (k + i + 1) });
  });
  return [...score.values()].sort((a, b) => b.s - a.s || a.r.title.localeCompare(b.r.title, "ko")).map((x) => x.r);
}

export type Period = "all" | "week" | "month" | "year";
export interface MemFilter { period: Period; kinds: MemKind[]; origins: MemOrigin[] }
export const noFilter: MemFilter = { period: "all", kinds: [], origins: [] };
const DAY = 86_400_000;
export function applyMemFilter(rs: readonly MemResult[], f: MemFilter, now: number): MemResult[] {
  const since = f.period === "week" ? now - 7 * DAY : f.period === "month" ? now - 31 * DAY : f.period === "year" ? now - 366 * DAY : null;
  return rs.filter((r) =>
    (!f.kinds.length || f.kinds.includes(r.kind)) &&
    (!f.origins.length || f.origins.includes(r.origin)) &&
    (since === null || (r.date !== null && new Date(r.date).getTime() >= since)));
}

/** the source lanes of the space view, front to back */
export const LANES = ["메모", "PDF·파일", "웹", "이미지", "NAS"] as const;
export function laneOf(r: Pick<MemResult, "kind" | "origin">): number {
  if (r.kind === "note") return 0;
  if (r.origin === "nas") return 4;
  if (r.kind === "link") return 2;
  if (r.kind === "image") return 3;
  return 1;
}

export interface SpacePoint { id: string; x: number; y: number; z: number; undated: boolean }
/**
 * Positions with a meaning: x from the date (oldest left, newest right; undated items in their own strip at the far
 * left), z from the source lane, y from the result's rank when there is a search (top result highest) and flat
 * otherwise. Same data → same positions.
 */
export function spaceLayout(rs: readonly MemResult[], ranked: boolean, width = 20, depth = 8, height = 4): SpacePoint[] {
  const times = rs.map((r) => (r.date ? new Date(r.date).getTime() : NaN)).filter((t) => !Number.isNaN(t));
  const lo = Math.min(...times), hi = Math.max(...times);
  const span = hi - lo || 1;
  const n = rs.length;
  return rs.map((r, i) => {
    const t = r.date ? new Date(r.date).getTime() : NaN;
    const undated = Number.isNaN(t);
    const x = undated ? -width / 2 - 1.5 : -width / 2 + ((t - lo) / span) * width;
    const z = -depth / 2 + (laneOf(r) / (LANES.length - 1)) * depth;
    const y = ranked && n > 1 ? (1 - i / (n - 1)) * height : 0;
    return { id: r.id, x, y, z, undated };
  }).reduce<SpacePoint[]>((out, p) => {
    // items of the same day in the same lane would sit on one spot: lay them side by side, in result order
    const same = out.filter((q) => q.z === p.z && Math.abs(q.x - p.x) < 0.3 && q.undated === p.undated).length;
    out.push(same ? { ...p, x: p.x + same * 0.55 } : p);
    return out;
  }, []);
}

/** month ticks for the time axis, between the oldest and newest dates */
export function monthTicks(rs: readonly MemResult[], width = 20): { x: number; label: string }[] {
  const times = rs.map((r) => (r.date ? new Date(r.date).getTime() : NaN)).filter((t) => !Number.isNaN(t));
  if (!times.length) return [];
  const lo = Math.min(...times), hi = Math.max(...times), span = hi - lo || 1;
  const out: { x: number; label: string }[] = [];
  const d = new Date(lo); d.setDate(1); d.setHours(0, 0, 0, 0);
  if (d.getTime() < lo) d.setMonth(d.getMonth() + 1);
  for (let guard = 0; d.getTime() <= hi && guard < 48; guard++) {
    out.push({ x: -width / 2 + ((d.getTime() - lo) / span) * width, label: `${d.getMonth() === 0 ? `${d.getFullYear()}년 ` : ""}${d.getMonth() + 1}월` });
    d.setMonth(d.getMonth() + 1);
  }
  return out.length ? out : [{ x: -width / 2, label: `${new Date(lo).getMonth() + 1}월 ${new Date(lo).getDate()}일` }];
}
