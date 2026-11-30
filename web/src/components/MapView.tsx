import { ArrowLeft, ArrowUpRight, Focus, Minus, Plus, Search, Shapes, Spline, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MapData, MapLink, MapNode } from "../../shared/types.ts";
import { api } from "../api.ts";
import { useDark } from "./ui.tsx";
import { kindName, mapConnections, strength, why, type NodeKind } from "./mapShared.ts";
import { titleKey } from "../../shared/distinguish.ts";
import { GROUP_CAP, TIE_CAP, stepLayout, topTies, visibleNodes } from "../../shared/mapStructure.ts";

/** "211 80% 45%" (a CSS token) → a colour three.js understands */
const token = (name: string) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim().split(/\s+/);
  return v.length === 3 ? `hsl(${v[0]}, ${v[1]}, ${v[2]})` : "#888";
};
const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase();
/** a title as people read it: two documents with the same one are told apart on the map */
const sameName = (title: string) => title.normalize("NFC").trim().toLocaleLowerCase();
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const folderOf = (n: MapNode): string[] => {
  if (n.where.type === "nas") return n.where.detail.split(/[\\/]+/).filter(Boolean).slice(0, -1);
  if (n.where.type === "web") { try { return [new URL(n.where.detail).host]; } catch { return [n.where.label]; } }
  return [n.where.label];
};
/**
 * For documents whose names are the same, one cue that tells each apart: the shortest end of its folder no
 * same-named document shares, or else when it was saved.
 */
function twinCues(nodes: readonly MapNode[]): Map<string, string> {
  const byName = new Map<string, MapNode[]>();
  for (const n of nodes) {
    const k = sameName(n.title);
    if (!k) continue;
    byName.set(k, [...(byName.get(k) ?? []), n]);
  }
  const out = new Map<string, string>();
  for (const same of byName.values()) {
    if (same.length < 2) continue;
    const folders = same.map(folderOf);
    same.forEach((n, i) => {
      const mine = folders[i];
      for (let k = 1; k <= mine.length; k++) {
        const tail = mine.slice(-k).join("/");
        if (folders.every((f, j) => j === i || f.slice(-k).join("/") !== tail)) { out.set(n.id, tail); return; }
      }
      out.set(n.id, when(n.date) || mine.join("/"));
    });
  }
  return out;
}

// Two looks that follow the app theme. Light: a matte architectural model on the workspace's paper
// (neutral scene, colour only where it means something). Dark: the "memory space" of the v4 design.
type Palette = { light: boolean; bg: string; muted: string; dim: string; line: string; accent: string; mint: string; purple: string; root: string; kind: Record<NodeKind, string>; groups: string[] };
const LIGHT: Palette = {
  light: true, bg: "#eef0f3", muted: "#5c6675", dim: "#9aa3b1", line: "#7d8796", accent: "#375dcc", mint: "#2b8a6e", purple: "#7a52b8", root: "#26334b",
  kind: { pdf: "#a86f12", image: "#b9532e", text: "#375dcc", link: "#7a52b8", file: "#5d7190", note: "#2b8a6e" },
  groups: ["#375dcc", "#2b8a6e", "#a86f12", "#7a52b8", "#5d7190", "#b9532e", "#2f7f9e", "#8a7a3a"],
};
const DARK: Palette = {
  light: false, bg: "#0b1018", muted: "#94a3b8", dim: "#66778d", line: "#66778d", accent: "#86abf4", mint: "#8bcfbb", purple: "#b8a3e0", root: "#94a3b8",
  kind: { pdf: "#dfbd83", image: "#e6a582", text: "#86abf4", link: "#b8a3e0", file: "#9fb5d4", note: "#8bcfbb" },
  groups: ["#86abf4", "#8bcfbb", "#dfbd83", "#b8a3e0", "#9fb5d4", "#e3a7a0", "#a7d0e8", "#c9b98a"],
};
const groupColor = (P: Palette, i: number) => P.groups[i % P.groups.length];
/** a clay matcap drawn in code: light from the upper left, a warm bounce from below, darker rim */
function clayMatcap() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const base = g.createRadialGradient(46, 40, 4, 64, 64, 64);
  base.addColorStop(0, "#ffffff");
  base.addColorStop(0.5, "#f4f3f0");
  base.addColorStop(0.82, "#dad7d1");
  base.addColorStop(1, "#b3afa8");
  g.fillStyle = base;
  g.fillRect(0, 0, 128, 128);
  const bounce = g.createRadialGradient(70, 118, 0, 70, 118, 46);
  bounce.addColorStop(0, "rgba(255,236,214,.45)");
  bounce.addColorStop(1, "rgba(255,236,214,0)");
  g.fillStyle = bounce;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** a round soft light, drawn once on a small canvas */
/** the camera lens, and how much closer the camera stands than with the old 42° lens to frame the same things */
const FOV = 52;
const LENS = Math.tan(THREE.MathUtils.degToRad(21)) / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.25, "rgba(255,255,255,.45)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
/** a gentle arc from a to b, as line-segment pairs */
function arc(a: THREE.Vector3, b: THREE.Vector3, bend = 0.18) {
  const m = a.clone().add(b).multiplyScalar(0.5);
  m.add(new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).multiplyScalar(bend * 0.3));
  m.y += a.distanceTo(b) * bend * 0.25;
  const pts = new THREE.QuadraticBezierCurve3(a, m, b).getPoints(14);
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length - 1; i++) out.push(pts[i], pts[i + 1]);
  return out;
}

type Viewport = {
  group: (id: string | null) => void;
  node: (id: string | null, center?: boolean) => void;
  matches: (ids: Set<string> | null) => void;
  zoom: (factor: number) => void;
  lines: (visible: boolean) => void;
  frameLinks: () => void;
  back: () => void;
  hover: (id: string | null) => void;
};

type ViewState = {
  camera: THREE.Vector3;
  target: THREE.Vector3;
  group: string | null;
  node: string | null;
  query: string;
  fitted: boolean;
};

/**
 * `embedded`: the map alone, filling its parent — the search workspace supplies its own search, selection panel and key help.
 * `onSelect` reports every change of the selected dot (also when it is chosen on the map itself).
 */
