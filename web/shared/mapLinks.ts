// How strongly two documents on the map are tied, and why (no UI imports: used by tests and the map).
import type { MapData, MapLink } from "./types.ts";

export const strength = (l: MapLink) => (l.type === "same" ? 1 : l.type === "evidence" ? 0.9 : l.score);
export const why = (l: MapLink) => (l.type === "same" ? "같은 파일" : l.type === "evidence" ? "메모 근거" : `${Math.round(l.score * 100)}% 비슷`);

export function mapConnections(data: MapData) {
  const links = new Map<string, MapLink[]>();
  for (const link of data.links) {
    for (const id of [link.a, link.b]) {
      const existing = links.get(id);
      if (existing) existing.push(link);
      else links.set(id, [link]);
    }
  }
  return links;
}

/**
 * Documents tied to the top search results that the search itself did not list (they may not contain the words):
 * the strongest tie wins, a stored-twice copy is not a new document, and weak similarity is left out.
 */
export function alsoTied(seeds: string[], links: Map<string, MapLink[]>, listed: Set<string>, opts: { min?: number; limit?: number; keep?: (id: string) => boolean } = {}) {
  const { min = 0.2, limit = 5, keep = () => true } = opts;
  const best = new Map<string, { id: string; link: MapLink; from: string }>();
  for (const seed of seeds) {
    for (const link of links.get(seed) ?? []) {
      const id = link.a === seed ? link.b : link.a;
      if (link.type === "same" || listed.has(id) || strength(link) < min || !keep(id)) continue;
      const had = best.get(id);
      if (!had || strength(link) > strength(had.link)) best.set(id, { id, link, from: seed });
    }
  }
  return [...best.values()].sort((x, y) => strength(y.link) - strength(x.link)).slice(0, limit);
}

/**
 * What the memo's connection picture shows: the originals it quotes (at most `draw` of them drawn) and documents
 * tied to any of them that the memo does not quote yet. Every quoted original — drawn or not — and the memo itself
 * stay out of the "not quoted yet" list; a tie found through an original that is not drawn has `from: null`
 * (it is drawn from the memo instead).
 */
export function memoTies<N extends { id: string }>(memoId: string, cited: string[], byId: Map<string, N>, links: Map<string, MapLink[]>, opts: { draw?: number; min?: number; limit?: number } = {}) {
  const { draw = 6, min = 0.25, limit = 6 } = opts;
  const all = [...new Set(cited)].filter((id) => id !== memoId).map((id) => byId.get(id)).filter((n): n is N => !!n);
  const inner = all.slice(0, draw);
  const drawn = new Set(inner.map((n) => n.id));
  const listed = new Set([memoId, ...cited]);
  const related = alsoTied(all.map((n) => n.id), links, listed, { min, limit })
    .map((r) => ({ ...r, from: drawn.has(r.from) ? r.from : null, node: byId.get(r.id) }))
    .filter((r): r is typeof r & { node: N } => !!r.node);
  return { inner, related };
}
