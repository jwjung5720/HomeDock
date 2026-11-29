// Where things sit on the 3D map and which documents are shown, kept apart from MapView so it can be tested.
// The map opens in three steps: everything (ReFind in the middle, one point per place around it) →
// one place (its documents spread around it) → one document (its strongest ties, wherever they are).
import * as THREE from "three";
import type { MapData, MapLink } from "./types.ts";
import { strength } from "./mapLinks.ts";

/** documents shown around an opened place; a place with more says "외 N개" */
export const GROUP_CAP = 40;
/** ties shown for the chosen document */
export const TIE_CAP = 10;
/** search matches shown before any place is opened */
export const MATCH_CAP = 6;

export type GroupSpot = { center: THREE.Vector3; radius: number; count: number; order: number };

const GAP = 0.9;
const groupRadius = (count: number) => 1.1 + Math.sqrt(Math.min(count, GROUP_CAP)) * 0.42;

/** The documents of one place in the order they are shown: most connected first, then the newest. */
export function shownInGroup(data: MapData, groupId: string, connections: Map<string, MapLink[]>): string[] {
  return data.nodes
    .filter((n) => n.group === groupId)
    .sort((a, b) => (connections.get(b.id)?.length ?? 0) - (connections.get(a.id)?.length ?? 0) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .slice(0, GROUP_CAP)
    .map((n) => n.id);
}

/**
 * Fixed places: ReFind at the origin, the places on one tilted ring around it (spaced by their size,
 * every other one a step higher, so the places stand at different heights and read as 3D),
 * each place's documents on shells around the place, all above one floor. The same data always gives the same positions.
 */
export function stepLayout(data: MapData) {
  const radii = data.groups.map((g) => groupRadius(g.count));
  const maxR = Math.max(0.8, ...radii);
  const arc = radii.reduce((sum, r) => sum + 2 * r + GAP, 0);
  const ring = Math.max(3.2, maxR + 1.8, arc / (2 * Math.PI));
  const groups = new Map<string, GroupSpot>();
  let walked = 0;
  data.groups.forEach((g, i) => {
    const r = radii[i];
    const angle = -Math.PI / 2 + ((walked + r + GAP / 2) / Math.max(arc, 1e-6)) * 2 * Math.PI;
    walked += 2 * r + GAP;
    // the ring leans (high at the back right, low at the front left) and alternate places step up or down
    const lift = data.groups.length > 1 ? Math.sin(angle + Math.PI / 4) * ring * 0.3 + (i % 2 ? 0.55 : -0.45) : 0;
    groups.set(g.id, { center: new THREE.Vector3(Math.cos(angle) * ring, lift, Math.sin(angle) * ring), radius: r, count: g.count, order: i });
  });

  // shown documents first, so the ones on screen get the inner shell
  const connections = new Map<string, number>();
  for (const l of data.links) for (const id of [l.a, l.b]) connections.set(id, (connections.get(id) ?? 0) + 1);
  const byGroup = new Map<string, string[]>();
  for (const n of [...data.nodes].sort((a, b) => (connections.get(b.id) ?? 0) - (connections.get(a.id) ?? 0) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))) {
    const list = byGroup.get(n.group);
    if (list) list.push(n.id);
    else byGroup.set(n.group, [n.id]);
  }
  const positions = new Map<string, THREE.Vector3>();
  for (const [groupId, ids] of byGroup) {
    const spot = groups.get(groupId);
    if (!spot) continue;
    ids.forEach((id, i) => {
      const shell = Math.floor(i / GROUP_CAP);
      const k = i % GROUP_CAP;
      const n = Math.min(GROUP_CAP, ids.length - shell * GROUP_CAP);
      // a Fibonacci sphere, flattened only a little so it still looks round
      const y = n === 1 ? 0 : 1 - ((k + 0.5) / n) * 2;
      const around = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = k * Math.PI * (3 - Math.sqrt(5)) + spot.order;
      const r = spot.radius * (1 + shell * 0.35);
      positions.set(id, spot.center.clone().add(new THREE.Vector3(Math.cos(theta) * around * r, y * r * 0.85, Math.sin(theta) * around * r)));
    });
  }
  // the floor sits under the lowest document, where drop lines and shadows land
  let low = 0;
  for (const p of positions.values()) low = Math.min(low, p.y);
  for (const g of groups.values()) low = Math.min(low, g.center.y - g.radius * 0.85);
  return { groups, positions, span: ring + maxR, floor: low - 1.1 };
}

/** The documents drawn for the current step. Nothing at the top level; places are drawn separately. */
export function visibleNodes(a: {
  data: MapData;
  connections: Map<string, MapLink[]>;
  group: string | null;
  node: string | null;
  matches: string[] | null;
}): Set<string> {
  const shown = new Set<string>();
  if (a.group) for (const id of shownInGroup(a.data, a.group, a.connections)) shown.add(id);
  if (a.node) {
    shown.add(a.node);
    for (const id of topTies(a.node, a.connections)) shown.add(id);
  }
  if (a.matches) for (const id of a.matches.slice(0, MATCH_CAP)) shown.add(id);
  return shown;
}

/** The chosen document's strongest ties, strongest first. */
export function topTies(id: string, connections: Map<string, MapLink[]>): string[] {
  const seen = new Set<string>();
  return [...(connections.get(id) ?? [])]
    .sort((x, y) => strength(y) - strength(x))
    .map((l) => (l.a === id ? l.b : l.a))
    .filter((other) => other !== id && !seen.has(other) && (seen.add(other), true))
    .slice(0, TIE_CAP);
}
