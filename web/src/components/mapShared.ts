import type { MapData, MapLink, MapNode } from "../../shared/types.ts";
import { KIND } from "./ui.tsx";

// Kept apart from MapView so the search workspace can use them without loading three.js up front.
export type NodeKind = MapNode["kind"];
// colour = what kind of thing it is (where it lives is already shown by the group it sits in)
export const KIND_COLOR: Record<"light" | "dark", Record<NodeKind, string>> = {
  light: { pdf: "#c4443f", image: "#d9730d", text: "#448361", link: "#9065b0", file: "#8a8884", note: "#c14c8a" },
  dark: { pdf: "#e06c66", image: "#e89a4f", text: "#6aa786", link: "#b08fd0", file: "#a5a3a0", note: "#de86b8" },
};
// on the map "메모" is a ReFind memo, so the text-file kind is just "텍스트" here
export const kindName = (k: NodeKind) => (k === "note" ? "메모" : k === "text" ? "텍스트" : KIND[k].label);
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