export default function MapView({ data, selected, onOpen, onCompare, embedded = false, onSelect, marked }: { data: MapData; selected: string | null; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void; embedded?: boolean; onSelect?: (id: string | null) => void; marked?: string[] }) {
  const dark = useDark();
  const P = dark ? DARK : LIGHT;
  const hostRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const viewport = useRef<Viewport | null>(null);
  const rightPress = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [showLines, setShowLines] = useState(true);
  const [query, setQuery] = useState("");
  const currentQuery = useRef("");
  const [remote, setRemote] = useState<{ query: string; ids: string[] } | null>(null);
  const [suggest, setSuggest] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [legend, setLegend] = useState(false); // phones only; wider screens always show it
  const asideRef = useRef<HTMLElement>(null);
  const cursor = useRef(-1);
  const layout = useMemo(() => stepLayout(data), [data]);
  const byId = useMemo(() => new Map(data.nodes.map((node) => [node.id, node])), [data]);
  const connections = useMemo(() => mapConnections(data), [data]);
  const twins = useMemo(() => twinCues(data.nodes), [data]);
  const active = id ? byId.get(id) : undefined;
  const q = query.trim();
  const matches = useMemo(() => {
    if (!q) return [];
    const terms = fold(q).split(/\s+/);
    const local = data.nodes.filter((node) => {
      const text = fold([node.title, node.group, node.where.detail].join(" "));
      return terms.every((term) => text.includes(term));
    }).map((node) => node.id);
    return [...new Set([...local, ...(remote?.query === q ? remote.ids : [])])];
  }, [data, q, remote]);
  const related = (id ? connections.get(id) ?? [] : []).map((link) => ({
    link,
    node: byId.get(link.a === id ? link.b : link.a),
  })).filter((entry): entry is { link: MapLink; node: MapNode } => !!entry.node).sort((a, b) => strength(b.link) - strength(a.link));
  const kindCounts = useMemo(() => data.nodes.reduce<Record<string, number>>((acc, n) => ((acc[n.kind] = (acc[n.kind] || 0) + 1), acc), {}), [data]);
  // names that occur more than once among the selected document and its connections
  const alike = new Set<string>();
  {
    const seen = new Set<string>();
    for (const n of [active, ...related.map((r) => r.node)]) {
      const k = n ? titleKey(n.title) : "";
      if (!k) continue;
      if (seen.has(k)) alike.add(k);
      seen.add(k);
    }
  }

  const changeQuery = (value: string) => {
    currentQuery.current = value;
    setQuery(value);
  };

  useEffect(() => {
    const host = hostRef.current;
    const labels = labelRef.current;
    if (!host || !labels) return;
    const { groups, positions, span, floor } = layout;
    const nodes = data.nodes.filter((node) => positions.has(node.id));
    const validLinks = data.links.filter((link) => positions.has(link.a) && positions.has(link.b));
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return;
    }
    const canvas = renderer.domElement;
    canvas.className = "absolute inset-0 h-full w-full touch-none";
    canvas.style.cursor = "grab";
    host.prepend(canvas);
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    const scene = new THREE.Scene();
    // a wider lens than before: near things look bigger than far ones, which is most of the depth
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, Math.max(120, span * 12));
    camera.position.set(0, span * 2, span * 1.5);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.16;
    controls.minPolarAngle = 0.12;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 1.6;
    controls.maxDistance = span * 8;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

    // colours: the "memory space" of the v4 design
    const bg = new THREE.Color(P.bg);
    const muted = new THREE.Color(P.dim);
    const primary = new THREE.Color(P.accent);
    // depth: far dots and lines fade into the background (adjusted to the camera distance every frame)
    scene.fog = new THREE.Fog(bg, 4, 30);
    const degree = new Map(nodes.map((n) => [n.id, new Set((connections.get(n.id) ?? []).map((l) => (l.a === n.id ? l.b : l.a))).size]));
    const baseScale = (id: string) => 0.85 + Math.min(0.8, Math.sqrt(degree.get(id) ?? 0) * 0.3);
    // lit balls instead of flat discs: shading and one ball hiding another show which is nearer
    // light: a clay matcap (no lights needed); dark: lit Lambert balls in space
    const matcap = P.light ? clayMatcap() : null;
    if (!P.light) {
      scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x10151f, 2.4));
      const sun = new THREE.DirectionalLight(0xffffff, 1.9);
      sun.position.set(-3, 6, 4);
      scene.add(sun);
    }
    const lit = (color?: THREE.Color): THREE.MeshMatcapMaterial | THREE.MeshLambertMaterial => matcap ? new THREE.MeshMatcapMaterial({ ...(color && { color }), matcap }) : new THREE.MeshLambertMaterial({ ...(color && { color }), emissive: 0x1a2232 });
    const pointGeo = new THREE.SphereGeometry(0.075, 20, 14);
    const pointMat = lit();
    const mesh = new THREE.InstancedMesh(pointGeo, pointMat, nodes.length);
    mesh.frustumCulled = false;
    scene.add(mesh);
    // a soft light around each shown dot (additive, so black = off)
    const glowTex = glowTexture();
    const makeGlow = (count: number, size: number) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
      const points = new THREE.Points(geometry, new THREE.PointsMaterial({ size, map: glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      points.frustumCulled = false;
      scene.add(points);
      return points;
    };
    const glow = makeGlow(nodes.length, 0.95);
    const hubGlow = makeGlow(groups.size, 1.6);
    // additive light vanishes on paper: the light look marks things by size, colour and the ring instead
    glow.visible = hubGlow.visible = !P.light;
    // ReFind in the middle, one hub per place on a ring around it, an arc from the middle to each place
    const origin = new THREE.Vector3();
    const hubGeo = new THREE.SphereGeometry(0.1, 24, 16);
    // a rounded disc, 0.06 thick: profile turned around the vertical axis
    const plinthGeo = new THREE.LatheGeometry([
      new THREE.Vector2(0, -0.03), new THREE.Vector2(0.17, -0.03), new THREE.Vector2(0.185, -0.02), new THREE.Vector2(0.19, 0), new THREE.Vector2(0.185, 0.02), new THREE.Vector2(0.17, 0.03), new THREE.Vector2(0, 0.03),
    ], 40);
    const rimGeo = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 48 }, (_, k) => new THREE.Vector3(Math.cos((k / 48) * Math.PI * 2) * 0.172, 0.031, Math.sin((k / 48) * Math.PI * 2) * 0.172)));
    const rims: THREE.LineLoop[] = [];
    const rootMat = lit(new THREE.Color(P.root));
    const root = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), rootMat);
    scene.add(root);
    const groupsVisuals = [...groups].map(([id, group], i) => {
      const color = new THREE.Color(groupColor(P, i));
      // light: a place is a small round plinth (pale top in its colour, a coloured rim); dark: a lit ball
      const material = lit(P.light ? color.clone().lerp(new THREE.Color("#ffffff"), 0.72) : color.clone());
      const hub = new THREE.Mesh(P.light ? plinthGeo : hubGeo, material);
      hub.position.copy(group.center);
      if (P.light) hub.scale.setScalar(1.6 + Math.sqrt(group.count) * 0.18);
      scene.add(hub);
      if (P.light) {
        const rim = new THREE.LineLoop(rimGeo, new THREE.LineBasicMaterial({ color }));
        rim.position.copy(group.center);
        rim.scale.copy(hub.scale);
        scene.add(rim);
        rims.push(rim);
      }
      (hubGlow.geometry.getAttribute("position") as THREE.BufferAttribute).setXYZ(i, group.center.x, group.center.y, group.center.z);
      const spokeMaterial = new THREE.LineBasicMaterial({ color, opacity: 0.36, transparent: true, depthWrite: false });
      const geometry = new THREE.BufferGeometry().setFromPoints(arc(origin, group.center));
      scene.add(new THREE.LineSegments(geometry, spokeMaterial));
      return { id, color, tint: material.color.clone(), material, spokeMaterial, geometry };
    });
    hubGlow.geometry.getAttribute("position").needsUpdate = true;
    // a faint floor under everything: rings and spokes that narrow with distance give the ground a perspective
    const floorLines: THREE.Vector3[] = [];
    const reach = span * 1.05;
    for (let r = reach / 4; r <= reach + 1e-6; r += reach / 4)
      for (let k = 0; k < 72; k++) {
        const a0 = (k / 72) * Math.PI * 2, a1 = ((k + 1) / 72) * Math.PI * 2;
        floorLines.push(new THREE.Vector3(Math.cos(a0) * r, floor, Math.sin(a0) * r), new THREE.Vector3(Math.cos(a1) * r, floor, Math.sin(a1) * r));
      }
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      floorLines.push(new THREE.Vector3(Math.cos(a) * reach * 0.25, floor, Math.sin(a) * reach * 0.25), new THREE.Vector3(Math.cos(a) * reach, floor, Math.sin(a) * reach));
    }
    const floorGrid = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(floorLines), new THREE.LineBasicMaterial({ color: muted, opacity: P.light ? 0.28 : 0.1, transparent: true, depthWrite: false }));
    scene.add(floorGrid);
    // light: the model stands on a round paper board a shade lighter than the page
    const board = new THREE.Mesh(new THREE.CircleGeometry(reach * 1.04, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#f7f7f4", depthWrite: false }));
    board.position.y = floor - 0.004;
    board.renderOrder = -2;
    board.visible = P.light;
    scene.add(board);
    // a thin line from each place (and the chosen document) straight down to the floor, with a soft shadow where it lands
    const drops = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: muted, opacity: P.light ? 0.55 : 0.32, transparent: true, depthWrite: false }));
    drops.frustumCulled = false;
    scene.add(drops);
    const shadowGeo = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({ color: P.light ? 0x232c3b : 0x000000, map: glowTex, transparent: true, opacity: P.light ? 0.2 : 0.85, depthWrite: false });
    const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, groups.size + 2 + TIE_CAP);
    shadows.frustumCulled = false;
    shadows.renderOrder = -1;
    scene.add(shadows);
    const grounded = (spots: { p: THREE.Vector3; size: number }[]) => {
      drops.geometry.dispose();
      drops.geometry = new THREE.BufferGeometry().setFromPoints(spots.flatMap(({ p }) => [p, new THREE.Vector3(p.x, floor, p.z)]));
      for (let i = 0; i < shadows.count; i++) {
        const spot = spots[i];
        // higher things cast a wider, softer shadow
        const s = spot ? spot.size * (1 + (spot.p.y - floor) * 0.08) : 0;
        shadows.setMatrixAt(i, matrix.makeScale(s, 1, s).setPosition(spot ? spot.p.x : 0, floor + 0.005, spot ? spot.p.z : 0));
      }
      shadows.instanceMatrix.needsUpdate = true;
    };
    // from the opened place to each document shown around it
    const branches = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: muted, opacity: 0.38, transparent: true, depthWrite: false }));
    branches.frustumCulled = false;
    scene.add(branches);
    const pointsFor = (links: MapLink[]) => links.flatMap((link) => arc(positions.get(link.a)!, positions.get(link.b)!, 0.1));
    // the chosen item's ties by kind: memo evidence mint, same file blue, similar text dashed lavender
    const strongSame = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: primary, opacity: 0.75, transparent: true }));
    const strongSimilar = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: new THREE.Color(P.purple), opacity: 0.7, transparent: true, dashSize: 0.09, gapSize: 0.08 }));
    const strongEvidence = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: new THREE.Color(P.mint), opacity: 0.85, transparent: true }));
    const strongs = [strongSame, strongSimilar, strongEvidence];
    for (const l of strongs) l.frustumCulled = false;
    scene.add(...strongs);
    // a ring that always faces the camera marks the selected dot
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.163, 64), new THREE.MeshBasicMaterial({ color: primary, transparent: true, opacity: 0.95, depthTest: false, fog: false }));
    halo.renderOrder = 10;
    halo.visible = false;
    scene.add(halo);
    // light: near-white balls with a pastel tint of their kind; dark: the kind colour itself
    const colors = nodes.map((node) => new THREE.Color(P.kind[node.kind] ?? P.kind.file).lerp(new THREE.Color("#ffffff"), P.light ? 0.5 : 0));
    const neutral = muted.clone().lerp(bg, 0.45);
    const black = new THREE.Color(0, 0, 0);
    const tmpColor = new THREE.Color();
    const matrix = new THREE.Matrix4();

    let activeGroup: string | null = null;
    let activeId: string | null = null;
    let hotId: string | null = null;
    let searchMatches: Set<string> | null = null;
    let lines = true;
    let neighbors = new Set<string>();
    let dirty = true;
    // Frames are drawn only when something changed or moves (camera flight, spin, damping); a resting map asks for none.
    let raf = 0;
    let started = false;
    let last = 0;
    let inTick = false;
    let fresh = true; // the first frame after a rest steps the controls by one ordinary frame, not by the rest's length
    let tick: (now: number) => void = () => {};
    const wake = () => {
      if (raf || !started || document.hidden) return;
      if (!inTick) fresh = true;
      raf = requestAnimationFrame((now) => tick(now));
    };
    const invalidate = () => {
      dirty = true;
      wake();
    };
    const sizes = new Map<string, { w: number; h: number }>();
    let focusId: string | null = null; // the label keyboard focus is on
    let visible = new Set<string>();
    const selectable = (node: MapNode) => visible.has(node.id);

    let afterPaint = () => {};
    const paint = () => {
      invalidate();
      afterPaint();
      visible = visibleNodes({ data, connections, group: activeGroup, node: activeId, matches: searchMatches ? [...searchMatches] : null });
      for (const l of strongs) l.visible = lines && !!activeId;
      const hits = searchMatches && new Set([...searchMatches].map((id) => byId.get(id)?.group));
      for (const visual of groupsVisuals) {
        const focused = activeGroup === visual.id;
        const quiet = (!!activeGroup && !focused) || (!!hits && !hits.has(visual.id));
        visual.material.color.copy(visual.tint).lerp(bg, quiet ? 0.6 : 0);
        visual.spokeMaterial.opacity = focused ? 0.4 : quiet ? 0.095 : 0.36;
        const g = groupsVisuals.indexOf(visual);
        tmpColor.copy(visual.color).multiplyScalar(focused ? 0.6 : quiet ? 0.12 : 0.4);
        (hubGlow.geometry.getAttribute("color") as THREE.BufferAttribute).setXYZ(g, tmpColor.r, tmpColor.g, tmpColor.b);
      }
      hubGlow.geometry.getAttribute("color").needsUpdate = true;
      const openColor = groupsVisuals.find((v) => v.id === activeGroup)?.color;
      if (openColor) (branches.material as THREE.LineBasicMaterial).color.copy(openColor);
      branches.geometry.dispose();
      branches.geometry = new THREE.BufferGeometry().setFromPoints(
        activeGroup && groups.has(activeGroup) ? nodes.filter((n) => n.group === activeGroup && visible.has(n.id)).flatMap((n) => arc(groups.get(activeGroup!)!.center, positions.get(n.id)!, 0.08)) : [],
      );
      branches.visible = lines;
      nodes.forEach((node, i) => {
        const shown = selectable(node);
        const k = baseScale(node.id);
        const scale = !shown ? 0 : k * (node.id === activeId ? 1.45 : node.id === hotId ? 1.3 : neighbors.has(node.id) ? 1.15 : 1);
        const p = positions.get(node.id)!;
        mesh.setMatrixAt(i, matrix.makeScale(scale, scale, scale).setPosition(p));
        mesh.setColorAt(i, shown ? colors[i] : neutral);
        const important = node.id === activeId || node.id === hotId || neighbors.has(node.id) || !!searchMatches?.has(node.id);
        (glow.geometry.getAttribute("position") as THREE.BufferAttribute).setXYZ(i, p.x, p.y, p.z);
        tmpColor.copy(shown ? colors[i] : black).multiplyScalar(important ? 0.5 : 0.16);
        (glow.geometry.getAttribute("color") as THREE.BufferAttribute).setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      glow.geometry.getAttribute("position").needsUpdate = true;
      glow.geometry.getAttribute("color").needsUpdate = true;
      const hubSpots = [{ p: origin, size: 0.35 }, ...groupsVisuals.map((v) => ({ p: groups.get(v.id)!.center, size: 0.42 }))];
      const picked = activeId && positions.has(activeId) ? [activeId, ...neighbors].map((nid) => ({ p: positions.get(nid)!, size: 0.24 })) : [];
      grounded([...hubSpots, ...picked]);
      halo.visible = !!activeId && positions.has(activeId);
      if (activeId && positions.has(activeId)) {
        halo.position.copy(positions.get(activeId)!);
        halo.scale.setScalar(baseScale(activeId) * 1.45);
      }
    };

    let width = 1, height = 1;
    let flight: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; start: number } | null = null;
    let fitted = true;
    const direction = new THREE.Vector3(0.3, 0.6, 1).normalize(); // about 30° above the floor: high enough that lines rarely cross, low enough to see heights
    // the part of the map not covered by the floating panels decides how far back the camera stands
    const freeAspect = () => {
      const wide = !embedded && width >= 1000;
      const covered = wide ? (width >= 1280 ? 402 : 362) + (activeId ? 352 : 0) : 0;
      return Math.max(0.5, (width - covered) / height);
    };
    const overviewDistance = () => LENS * span * (freeAspect() < 1 ? 2.6 : 2.2) / Math.min(1, freeAspect());
    // turn slowly for a few seconds after opening (motion is the strongest depth cue), and stop at the first touch
    const stopSpin = () => {
      controls.autoRotate = false;
    };
    controls.autoRotate = !reduceMotion;
    controls.autoRotateSpeed = 0.8;
    const spinTimer = setTimeout(stopSpin, 9000);
    const animateTo = (target: THREE.Vector3, destination: THREE.Vector3) => {
      stopSpin();
      if (reduceMotion) {
        camera.position.copy(destination);
        controls.target.copy(target);
        flight = null;
      } else {
        flight = { from: camera.position.clone(), to: destination, targetFrom: controls.target.clone(), targetTo: target.clone(), start: performance.now() };
      }
      invalidate();
    };
    const move = (target: THREE.Vector3, distance: number, overview = false) => {
      fitted = overview;
      const angle = overview ? direction : camera.position.clone().sub(controls.target).normalize();
      animateTo(target, target.clone().addScaledVector(angle, distance));
    };
    const history: ViewState[] = [];
    const remember = () => {
      history.push({
        camera: (flight?.to ?? camera.position).clone(),
        target: (flight?.targetTo ?? controls.target).clone(),
        group: activeGroup,
        node: activeId,
        query: currentQuery.current,
        fitted,
      });
      if (history.length > 40) history.shift();
      setCanGoBack(true);
    };
    const select = (nodeId: string | null) => {
      activeId = nodeId;
      setId(nodeId);
      neighbors = new Set(nodeId ? topTies(nodeId, connections).filter((other) => positions.has(other)) : []);
      const edges = nodeId ? (connections.get(nodeId) ?? []).filter((link) => neighbors.has(link.a === nodeId ? link.b : link.a)) : [];
      const byType = (t: MapLink["type"]) => edges.filter((l) => l.type === t);
      ([["same", strongSame], ["similar", strongSimilar], ["evidence", strongEvidence]] as const).forEach(([t, line]) => {
        line.geometry.dispose();
        line.geometry = new THREE.BufferGeometry().setFromPoints(pointsFor(byType(t)));
      });
      strongSimilar.computeLineDistances();
      paint();
    };
    // the selected dot in the middle, far enough back that everything tied to it fits the current width
    let following = false; // the camera keeps that framing when the view is resized (the side panel opening, say)
    const selectionFrame = (nodeId: string) => {
      const pts = [nodeId, ...neighbors].map((id) => positions.get(id)).filter((p): p is THREE.Vector3 => !!p);
      const sphere = new THREE.Box3().setFromPoints(pts).getBoundingSphere(new THREE.Sphere());
      return { target: sphere.center, distance: LENS * Math.max(9, (sphere.radius + 1.4) * 3.4 / Math.min(1, freeAspect())) };
    };
    const choose = (nodeId: string | null, center = false) => {
      if (nodeId === activeId) return;
      remember();
      select(nodeId);
      if (!nodeId && activeGroup && groups.has(activeGroup)) {
        const g = groups.get(activeGroup)!;
        following = false;
        move(g.center, LENS * (g.radius * 3.4 / Math.min(1, freeAspect()) + 1.2));
      }
      if (nodeId && positions.has(nodeId)) {
        const node = byId.get(nodeId);
        // the breadcrumb reads 전체 / place / document: choosing a document opens its place
        if (node && node.group !== activeGroup) {
          activeGroup = node.group;
          setGroup(node.group);
        }
        if (center) {
          following = true;
          const f = selectionFrame(nodeId);
          move(f.target, f.distance);
        } else move(positions.get(nodeId)!, camera.position.distanceTo(controls.target));
      }
      paint();
    };
    const chooseGroup = (groupId: string | null, reset = false) => {
      following = false;
      const selectedGroup = groupId ? groups.get(groupId) : null;
      if (!reset && activeGroup === groupId && !activeId && !currentQuery.current) return;
      if (activeGroup || activeId || currentQuery.current || !fitted || selectedGroup) remember();
      activeGroup = selectedGroup ? groupId : null;
      setGroup(activeGroup);
      changeQuery("");
      select(null);
      if (selectedGroup) move(selectedGroup.center, LENS * (selectedGroup.radius * 3.4 / Math.min(1, freeAspect()) + 1.2));
      else move(new THREE.Vector3(), overviewDistance(), true);
    };
    const back = () => {
      following = false;
      const previous = history.pop();
      if (!previous) return;
      activeGroup = previous.group;
      setGroup(previous.group);
      changeQuery(previous.query);
      setSuggest(false);
      select(previous.node);
      setCanGoBack(history.length > 0);
      if (previous.fitted) move(new THREE.Vector3(), overviewDistance(), true);
      else {
        fitted = false;
        animateTo(previous.target, previous.camera);
      }
    };
    const zoom = (factor: number) => {
      stopSpin();
      fitted = false;
      following = false;
      flight = null;
      const delta = camera.position.clone().sub(controls.target);
      delta.setLength(THREE.MathUtils.clamp(delta.length() * factor, controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(delta);
      invalidate();
    };
    viewport.current = {
      group: (id) => chooseGroup(id, id === null),
      node: choose,
      zoom,
      back,
      matches: (ids) => { searchMatches = ids; paint(); },
      hover: (id) => { if (hotId !== id) { hotId = id; paint(); } },
      lines: (visible) => { lines = visible; paint(); },
      frameLinks: () => {
        if (!activeId || !neighbors.size) return;
        const bounds = new THREE.Box3().setFromPoints([activeId, ...neighbors].map((id) => positions.get(id)!));
        const sphere = bounds.getBoundingSphere(new THREE.Sphere());
        remember();
        following = false;
        move(sphere.center, LENS * Math.max(6, (sphere.radius + 0.8) * 3.1 / Math.min(1, freeAspect())));
      },
    };
    // the floating panels cover part of the map: shift the picture so its middle is the middle of what is left
    const centerOffset = () => {
      if (embedded || width < 1000) return 0;
      const left = width >= 1280 ? 402 : 362;
      const right = activeId ? 352 : 0;
      return (left - right) / 2;
    };
    let appliedOffset = NaN;
    const applyOffset = () => {
      const off = centerOffset();
      if (off === appliedOffset) return;
      appliedOffset = off;
      if (off) camera.setViewOffset(width, height, -off, 0, width, height);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
      invalidate();
    };
    const size = () => {
      width = Math.max(1, host.clientWidth);
      height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      appliedOffset = NaN;
      applyOffset();
      camera.updateProjectionMatrix();
      if (fitted) {
        flight = null;
        camera.position.copy(direction).multiplyScalar(overviewDistance());
        controls.target.set(0, 0, 0);
      } else if (following && activeId && positions.has(activeId)) {
        // re-frame for the new width so the neighbours are not cut off by the panel
        const f = selectionFrame(activeId);
        const angle = (flight?.to ?? camera.position).clone().sub(flight?.targetTo ?? controls.target).normalize();
        flight = null;
        controls.target.copy(f.target);
        camera.position.copy(f.target).addScaledVector(angle, f.distance);
      }
      sizes.clear(); // label widths follow the view's width
      invalidate();
    };
    afterPaint = applyOffset;
    const observer = new ResizeObserver(size);
    observer.observe(host);
    size();

    /** fill a name chip (coloured dot · name · small count · second line), only when it changed */
    const chip = (b: HTMLButtonElement, color: string, name: string, small = "", sub = "") => {
      const key = [color, name, small, sub].join("\u0001");
      if (b.dataset.k === key) return;
      b.dataset.k = key;
      const dot = document.createElement("span");
      dot.className = "rf-dot";
      dot.style.background = color;
      const title = document.createElement("span");
      title.className = "rf-t";
      title.textContent = name;
      const parts: Node[] = [dot, title];
      if (small) { const el = document.createElement("small"); el.textContent = small; parts.push(el); }
      if (sub) { const el = document.createElement("span"); el.className = "rf-sub"; el.textContent = sub; parts.push(el); }
      b.replaceChildren(...parts);
    };
    const groupButtons = [...groups].map(([groupId, g], gi) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rf-label rf-cluster";
      chip(b, groupColor(P, gi), groupId, String(g.count));
      b.title = `${groupId} · 자료 ${g.count}개`;
      b.dataset.mapGroup = groupId;
      b.onclick = () => chooseGroup(groupId === activeGroup ? null : groupId);
      labels.appendChild(b);
      return b;
    });
    const rootButton = document.createElement("button");
    rootButton.type = "button";
    rootButton.className = "rf-label rf-root";
    rootButton.textContent = "전체 자료";
    rootButton.dataset.k = "root";
    rootButton.title = "처음 보기 (전체)";
    rootButton.onclick = () => chooseGroup(null, true);
    labels.appendChild(rootButton);
    const pool = Array.from({ length: 24 }, () => {
      const b = document.createElement("button");
      b.type = "button";
      b.hidden = true;
      b.className = "rf-label rf-node";
      labels.appendChild(b);
      return b;
    });
    // A label's size is read from the page once per look (content, selected, folded) and kept: reading every label's
    // width on every frame forces a layout each time. Fonts arriving or the view changing size empty the cache.
    const sizeOf = (b: HTMLButtonElement) => {
      const key = `${b.className}\u0002${b.getAttribute("aria-pressed")}\u0002${b.dataset.k}`;
      let s = sizes.get(key);
      if (!s) {
        if (sizes.size > 3000) sizes.clear();
        s = { w: b.offsetWidth, h: b.offsetHeight };
        sizes.set(key, s);
      }
      return s;
    };
    const onFonts = () => { sizes.clear(); invalidate(); };
    document.fonts?.addEventListener("loadingdone", onFonts);
    const vector = new THREE.Vector3();
    const project = (point: THREE.Vector3) => {
      vector.copy(point).project(camera);
      return { x: (vector.x * 0.5 + 0.5) * width, y: (0.5 - vector.y * 0.5) * height, visible: vector.z >= -1 && vector.z <= 1 };
    };
    // the strip of the map not under the floating panels
    const freeStrip = () => {
      const wide = !embedded && width >= 1000;
      return { left: wide ? (width >= 1280 ? 402 : 362) : 4, right: width - (wide && activeId ? 352 : 4), bottom: height - 4 };
    };
    const inside = (p: ReturnType<typeof project>) => {
      const { left, right, bottom } = freeStrip();
      return p.visible && p.x > left && p.x < right && p.y > 4 && p.y < bottom;
    };
    let screenNodes: { node: MapNode; x: number; y: number }[] = [];
    let screenHubs: { id: string; x: number; y: number }[] = [];
    // a label pushed off its point gets a short line back to it
    const leaders = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    leaders.setAttribute("class", "rf-leaders");
    leaders.setAttribute("aria-hidden", "true");
    labels.prepend(leaders);
    /**
     * Labels keep one on-screen size (no scaling with depth), so the box used to keep them apart is the box drawn
     * and the box that takes the click. Room goes to the selected document, then the one under the pointer or
     * keyboard, then its ties, then the places, then the rest (nearer first). When it runs out the second lines
     * fold first; a label that still has no room is hidden — with its button, so nothing invisible can be clicked.
     */
    const drawLabels = (settled: boolean) => {
      const occupied: { left: number; top: number; right: number; bottom: number }[] = [];
      const lines: string[] = [];
      const strip = freeStrip();
      const minX = strip.left + 4, maxX = strip.right - 4, maxY = strip.bottom - 1;
      // whole pixels once the camera rests (sharp text); while it moves, smooth sub-pixel steps
      const px = (v: number) => (settled ? Math.round(v) : Math.round(v * 4) / 4).toString();
      const place = (b: HTMLButtonElement, x: number, y: number, gap = 12) => {
        b.hidden = false;
        const { w, h } = sizeOf(b);
        const step = Math.max(24, Math.round(h * 0.7));
        for (const side of [1, -1]) {
          const left = Math.max(minX, Math.min(side > 0 ? x + gap : x - gap - w, maxX - w));
          for (const dy of [0, -step, step, -2 * step, 2 * step, -3 * step, 3 * step]) {
            const top = y - h / 2 + dy;
            if (top < 5 || top + h > maxY) continue;
            const rect = { left, top, right: left + w, bottom: top + h };
            if (occupied.some((o) => rect.left < o.right + 5 && rect.right + 5 > o.left && rect.top < o.bottom + 4 && rect.bottom + 4 > o.top)) continue;
            occupied.push(rect);
            b.style.transform = `translate(${px(left)}px, ${px(top)}px)`;
            if (dy) lines.push(side > 0 ? `M${x + 4} ${y}L${left + 2} ${top + h / 2}` : `M${x - 4} ${y}L${left + w - 2} ${top + h / 2}`);
            return true;
          }
        }
        b.hidden = true;
        return false;
      };
      const hits = new Map<string, number>();
      if (searchMatches) for (const id of searchMatches) { const g = byId.get(id)?.group; if (g) hits.set(g, (hits.get(g) ?? 0) + 1); }
      const placeGroups = () => {
        const rootPoint = project(origin);
        if (inside(rootPoint)) place(rootButton, rootPoint.x, rootPoint.y, 12);
        else rootButton.hidden = true;
        const ordered = [...groups.keys()].map((key, i) => ({ key, i }));
        // the opened place first, then places with search hits, then the bigger ones
        ordered.sort((a, b) => Number(b.key === activeGroup) - Number(a.key === activeGroup) || (hits.get(b.key) ?? 0) - (hits.get(a.key) ?? 0) || groups.get(b.key)!.count - groups.get(a.key)!.count);
        screenHubs = [];
        for (const { key, i } of ordered) {
          const g = groups.get(key)!;
          const point = project(g.center.clone().add(new THREE.Vector3(0, 0.18, 0)));
          const b = groupButtons[i];
          if (!inside(point)) { b.hidden = true; continue; }
          screenHubs.push({ id: key, x: point.x, y: point.y });
          const focused = key === activeGroup;
          const n = hits.get(key) ?? 0;
          chip(b, groupColor(P, i), key, n ? `${g.count} · ${n}건` : String(g.count), focused && g.count > GROUP_CAP ? `연결 많은 ${GROUP_CAP}개만 보여요` : "");
          b.setAttribute("aria-pressed", String(focused));
          // quieter in colour rather than see-through, so the name keeps its contrast
          b.toggleAttribute("data-quiet", (!!activeGroup && !focused) || (!!searchMatches && !n));
          place(b, point.x, point.y, 14);
        }
      };
      screenNodes = nodes.filter(selectable).map((node) => ({ node, ...project(positions.get(node.id)!) })).filter(inside);
      const rank = (nid: string) => nid === activeId ? 0 : nid === focusId || nid === hotId ? 1 : neighbors.has(nid) ? 2 : searchMatches?.has(nid) ? 3 : 4;
      const ordered = screenNodes.map((p) => ({ ...p, rank: rank(p.node.id), d: camera.position.distanceToSquared(positions.get(p.node.id)!) }))
        .sort((a, b) => a.rank - b.rank || a.d - b.d)
        .slice(0, pool.length);
      // the same document keeps the same button while it stays on screen (keyboard focus stays on it, nothing re-measured)
      const held = new Map(pool.filter((b) => !b.hidden && b.dataset.mapNode).map((b) => [b.dataset.mapNode!, b]));
      const kept = new Set(ordered.map((c) => held.get(c.node.id)).filter((b): b is HTMLButtonElement => !!b));
      const spare = pool.filter((b) => !kept.has(b));
      const activeName = activeId ? sameName(byId.get(activeId)?.title ?? "") : "";
      const shown = ordered.map((c) => {
        const b = held.get(c.node.id) ?? spare.shift()!;
        const n = c.node;
        const link = activeId && n.id !== activeId ? (connections.get(n.id) ?? []).find((l) => l.a === activeId || l.b === activeId) : undefined;
        // documents with the same name as the chosen one say which copy they are (a folder, or else when)
        const cue = twins.get(n.id);
        const tellApart = cue && (n.id === activeId || sameName(n.title) === activeName) ? cue : "";
        // the chosen one says where it lives; a neighbour says why it is tied; the one under the pointer both
        const sub = n.id === activeId ? tellApart || (n.kind === "note" ? "메모" : n.where.label)
          : link ? [why(link), tellApart].filter(Boolean).join(" · ")
          : n.id === hotId || n.id === focusId ? `연결 ${degree.get(n.id) ?? 0} · ${n.where.label}` : "";
        chip(b, P.kind[n.kind] ?? P.kind.file, n.title, "", sub);
        b.title = tellApart ? `${n.title} · ${tellApart}` : n.title;
        b.dataset.mapNode = n.id;
        b.setAttribute("aria-pressed", String(n.id === activeId));
        b.onclick = () => choose(n.id, true);
        return { ...c, b };
      });
      const used = new Set(shown.map((c) => c.b));
      for (const b of pool) if (!used.has(b)) b.hidden = true;
      const maxLabels = width < 500 ? 6 : 14;
      /** one layout try; labels from `foldFrom` on (in priority order) show their name only */
      const pass = (foldFrom: number) => {
        occupied.length = 0;
        lines.length = 0;
        let placed = 0, missed = 0, groupsPlaced = false;
        for (const [i, c] of shown.entries()) {
          if (!groupsPlaced && c.rank > 2) { placeGroups(); groupsPlaced = true; }
          if (placed >= maxLabels) { c.b.hidden = true; continue; }
          c.b.classList.toggle("rf-fold", i >= foldFrom && c.rank > 0);
          if (place(c.b, c.x, c.y)) placed++;
          else if (c.rank <= 2) missed++;
        }
        if (!groupsPlaced) placeGroups();
        return missed;
      };
      // before a name of the selected document's circle (itself, pointer or keyboard, its ties) has to go,
      // the second lines fold, the least important first; the selected one keeps its own
      // (when folding cannot make room for all of them, the try that shows the most with the fewest folds wins)
      const circle = shown.filter((c) => c.rank <= 2).length;
      let best = { from: circle, missed: Infinity }, lastTry = -1;
      for (let from = circle; from >= Math.min(1, circle); from--) {
        const missed = pass(from);
        lastTry = from;
        if (missed < best.missed) best = { from, missed };
        if (!missed) break;
      }
      if (lastTry !== best.from) pass(best.from);
      leaders.innerHTML = lines.length ? `<path d="${lines.join("")}"/>` : "";
    };

    const pointers = new Set<number>();
    let press: { x: number; y: number; button: number } | null = null;
    const pick = (event: PointerEvent): MapNode | { hub: string } | null => {
      const bounds = canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      let best: MapNode | null = null; // a document, or else a place's hub
      let distance = event.pointerType === "touch" ? 23 : 14;
      for (const point of screenNodes) {
        const d = Math.hypot(point.x - x, point.y - y);
        if (d < distance) { best = point.node; distance = d; }
      }
      if (best) return best;
      for (const hub of screenHubs) if (Math.hypot(hub.x - x, hub.y - y) < distance + 4) return { hub: hub.id };
      return null;
    };
    canvas.addEventListener("pointerdown", (event) => {
      stopSpin();
      pointers.add(event.pointerId);
      press = pointers.size === 1 ? { x: event.clientX, y: event.clientY, button: event.button } : null;
    });
    canvas.addEventListener("pointerup", (event) => {
      if (press?.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 7) {
        const hit = pick(event);
        if (hit && "hub" in hit) chooseGroup(hit.hub === activeGroup ? null : hit.hub);
        else if (hit) choose(hit.id, true);
      }
      press = null;
      pointers.delete(event.pointerId);
    });
    canvas.addEventListener("pointercancel", (event) => { press = null; pointers.delete(event.pointerId); });
    canvas.addEventListener("pointermove", (event) => {
      if (pointers.size) {
        if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 7) {
          flight = null;
          fitted = false;
          following = false;
          press = null;
        }
        return;
      }
      if (event.pointerType === "touch") return;
      const hit = pick(event);
      const node = hit && !("hub" in hit) ? hit : null;
      canvas.style.cursor = hit ? "pointer" : "grab";
      if (hotId === (node?.id ?? null)) return;
      hotId = node?.id ?? null;
      paint();
    });
    canvas.addEventListener("pointerleave", () => {
      if (!hotId) return;
      hotId = null;
      paint();
    });
    // The wheel zooms the map (smoothly for trackpads, which send many small steps); pinch-to-zoom stays for touch.
    // listened on the whole map area, so the wheel also works over the floating name labels
    const onWheel = (event: WheelEvent) => {
      event.stopPropagation();
      event.preventDefault();
      const px = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
      zoom(Math.exp(THREE.MathUtils.clamp(px, -240, 240) * 0.0012));
    };
    host.addEventListener("wheel", onWheel, { capture: true, passive: false });
    canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); setContextLost(true); });
    canvas.addEventListener("webglcontextrestored", () => { setContextLost(false); invalidate(); });

    let moving = false;
    tick = (now: number) => {
      raf = 0;
      inTick = true;
      const delta = fresh ? 1 / 60 : Math.min(0.1, Math.max(0, (now - last) / 1000));
      fresh = false;
      last = now;
      if (flight) {
        const t = Math.min(1, (now - flight.start) / 420);
        const ease = 1 - Math.pow(1 - Math.max(0, t), 3);
        camera.position.lerpVectors(flight.from, flight.to, ease);
        controls.target.lerpVectors(flight.targetFrom, flight.targetTo, ease);
        dirty = true;
        if (t >= 1) flight = null;
      }
      const moved = controls.update(delta) || !!flight;
      const settling = moving && !moved; // one more pass once it stops, to put the labels on whole pixels
      moving = moved;
      if (moved || dirty || settling) {
        dirty = false;
        const d = camera.position.distanceTo(controls.target);
        (scene.fog as THREE.Fog).near = d * 0.75;
        (scene.fog as THREE.Fog).far = d * 2.6;
        halo.quaternion.copy(camera.quaternion);
        renderer.render(scene, camera);
        drawLabels(!moved);
      }
      if (moved || controls.autoRotate) wake();
      inTick = false;
    };
    // dragging and damping move the camera inside the controls: draw when they say it changed
    controls.addEventListener("change", invalidate);
    const onFocusIn = (event: FocusEvent) => {
      const nid = (event.target as HTMLElement).dataset?.mapNode ?? null;
      if (nid !== focusId) { focusId = nid; invalidate(); }
    };
    const onFocusOut = () => { if (focusId) { focusId = null; invalidate(); } };
    labels.addEventListener("focusin", onFocusIn);
    labels.addEventListener("focusout", onFocusOut);
    // a hidden tab draws nothing; coming back draws once
    const onVisibility = () => {
      if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
      else invalidate();
    };
    document.addEventListener("visibilitychange", onVisibility);
    started = true;
    paint();
    return () => {
      started = false;
      cancelAnimationFrame(raf);
      clearTimeout(spinTimer);
      controls.removeEventListener("change", invalidate);
      labels.removeEventListener("focusin", onFocusIn);
      labels.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("visibilitychange", onVisibility);
      document.fonts?.removeEventListener("loadingdone", onFonts);
      floorGrid.geometry.dispose();
      (floorGrid.material as THREE.Material).dispose();
      drops.geometry.dispose();
      (drops.material as THREE.Material).dispose();
      shadowGeo.dispose();
      plinthGeo.dispose();
      rimGeo.dispose();
      for (const r of rims) (r.material as THREE.Material).dispose();
      board.geometry.dispose();
      (board.material as THREE.Material).dispose();
      matcap?.dispose();
      shadowMat.dispose();
      shadows.dispose();
      host.removeEventListener("wheel", onWheel, { capture: true });
      observer.disconnect();
      controls.dispose();
      pointGeo.dispose();
      pointMat.dispose();
      mesh.dispose();
      hubGeo.dispose();
      root.geometry.dispose();
      rootMat.dispose();
      groupsVisuals.forEach(({ material, spokeMaterial, geometry }) => {
        material.dispose();
        spokeMaterial.dispose();
        geometry.dispose();
      });
      branches.geometry.dispose();
      (branches.material as THREE.Material).dispose();
      for (const l of strongs) {
        l.geometry.dispose();
        (l.material as THREE.Material).dispose();
      }
      halo.geometry.dispose();
      (halo.material as THREE.Material).dispose();
      for (const g of [glow, hubGlow]) {
        g.geometry.dispose();
        (g.material as THREE.Material).dispose();
      }
      glowTex.dispose();
      renderer.dispose();
      canvas.remove();
      labels.replaceChildren();
      viewport.current = null;
    };
  }, [data, layout, byId, connections, twins, dark, embedded]);

  useEffect(() => {
    if (selected && byId.has(selected)) viewport.current?.node(selected, true);
  }, [selected, byId, embedded && dark]); // the scene is rebuilt when the theme changes: put the selection back (embedded: the owner holds the truth)
  const reported = useRef<string | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  useEffect(() => {
    if (id === reported.current) return;
    reported.current = id;
    onSelectRef.current?.(id);
  }, [id]);
  // say what was selected (screen readers), and on phones bring the panel under the map into view
  useEffect(() => {
    const n = id ? byId.get(id) : null;
    cursor.current = -1;
    setAnnounce(n ? `${n.title} 선택 · ${kindName(n.kind)} · 이어진 자료 ${(connections.get(n.id) ?? []).length}개` : "");
    if (!n || innerWidth >= 1024) return;
    const t = setTimeout(() => asideRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }), 350);
    return () => clearTimeout(t);
  }, [id, byId, connections]);

  useEffect(() => {
    if (q.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      api.items(q).then((items) => {
        if (live) setRemote({ query: q, ids: items.map((item) => item.id).filter((id) => byId.has(id)) });
      }, () => {});
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [q, byId]);

  useEffect(() => {
    viewport.current?.matches(q ? new Set(matches) : marked?.length ? new Set(marked) : null);
  }, [q, matches, marked, dark]);
  useEffect(() => { viewport.current?.lines(showLines); }, [showLines, data]);

  if (failed) return <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">이 브라우저에서 3D 지도를 그릴 수 없어요. 브라우저의 하드웨어 가속 설정을 확인해 주세요.</p>;

  const jump = (id: string) => {
    setSuggest(false);
    viewport.current?.node(id, true);
  };
  // keys while focus is anywhere in the map (not while typing): Esc deselect, +/− zoom, 0 overview, [ ] previous/next tied item, Backspace map back
  const onKeys = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).matches("input, select, textarea") || e.ctrlKey || e.metaKey || e.altKey) return;
    const v = viewport.current;
    if (!v) return;
    // [ ] point at the tied items one by one (lit on the map and read out), Enter goes to the one pointed at
    const step = (dir: number) => {
      if (!related.length) return;
      const i = cursor.current < 0 ? (dir > 0 ? 0 : related.length - 1) : (cursor.current + dir + related.length) % related.length;
      cursor.current = i;
      const r = related[i];
      v.hover(r.node.id);
      setAnnounce(`${i + 1}/${related.length} · ${r.node.title} · ${why(r.link)} · Enter로 이동`);
    };
    const keys: Record<string, () => void> = {
      Escape: () => (id ? v.node(null) : group ? v.group(null) : undefined), // one step up: document → place → everything
      "+": () => v.zoom(0.78),
      "=": () => v.zoom(0.78),
      "-": () => v.zoom(1.28),
      "0": () => { setSuggest(false); v.group(null); },
      "]": () => step(1),
      "[": () => step(-1),
      Backspace: () => v.back(),
      Enter: () => { if (cursor.current >= 0 && related[cursor.current]) jump(related[cursor.current].node.id); },
    };
    const run = keys[e.key];
    if (!run || (e.key === "Enter" && cursor.current < 0) || (e.key === "Enter" && (e.target as HTMLElement).matches("button")) || (e.key === "Escape" && !id && !group)) return;
    e.preventDefault();
    if (e.key === "Escape") e.stopPropagation();
    run();
  };
  const kinds = (["pdf", "image", "text", "link", "note"] as NodeKind[]).filter((k) => kindCounts[k]);
  const groupIndex = new Map(data.groups.map((g, i) => [g.id, i]));
  const degreeOf = (nodeId: string) => connections.get(nodeId)?.length ?? 0;
  // the panel list: search matches, else the opened place's documents, else the places
  const docList = q
    ? matches.map((m) => byId.get(m)).filter((n): n is MapNode => !!n)
    : group
      ? data.nodes.filter((n) => n.group === group).sort((x, y) => degreeOf(y.id) - degreeOf(x.id) || y.date.localeCompare(x.date))
      : null;
  const bigGroups = [...data.groups].sort((x, y) => y.count - x.count).slice(0, 2);
  const search = (
    <div className="flex h-11 items-center gap-2.5 rounded-[10px] border border-[var(--s-line2)] bg-[var(--s-panel2)] px-3 focus-within:border-[var(--s-accent)] focus-within:shadow-[0_0_0_3px_#86abf414]">
      <Search className="h-4 w-4 shrink-0 text-[var(--s-dim)]" />
      <input value={query} onFocus={() => setSuggest(true)} onChange={(e) => {changeQuery(e.target.value); setSuggest(true);}} onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing && matches[0]) jump(matches[0]);
        if (e.key === "Escape" && query) { e.stopPropagation(); changeQuery(""); }
      }} placeholder="파일 이름, 위치로 찾기…" aria-label="지도에서 자료 찾기" className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--s-text)] outline-none placeholder:text-[var(--s-dim)]" />
      {query && <button onClick={() => changeQuery("")} aria-label="검색어 지우기" className="rf-icbtn h-7 w-7"><X className="h-3.5 w-3.5" /></button>}
    </div>
  );
  const ficon = (k: NodeKind) => (
    <span className="rf-ficon" style={{ color: P.kind[k], background: `${P.kind[k]}1f` }} aria-hidden>{k === "pdf" ? "P" : k === "image" ? "I" : k === "link" ? "W" : k === "note" ? "M" : "T"}</span>
  );
  const crumbChip = "rf-chip rf-frost !shadow-none min-w-0 truncate";
  return (
    <section aria-label="3D 자료 지도" onKeyDown={onKeys} className={`rf-space ${P.light ? "" : "rf-dark"} [container-type:inline-size] relative h-full min-h-[440px] overflow-hidden`}>
      <p className="sr-only" aria-live="polite">{announce}</p>
      <div className="rf-grid" aria-hidden />
      <div className="rf-vignette" aria-hidden />
      <div ref={hostRef} className="absolute inset-0 outline-none" tabIndex={0} role="application" aria-label="3D 자료 지도 화면" aria-describedby="map-keys"
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          setSuggest(false);
          rightPress.current = event.button === 2 ? { pointer: event.pointerId, x: event.clientX, y: event.clientY } : null;
        }}
        onPointerMove={(event) => {
          const press = rightPress.current;
          if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 7) rightPress.current = null;
        }}
        onPointerCancel={() => { rightPress.current = null; }}
        onPointerUp={(event) => {
          const press = rightPress.current;
          rightPress.current = null;
          if (event.button === 2 && press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 7) viewport.current?.back();
        }}
      >
        <div ref={labelRef} className="pointer-events-none absolute inset-0" />
      </div>
      {contextLost && <p role="status" className="rf-frost absolute left-1/2 top-16 z-30 -translate-x-1/2 rounded-lg px-3 py-2 text-sm">3D 그래픽이 잠시 중단됐어요.</p>}

      {/* left: search and the places / documents (full map page) */}
      {!embedded && (
        <aside aria-label="지도 탐색" className="rf-frost absolute bottom-3 left-3 top-3 z-20 hidden w-[350px] flex-col overflow-hidden rounded-[17px] [@container(min-width:1000px)]:flex [@container(min-width:1280px)]:w-[390px]">
          <div className="border-b border-[var(--s-line)] px-5 pb-4 pt-5">
            <p className="rf-eyebrow">Knowledge / Map</p>
            <h1 className="mb-4 mt-2 text-[22px] font-semibold tracking-[-0.03em]">연결을 따라 둘러보기.</h1>
            {search}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button className="rf-chip" aria-pressed={!group && !q} onClick={() => { changeQuery(""); viewport.current?.group(null); }}>전체 묶음</button>
              {bigGroups.map((g) => <button key={g.id} className="rf-chip max-w-[150px] truncate" aria-pressed={group === g.id} onClick={() => { changeQuery(""); viewport.current?.group(g.id); }}>{g.id}</button>)}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-b border-[var(--s-line)] px-5 py-3">
            <h2 className="min-w-0 truncate text-[13px] font-semibold">{q ? `찾은 자료 · ${matches.length}개` : group ? `${group} · ${docList?.length ?? 0}개` : `자료 묶음 · ${data.groups.length}개`}</h2>
            <span className="shrink-0 text-[11px] tabular-nums text-[var(--s-dim)]">자료 {data.nodes.length} · 연결 {data.links.length}</span>
          </div>
          <div className="rf-scroll min-h-0 flex-1 overflow-auto p-2">
            {docList ? (
              docList.length ? docList.map((n) => (
                <button key={n.id} className="rf-item" aria-current={n.id === id} onClick={() => jump(n.id)}>
                  <span className="flex items-center gap-1.5 text-[10.5px] text-[var(--s-muted)]">{ficon(n.kind)}{kindName(n.kind)}{degreeOf(n.id) ? <span className="ml-auto rounded-[5px] bg-[#b8a3e015] px-1.5 py-0.5 text-[10px] text-[var(--s-purple)]">연결 {degreeOf(n.id)}</span> : null}</span>
                  <span className="mt-1.5 block truncate text-[14px] font-semibold">{n.title}</span>
                  <span className="mt-1 block truncate text-[11px] text-[var(--s-dim)]">{n.where.detail || n.group}</span>
                </button>
              )) : <p className="p-4 text-[13px] text-[var(--s-muted)]">지도에 맞는 자료가 없어요.</p>
            ) : data.groups.map((g) => (
              <button key={g.id} className="rf-item" aria-current={group === g.id} onClick={() => viewport.current?.group(g.id)}>
                <span className="rf-eyebrow flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full" style={{ background: groupColor(P, groupIndex.get(g.id) ?? 0) }} />위치 묶음</span>
                <span className="mt-1.5 block truncate text-[15px] font-semibold">{g.id}</span>
                <span className="mt-1 block text-[11px] text-[var(--s-dim)]">{g.count}개 자료 · 눌러서 연결 펼치기</span>
              </button>
            ))}
          </div>
          <p className="border-t border-[var(--s-line)] px-5 py-3 text-[11px] text-[var(--s-dim)]">{group ? "자료를 누르면 연결된 자료가 펼쳐져요" : "선택한 묶음을 중심으로 관계가 펼쳐져요"}</p>
        </aside>
      )}
      {!embedded && <div className="absolute inset-x-3 top-3 z-30 [@container(min-width:1000px)]:hidden">{search}
        {suggest && q && <div className="rf-frost mt-1 max-h-48 overflow-y-auto rounded-lg p-1">
          {docList?.map(n => <button key={n.id} className="rf-item" onClick={() => jump(n.id)}>{n.title}</button>)}
          {!docList?.length && <p className="p-2 text-sm">찾은 자료가 없어요.</p>}
        </div>}
      </div>}

      {/* where you are: 전체 / place / document — each step goes back up to it */}
      <nav data-map-crumbs aria-label="지도 위치" className={`absolute z-10 flex items-center gap-1.5 ${embedded ? "left-3 right-3 top-3 lg:right-36" : "left-3 right-3 top-[68px] [@container(min-width:1000px)]:left-[374px] [@container(min-width:1000px)]:top-3 [@container(min-width:1280px)]:left-[414px]"} ${!embedded && active ? "[@container(min-width:1000px)]:right-[364px]" : "[@container(min-width:1000px)]:right-3"}`}>
        <button type="button" className={`${crumbChip} shrink-0 ${group || active ? "[@container(max-width:520px)]:hidden" : ""}`} aria-current={!group && !active ? "location" : undefined} onClick={() => { setSuggest(false); viewport.current?.group(null); }}>전체 자료</button>
        {group && <>
          <span aria-hidden className="text-[var(--s-dim)] [@container(max-width:520px)]:hidden">/</span>
          <button type="button" className={`${crumbChip} ${active ? "[@container(max-width:520px)]:hidden" : ""}`} title={group} aria-current={!active ? "location" : undefined} onClick={() => viewport.current?.node(null)}>{group}</button>
        </>}
        {active && <>
          <span aria-hidden className="text-[var(--s-dim)] [@container(max-width:520px)]:hidden">/</span>
          <span className={`${crumbChip} text-[var(--s-text)]`} title={active.title} aria-current="location">{active.title}</span>
        </>}
      </nav>

      {/* bottom left: how to use it, and what the colours mean */}
      <div id="map-legend" className={`${legend ? "flex" : "hidden"} absolute bottom-16 left-3 right-3 z-10 flex-col gap-1.5 text-[11px] text-[var(--s-muted)] sm:bottom-4 sm:right-auto sm:flex [@container(max-width:520px)]:!bottom-16 [@container(max-width:520px)]:!right-3 ${embedded ? "" : "[@container(min-width:1000px)]:left-[374px] [@container(min-width:1280px)]:left-[414px]"}`} aria-label="범례" style={!embedded && active ? { maxWidth: "min(420px, max(220px, calc(100% - 760px)))" } : undefined}>
        <p id="map-keys" className={`text-[var(--s-dim)] [@container(max-width:520px)]:sr-only ${!embedded && active ? "[@container(min-width:1000px)]:sr-only" : ""}`}>드래그로 회전 · 휠로 확대 · 점을 눌러 연결 탐색 · Esc 한 단계 위로<span className="sr-only"> · 키보드: + − 확대·축소, 0 처음 보기, [ ] 이어진 자료 짚기·Enter 이동, Backspace 지도 뒤로</span></p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {kinds.map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: P.kind[k] }} />{kindName(k)} <span className="tabular-nums text-[var(--s-dim)]">{kindCounts[k]}</span></span>)}
          <span className="inline-flex items-center gap-1.5"><svg width="16" height="6" aria-hidden><line x1="0" y1="3" x2="16" y2="3" stroke={P.mint} strokeWidth="1.6" /></svg>메모 근거</span>
          <span className="inline-flex items-center gap-1.5"><svg width="16" height="6" aria-hidden><line x1="0" y1="3" x2="16" y2="3" stroke={P.accent} strokeWidth="1.6" /></svg>같은 파일</span>
          <span className="inline-flex items-center gap-1.5"><svg width="16" height="6" aria-hidden><line x1="0" y1="3" x2="16" y2="3" stroke={P.purple} strokeWidth="1.6" strokeDasharray="3 3" /></svg>비슷한 글</span>
        </div>
      </div>

      {/* bottom right: camera */}
      <div className={`rf-frost absolute bottom-3 z-20 flex gap-0.5 rounded-[14px] p-1 ${!embedded && active ? "right-3 [@container(min-width:1000px)]:right-[364px]" : "right-3"}`} role="group" aria-label="지도 시점 조작">
        <button onClick={() => viewport.current?.back()} disabled={!canGoBack} aria-label="지도 뒤로가기" title="지도 뒤로가기 · 우클릭" className="rf-icbtn"><ArrowLeft className="h-4 w-4" /></button>
        <button onClick={() => viewport.current?.zoom(0.78)} aria-label="확대" title="확대" className="rf-icbtn"><Plus className="h-4 w-4" /></button>
        <button onClick={() => viewport.current?.zoom(1.28)} aria-label="축소" title="축소" className="rf-icbtn"><Minus className="h-4 w-4" /></button>
        <button onClick={() => { setSuggest(false); viewport.current?.group(null); }} aria-label="처음 보기" title="처음 보기 (전체)" className="rf-icbtn"><Focus className="h-4 w-4" /></button>
        <button onClick={() => setShowLines((v) => !v)} aria-pressed={showLines} aria-label="연결선 보이기" title={showLines ? "연결선 숨기기" : "연결선 보이기"} className="rf-icbtn"><Spline className="h-4 w-4" /></button>
        <button onClick={() => setLegend((v) => !v)} aria-pressed={legend} aria-controls="map-legend" aria-label="범례 보기" title="범례" className="rf-icbtn sm:hidden"><Shapes className="h-4 w-4" /></button>
      </div>

      {/* right: the chosen document (full map page; the search screen has its own panel) */}
      {active && !embedded && (
        <aside ref={asideRef} aria-label="선택한 자료" className="rf-frost absolute inset-x-3 bottom-16 z-30 flex h-[46%] flex-col overflow-hidden rounded-[15px] [@container(min-width:1000px)]:inset-x-auto [@container(min-width:1000px)]:bottom-3 [@container(min-width:1000px)]:right-3 [@container(min-width:1000px)]:top-3 [@container(min-width:1000px)]:h-auto [@container(min-width:1000px)]:w-[340px]">
          <div className="border-b border-[var(--s-line)] px-5 pb-4 pt-5">
            <div className="flex items-start gap-2">
              <p className="rf-eyebrow min-w-0 flex-1 truncate">{kindName(active.kind)} / {active.group}</p>
              <button onClick={() => viewport.current?.node(null)} aria-label="선택 해제" className="rf-icbtn -mr-2 -mt-2 h-8 w-8"><X className="h-4 w-4" /></button>
            </div>
            <h2 className="mt-3 break-words text-[20px] font-semibold leading-snug tracking-[-0.03em]">{active.title}</h2>
            <p className="mt-2 break-all font-[var(--s-mono)] text-[11px] text-[var(--s-dim)]">{active.where.detail || active.where.label}</p>
          </div>
          <div className="rf-scroll min-h-0 flex-1 overflow-auto px-5 py-4">
            <div className="flex items-center justify-between">
              <h3 className="rf-eyebrow">연결된 자료 · {related.length}</h3>
              {related.length > 0 && <button onClick={() => viewport.current?.frameLinks()} className="text-[11px] text-[var(--s-accent)] hover:underline">연결 모아 보기</button>}
            </div>
            {!related.length && <p className="mt-3 text-[13px] text-[var(--s-muted)]">이어진 자료가 아직 없어요.</p>}
            <ul className="mt-3 grid gap-2">
              {related.map(({ link, node }) => (
                <li key={node.id} data-related className="flex items-center gap-1 rounded-[10px] border border-[var(--s-line)] bg-[var(--s-panel2)] hover:border-[var(--s-line2)]" onMouseEnter={() => viewport.current?.hover(node.id)} onMouseLeave={() => viewport.current?.hover(null)}>
                  <button onClick={() => jump(node.id)} onFocus={() => viewport.current?.hover(node.id)} onBlur={() => viewport.current?.hover(null)} className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2.5 text-left" title={node.title}>
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: P.kind[node.kind] }} />
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold">{node.title}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-[var(--s-muted)]">{why(link)}{alike.has(titleKey(node.title)) ? ` · ${twins.get(node.id) ?? node.where.label}` : node.kind !== "note" ? ` · ${node.where.label}` : ""}</span>
                    </span>
                  </button>
                  {link.type === "evidence" ? <span className="sr-only">메모 근거</span> : (
                    <button onClick={() => onCompare(active.id, node.id)} className="mr-1.5 h-8 shrink-0 rounded-md px-2 text-[11px] text-[var(--s-muted)] hover:bg-[var(--s-panel)] hover:text-[var(--s-text)]" aria-label={node.title + " 연결 근거 보기"}>비교</button>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex gap-2 border-t border-[var(--s-line)] p-3">
            <button onClick={() => onOpen(active.id)} className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--s-accent)] text-[13px] font-semibold text-[var(--s-on-accent)] hover:brightness-110">{active.kind === "note" ? "메모 열기" : "원문 열기"}<ArrowUpRight className="h-4 w-4" /></button>
          </div>
        </aside>
      )}
    </section>
  );
}
