import type { MapNode } from "../../shared/types.ts";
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
// pure link helpers live in shared/ so server-side tests can use them too
export { mapConnections, strength, why } from "../../shared/mapLinks.ts";
