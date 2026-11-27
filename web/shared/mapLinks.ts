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
