import { ArrowLeft, ArrowUpRight, Focus, Minus, Plus, Search, Shapes, Spline, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MapData, MapLink, MapNode } from "../../shared/types.ts";
import { api } from "../api.ts";
import { KIND, useMedia } from "./ui.tsx";
import { titleKey } from "../../shared/distinguish.ts";

type NodeKind = MapNode["kind"];
// colour = what kind of thing it is (where it lives is already shown by the group it sits in)
const KIND_COLOR: Record<"light" | "dark", Record<NodeKind, string>> = {
  light: { pdf: "#c4443f", image: "#d9730d", text: "#448361", link: "#9065b0", file: "#8a8884", note: "#c14c8a" },
  dark: { pdf: "#e06c66", image: "#e89a4f", text: "#6aa786", link: "#b08fd0", file: "#a5a3a0", note: "#de86b8" },
};
// on the map "메모" is a ReFind memo, so the text-file kind is just "텍스트" here
const kindName = (k: NodeKind) => (k === "note" ? "메모" : k === "text" ? "텍스트" : KIND[k].label);
/** "211 80% 45%" (a CSS token) → a colour three.js understands */
const token = (name: string) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim().split(/\s+/);
  return v.length === 3 ? `hsl(${v[0]}, ${v[1]}, ${v[2]})` : "#888";
};
const strength = (l: MapLink) => (l.type === "same" ? 1 : l.type === "evidence" ? 0.9 : l.score);
const why = (l: MapLink) => (l.type === "same" ? "같은 파일" : l.type === "evidence" ? "메모 근거" : `${Math.round(l.score * 100)}% 비슷`);
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase();

function mapLayout(data: MapData) {
  const groups = new Map(data.groups.map((group, i) => [group.id, {
    center: new THREE.Vector3(),
    count: group.count,
    order: i,
    radius: Math.max(0.9, Math.sqrt(group.count) * 0.42 + 0.45),
  }]));
  const columns = Math.ceil(Math.sqrt(groups.size));
  const rows = Math.ceil(groups.size / columns);
  const spacing = Math.max(...[...groups.values()].map((group) => group.radius)) * 2 + 1.65;
  const positions = new Map<string, THREE.Vector3>();
  const order = new Map<string, number>();

  [...groups.values()].forEach((group, i) => {
    const row = Math.floor(i / columns);
    const inRow = Math.min(columns, groups.size - row * columns);
    const column = i % columns;
    const height = groups.size === 1 ? 0 : (i % 2 ? -0.35 : 0.23) * spacing;
    group.center.set(
      (column - (inRow - 1) / 2) * spacing,
      height,
      ((row - (rows - 1) / 2) * 0.88 + (column % 2 ? 0.18 : -0.12)) * spacing,
    );
  });
  // Spread nodes horizontally and alternate height so each source has volume.
  for (const node of data.nodes) {
    const group = groups.get(node.group);
    if (!group) continue;
    const i = order.get(node.group) ?? 0;
    order.set(node.group, i + 1);
    const angle = i * GOLDEN_ANGLE;
    const distance = Math.sqrt(i) * 0.42;
    const height = 0.22 + ((i * 7) % 5) * Math.min(0.24, group.radius * 0.18);
    positions.set(node.id, group.center.clone().add(new THREE.Vector3(Math.cos(angle) * distance, height, Math.sin(angle) * distance)));
  }
  const span = Math.max(...[...groups.values()].map(({ center, radius }) => center.length() + radius), 2.6);
  return { groups, positions, span };
}

function mapConnections(data: MapData) {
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

export default function MapView({ data, selected, onOpen, onCompare }: { data: MapData; selected: string | null; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void }) {
  const dark = useMedia("(prefers-color-scheme: dark)");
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
  const layout = useMemo(() => mapLayout(data), [data]);
  const byId = useMemo(() => new Map(data.nodes.map((node) => [node.id, node])), [data]);
  const connections = useMemo(() => mapConnections(data), [data]);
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
    const { groups, positions, span } = layout;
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
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.05, Math.max(120, span * 12));
    camera.position.set(0, span * 2, span * 1.5);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.16;
    controls.minPolarAngle = 0.12;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.minDistance = 1.6;
    controls.maxDistance = span * 8;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

    // colours follow the app theme: a pale room in light mode, the app's dark grey in dark mode
    const theme = dark ? "dark" : "light";
    const bg = new THREE.Color(token("--page"));
    const muted = new THREE.Color(token("--muted-foreground"));
    const primary = new THREE.Color(token("--primary"));
    const fg = new THREE.Color(token("--foreground"));
    // depth: far dots and lines fade into the background (adjusted to the camera distance every frame)
    scene.fog = new THREE.Fog(bg, 4, 30);
    scene.add(new THREE.HemisphereLight(0xffffff, dark ? 0x222222 : 0xb9b6ae, dark ? 1.5 : 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, dark ? 1.4 : 1.2);
    keyLight.position.set(-3, 7, 5);
    scene.add(keyLight);
    const floorY = Math.min(...[...groups.values()].map((g) => g.center.y)) - 0.35;
    const grid = new THREE.GridHelper(span * 4.5, Math.round(span * 4.5 / 0.6), muted, muted);
    const gridMat = grid.material as THREE.LineBasicMaterial;
    gridMat.transparent = true;
    gridMat.opacity = dark ? 0.08 : 0.14;
    gridMat.depthWrite = false;
    grid.position.y = floorY;
    scene.add(grid);
    // a few faint stars, dark mode only
    let stars: THREE.Points | null = null;
    if (dark) {
      const pts: number[] = [];
      for (let i = 0; i < 260; i++) {
        const t = i * 2.39996, u = ((i * 7919) % 1000) / 1000;
        const r = span * (5 + u * 4);
        pts.push(Math.cos(t) * r * Math.sqrt(1 - (u * 2 - 1) ** 2), (u * 2 - 1) * r * 0.6 + span, Math.sin(t) * r * Math.sqrt(1 - (u * 2 - 1) ** 2));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.35, fog: false }));
      scene.add(stars);
    }
    const degree = new Map(nodes.map((n) => [n.id, new Set((connections.get(n.id) ?? []).map((l) => (l.a === n.id ? l.b : l.a))).size]));
    const baseScale = (id: string) => 0.85 + Math.min(0.8, Math.sqrt(degree.get(id) ?? 0) * 0.3);
    const pointGeo = new THREE.SphereGeometry(0.075, 20, 14);
    const pointMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
    const mesh = new THREE.InstancedMesh(pointGeo, pointMat, nodes.length);
    mesh.frustumCulled = false;
    scene.add(mesh);
    // dark mode: a soft glow around each dot
    const glow = dark ? new THREE.InstancedMesh(pointGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false }), nodes.length) : null;
    if (glow) {
      glow.frustumCulled = false;
      scene.add(glow);
    }
    // each place is one faint circle on its level, with thin stems from the dots down to it
    const orbit = new THREE.RingGeometry(0.985, 1, 96);
    orbit.rotateX(-Math.PI / 2);
    const groupsVisuals = [...groups].map(([id, group]) => {
      const material = new THREE.MeshBasicMaterial({ color: muted, opacity: 0.3, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(orbit, material);
      ring.scale.setScalar(group.radius);
      ring.position.copy(group.center);
      scene.add(ring);
      const stems = nodes.filter((node) => node.group === id).flatMap((node) => {
        const point = positions.get(node.id)!;
        return [point, new THREE.Vector3(point.x, group.center.y, point.z)];
      });
      const geometry = new THREE.BufferGeometry().setFromPoints(stems);
      const stemMaterial = new THREE.LineBasicMaterial({ color: muted, opacity: 0.18, transparent: true, depthWrite: false });
      scene.add(new THREE.LineSegments(geometry, stemMaterial));
      return { id, material, stemMaterial, geometry };
    });
    const pointsFor = (links: MapLink[]) => links.flatMap((link) => [positions.get(link.a)!, positions.get(link.b)!]);
    // all ties, very faint; the selected item's ties drawn by kind: same file solid, similar text dashed, memo evidence blue
    const faint = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pointsFor(validLinks)),
      new THREE.LineBasicMaterial({ color: muted, opacity: dark ? 0.22 : 0.2, transparent: true, depthWrite: false }),
    );
    const strongSame = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: fg, opacity: 0.75, transparent: true }));
    const strongSimilar = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: fg, opacity: 0.6, transparent: true, dashSize: 0.09, gapSize: 0.07 }));
    const strongEvidence = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: primary, opacity: 0.95, transparent: true }));
    const strongs = [strongSame, strongSimilar, strongEvidence];
    for (const l of strongs) l.frustumCulled = false;
    scene.add(faint, ...strongs);
    // a ring that always faces the camera marks the selected dot (instead of blowing the dot up)
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.13, 0.142, 64), new THREE.MeshBasicMaterial({ color: primary, transparent: true, opacity: 0.95, depthTest: false, fog: false }));
    halo.renderOrder = 10;
    halo.visible = false;
    scene.add(halo);
    const palette = KIND_COLOR[theme];
    const colors = nodes.map((node) => new THREE.Color(palette[node.kind] ?? palette.file));
    const neutral = muted.clone().lerp(bg, dark ? 0.45 : 0.35);
    const matrix = new THREE.Matrix4();

    let activeGroup: string | null = null;
    let activeId: string | null = null;
    let hotId: string | null = null;
    let searchMatches: Set<string> | null = null;
    let lines = true;
    let neighbors = new Set<string>();
    let dirty = true;
    const selectable = (node: MapNode) => node.id === activeId || neighbors.has(node.id)
      || (!activeGroup || node.group === activeGroup) && (!searchMatches || searchMatches.has(node.id));

    const paint = () => {
      dirty = true;
      faint.visible = lines && !activeId && !searchMatches;
      (faint.material as THREE.LineBasicMaterial).opacity = activeGroup ? 0.08 : dark ? 0.22 : 0.2;
      for (const l of strongs) l.visible = lines && !!activeId;
      for (const visual of groupsVisuals) {
        const focused = activeGroup === visual.id;
        visual.material.color.copy(focused ? fg : muted);
        visual.material.opacity = focused ? 0.45 : activeGroup ? 0.1 : 0.3;
        visual.stemMaterial.opacity = !activeGroup || focused ? 0.18 : 0.05;
      }
      nodes.forEach((node, i) => {
        const shown = selectable(node);
        const k = baseScale(node.id);
        const scale = k * (node.id === activeId ? 1.45 : node.id === hotId ? 1.3 : neighbors.has(node.id) ? 1.15 : shown ? 1 : 0.6);
        const p = positions.get(node.id)!;
        mesh.setMatrixAt(i, matrix.makeScale(scale, scale, scale).setPosition(p));
        mesh.setColorAt(i, shown ? colors[i] : neutral);
        if (glow) {
          glow.setMatrixAt(i, matrix.makeScale(scale * 1.45, scale * 1.45, scale * 1.45).setPosition(p));
          glow.setColorAt(i, shown ? colors[i] : bg);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (glow) {
        glow.instanceMatrix.needsUpdate = true;
        if (glow.instanceColor) glow.instanceColor.needsUpdate = true;
      }
      halo.visible = !!activeId && positions.has(activeId);
      if (activeId && positions.has(activeId)) {
        halo.position.copy(positions.get(activeId)!);
        halo.scale.setScalar(baseScale(activeId) * 1.45);
      }
    };

    let width = 1, height = 1;
    let flight: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; start: number } | null = null;
    let fitted = true;
    const direction = new THREE.Vector3(0.3, 0.78, 1).normalize(); // from above at an angle: fewer lines cross
    const overviewDistance = () => span * (camera.aspect < 1 ? 2.38 : 1.85) / Math.min(1, camera.aspect);
    const animateTo = (target: THREE.Vector3, destination: THREE.Vector3) => {
      if (reduceMotion) {
        camera.position.copy(destination);
        controls.target.copy(target);
        flight = null;
      } else {
        flight = { from: camera.position.clone(), to: destination, targetFrom: controls.target.clone(), targetTo: target.clone(), start: performance.now() };
      }
      dirty = true;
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
      const edges = nodeId ? (connections.get(nodeId) ?? []).filter((link) => positions.has(link.a) && positions.has(link.b)) : [];
      neighbors = new Set(edges.map((link) => link.a === nodeId ? link.b : link.a));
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
      return { target: sphere.center, distance: Math.max(4.2, (sphere.radius + 0.7) * 2.7 / Math.min(1, camera.aspect)) };
    };
    const choose = (nodeId: string | null, center = false) => {
      if (nodeId === activeId) return;
      remember();
      select(nodeId);
      if (nodeId && positions.has(nodeId)) {
        const node = byId.get(nodeId);
        if (center && activeGroup && node?.group !== activeGroup) {
          activeGroup = null;
          setGroup(null);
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
      if (selectedGroup) move(selectedGroup.center, selectedGroup.radius * 2.65 / Math.min(1, camera.aspect) + 0.75);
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
      fitted = false;
      following = false;
      flight = null;
      const delta = camera.position.clone().sub(controls.target);
      delta.setLength(THREE.MathUtils.clamp(delta.length() * factor, controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(delta);
      dirty = true;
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
        move(sphere.center, Math.max(4.5, (sphere.radius + 0.5) * 2.9 / Math.min(1, camera.aspect)));
      },
    };
    const size = () => {
      width = Math.max(1, host.clientWidth);
      height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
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
      dirty = true;
    };
    const observer = new ResizeObserver(size);
    observer.observe(host);
    size();

    const groupButtons = [...groups].map(([groupId, g]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pointer-events-auto absolute left-0 top-0 max-w-[220px] truncate rounded px-2 py-1 text-sm font-semibold text-foreground hover:bg-accent aria-pressed:bg-foreground aria-pressed:text-background [text-shadow:0_0_6px_hsl(var(--page)),0_0_2px_hsl(var(--page))] aria-pressed:[text-shadow:none]";
      b.textContent = `${groupId} · ${g.count}개`;
      b.title = `${groupId} · 자료 ${g.count}개`;
      b.dataset.mapGroup = groupId;
      b.onclick = () => chooseGroup(groupId === activeGroup ? null : groupId);
      labels.appendChild(b);
      return b;
    });
    const pool = Array.from({ length: 24 }, () => {
      const b = document.createElement("button");
      b.type = "button";
      b.hidden = true;
      b.className = "pointer-events-auto absolute left-0 top-0 max-w-[200px] truncate rounded border border-border bg-background/90 px-1.5 py-0.5 text-foreground shadow-sm hover:border-primary aria-pressed:border-primary aria-pressed:font-semibold";
      labels.appendChild(b);
      return b;
    });
    const vector = new THREE.Vector3();
    const project = (point: THREE.Vector3) => {
      vector.copy(point).project(camera);
      return { x: (vector.x * 0.5 + 0.5) * width, y: (0.5 - vector.y * 0.5) * height, visible: vector.z >= -1 && vector.z <= 1 };
    };
    const inside = (p: ReturnType<typeof project>) => p.visible && p.x > 4 && p.x < width - 4 && p.y > 4 && p.y < height - 4;
    let screenNodes: { node: MapNode; x: number; y: number }[] = [];
    const drawLabels = () => {
      const occupied: { left: number; top: number; right: number; bottom: number }[] = [];
      const place = (button: HTMLButtonElement, x: number, y: number) => {
        const w = button.offsetWidth;
        const h = button.offsetHeight;
        const left = Math.max(5, Math.min(x, width - w - 5));
        for (const dy of [0, -30, 30, -60, 60]) {
          const top = y + dy;
          if (top < 5 || top + h > height - 5) continue;
          const rect = { left, top, right: left + w, bottom: top + h };
          if (occupied.some((o) => rect.left < o.right + 5 && rect.right + 5 > o.left && rect.top < o.bottom + 4 && rect.bottom + 4 > o.top)) continue;
          occupied.push(rect);
          button.style.transform = `translate(${left}px, ${top}px)`;
          return true;
        }
        return false;
      };
      const matchingGroups = searchMatches && new Set([...searchMatches].map((id) => byId.get(id)?.group));
      const ordered = [...groups.keys()].map((key, i) => ({ key, i }));
      // Keep the selected group label ahead of surrounding labels.
      ordered.sort((a, b) => Number(b.key === activeGroup) - Number(a.key === activeGroup));
      for (const { key, i } of ordered) {
        const g = groups.get(key)!;
        const point = project(g.center.clone().add(new THREE.Vector3(0, 0.15, -g.radius * 0.8)));
        const b = groupButtons[i];
        b.hidden = !inside(point) || (!!activeGroup && key !== activeGroup) || (!!matchingGroups && !matchingGroups.has(key));
        if (b.hidden) continue;
        b.setAttribute("aria-pressed", String(key === activeGroup));
        b.hidden = !place(b, point.x - b.offsetWidth / 2, point.y - 24);
      }
      screenNodes = nodes.filter(selectable).map((node) => ({ node, ...project(positions.get(node.id)!) })).filter(inside);
      // item names only where they help: the selected one, its neighbours, the one under the pointer, a chosen place or search
      const labelsToShow = screenNodes.filter(({ node }) => node.id === activeId || node.id === hotId || neighbors.has(node.id) || !!activeGroup || !!searchMatches);
      labelsToShow.sort((a, b) => Number(b.node.id === activeId) - Number(a.node.id === activeId)
        || Number(b.node.id === hotId) - Number(a.node.id === hotId)
        || Number(neighbors.has(b.node.id)) - Number(neighbors.has(a.node.id)));
      let i = 0;
      const maxLabels = width < 500 ? 10 : pool.length;
      for (const point of labelsToShow) {
        if (i >= maxLabels) break;
        const b = pool[i];
        const n = point.node;
        const link = activeId && n.id !== activeId ? (connections.get(n.id) ?? []).find((l) => l.a === activeId || l.b === activeId) : undefined;
        // pointer: one line of context; a neighbour: why it is tied to the selected one
        b.textContent = n.id === hotId && n.id !== activeId ? `${n.title} · ${link ? why(link) : `연결 ${degree.get(n.id) ?? 0}`} · ${n.kind === "note" ? "메모" : n.where.label}` : link ? `${n.title} · ${why(link)}` : n.title;
        b.title = n.title;
        b.dataset.mapNode = n.id;
        b.setAttribute("aria-pressed", String(n.id === activeId));
        // nearer names larger and stronger, farther ones smaller and fainter
        const f = camera.position.distanceTo(controls.target) / Math.max(0.1, camera.position.distanceTo(positions.get(n.id)!));
        b.style.fontSize = `${n.id === activeId ? 14 : Math.round(Math.max(12, Math.min(14, 12.5 * f)))}px`;
        b.style.opacity = n.id === activeId || n.id === hotId ? "1" : String(Math.max(0.82, Math.min(1, f)));
        b.style.maxWidth = n.id === hotId ? "320px" : "";
        b.onclick = () => choose(point.node.id);
        b.hidden = false;
        if (!place(b, point.x + 9, point.y - 11)) continue;
        i++;
      }
      for (; i < pool.length; i++) pool[i].hidden = true;
    };

    const pointers = new Set<number>();
    let press: { x: number; y: number; button: number } | null = null;
    const pick = (event: PointerEvent) => {
      const bounds = canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      let best: MapNode | null = null;
      let distance = event.pointerType === "touch" ? 23 : 14;
      for (const point of screenNodes) {
        const d = Math.hypot(point.x - x, point.y - y);
        if (d < distance) { best = point.node; distance = d; }
      }
      return best;
    };
    canvas.addEventListener("pointerdown", (event) => {
      pointers.add(event.pointerId);
      press = pointers.size === 1 ? { x: event.clientX, y: event.clientY, button: event.button } : null;
    });
    canvas.addEventListener("pointerup", (event) => {
      if (press?.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 7) {
        const node = pick(event);
        if (node) choose(node.id);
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
      const node = pick(event);
      canvas.style.cursor = node ? "pointer" : "grab";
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
    canvas.addEventListener("webglcontextrestored", () => { setContextLost(false); dirty = true; });

    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (flight) {
        const t = Math.min(1, (now - flight.start) / 260);
        const ease = 1 - Math.pow(1 - Math.max(0, t), 3);
        camera.position.lerpVectors(flight.from, flight.to, ease);
        controls.target.lerpVectors(flight.targetFrom, flight.targetTo, ease);
        dirty = true;
        if (t >= 1) flight = null;
      }
      if (!controls.update() && !dirty) return;
      dirty = false;
      const d = camera.position.distanceTo(controls.target);
      (scene.fog as THREE.Fog).near = d * 0.75;
      (scene.fog as THREE.Fog).far = d * 2.6;
      halo.quaternion.copy(camera.quaternion);
      renderer.render(scene, camera);
      drawLabels();
    };
    paint();
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener("wheel", onWheel, { capture: true });
      observer.disconnect();
      controls.dispose();
      pointGeo.dispose();
      pointMat.dispose();
      mesh.dispose();
      orbit.dispose();
      groupsVisuals.forEach(({ material, stemMaterial, geometry }) => {
        material.dispose();
        stemMaterial.dispose();
        geometry.dispose();
      });
      faint.geometry.dispose();
      faint.material.dispose();
      for (const l of strongs) {
        l.geometry.dispose();
        (l.material as THREE.Material).dispose();
      }
      halo.geometry.dispose();
      (halo.material as THREE.Material).dispose();
      grid.geometry.dispose();
      gridMat.dispose();
      if (stars) {
        stars.geometry.dispose();
        (stars.material as THREE.Material).dispose();
      }
      if (glow) {
        glow.dispose();
        (glow.material as THREE.Material).dispose();
      }
      renderer.dispose();
      canvas.remove();
      labels.replaceChildren();
      viewport.current = null;
    };
  }, [data, layout, byId, connections, dark]);

  useEffect(() => {
    if (selected && byId.has(selected)) viewport.current?.node(selected, true);
  }, [selected, byId]);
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
    viewport.current?.matches(q ? new Set(matches) : null);
  }, [q, matches]);
  useEffect(() => { viewport.current?.lines(showLines); }, [showLines, data]);

  if (failed) return <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">이 브라우저에서 3D 지도를 그릴 수 없어요. 브라우저의 하드웨어 가속 설정을 확인해 주세요.</p>;

  const jump = (id: string) => {
    setSuggest(false);
    viewport.current?.node(id, true);
  };
  const cameraButton = "grid h-9 w-9 place-items-center rounded text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary disabled:text-muted-foreground/50 disabled:hover:bg-transparent";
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
      Escape: () => id && v.node(null),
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
    if (!run || (e.key === "Enter" && cursor.current < 0) || (e.key === "Enter" && (e.target as HTMLElement).matches("button"))) return;
    e.preventDefault();
    if (e.key === "Escape") e.stopPropagation();
    run();
  };
  const palette = KIND_COLOR[dark ? "dark" : "light"];
  return (
    <section aria-label="3D 자료 지도" onKeyDown={onKeys} className="overflow-hidden rounded-lg border border-border bg-background">
      <p className="sr-only" aria-live="polite">{announce}</p>
      <div className="relative z-20 grid grid-cols-[minmax(0,1fr)_minmax(0,38%)] items-center gap-2 border-b border-border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(160px,240px)]">
        <div className="relative min-w-0" onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setSuggest(false);
        }}>
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input value={query} onChange={(e) => { changeQuery(e.target.value); setSuggest(true); }} onFocus={() => setSuggest(true)} onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && matches[0]) jump(matches[0]);
            if (e.key === "Escape") setSuggest(false);
          }} placeholder="지도에서 자료 찾기" aria-label="지도에서 자료 찾기" className="h-9 w-full rounded border border-border bg-background pl-9 pr-10 text-sm outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/40" />
          {query && <button onClick={() => { changeQuery(""); setSuggest(false); }} aria-label="검색어 지우기" className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-md hover:bg-accent"><X className="h-4 w-4" /></button>}
          {suggest && q && (
            <div className="absolute inset-x-0 top-full mt-1 rounded-lg border border-border bg-background p-1 shadow-lg">
              {matches.length ? matches.slice(0, 6).map((match) => {
                const node = byId.get(match)!;
                return <button key={match} onClick={() => jump(match)} className="block min-h-10 w-full truncate rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent">{node.title}<span className="ml-2 text-xs text-muted-foreground">{node.group}</span></button>;
              }) : <p className="p-2.5 text-sm text-muted-foreground">지도에 일치하는 자료가 없어요.</p>}
              {matches.length > 6 && <p className="px-2.5 py-1.5 text-xs text-muted-foreground">일치 {matches.length}개 · 지도에 강조했어요.</p>}
            </div>
          )}
        </div>
        <select aria-label="지도에서 저장 위치로 이동" value={group ?? ""} onChange={(e) => { setSuggest(false); viewport.current?.group(e.target.value || null); }} className="h-9 min-w-0 rounded border border-border bg-background px-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/40">
          <option value="">모든 위치</option>
          {data.groups.map((entry) => <option value={entry.id} key={entry.id}>{entry.id} ({entry.count})</option>)}
        </select>
      </div>
      <div className={active ? "lg:grid lg:grid-cols-[minmax(0,1fr)_300px]" : ""}>
        <div className="relative h-[clamp(320px,55svh,520px)] overflow-hidden bg-page sm:h-[clamp(440px,68svh,680px)]">
          <div ref={hostRef} className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary" tabIndex={0} role="application" aria-label="3D 자료 지도 화면" aria-describedby="map-keys"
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
          {contextLost && <p role="status" className="absolute left-3 top-3 rounded-lg border border-border bg-background p-2 text-sm">3D 그래픽이 잠시 중단됐어요.</p>}
          <div id="map-legend" className={`${legend ? "block" : "hidden"} pointer-events-none absolute bottom-14 left-3 right-3 rounded border border-border bg-background/95 px-2.5 py-1.5 text-xs text-muted-foreground sm:bottom-3 sm:right-auto sm:block sm:max-w-[calc(100%-260px)] sm:bg-background/85 sm:backdrop-blur-sm`} aria-label="범례">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {(["pdf", "image", "text", "link", "note"] as NodeKind[]).filter((k) => kindCounts[k]).map((k) => (
                <span key={k} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: palette[k] }} />{kindName(k)} <span className="tabular-nums">{kindCounts[k]}</span></span>
              ))}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3">
              <span className="inline-flex items-center gap-1.5"><svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" stroke="currentColor" strokeWidth="2" /></svg>같은 파일</span>
              <span className="inline-flex items-center gap-1.5"><svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" stroke="currentColor" strokeWidth="1.6" strokeDasharray="4 3" /></svg>비슷한 글</span>
              <span className="inline-flex items-center gap-1.5"><svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" stroke="hsl(var(--primary))" strokeWidth="2" /></svg>메모 근거</span>
            </div>
          </div>
          <div className="absolute bottom-3 right-3 flex gap-0.5 rounded border border-border bg-background/90 p-0.5 shadow-sm backdrop-blur-sm" role="group" aria-label="지도 시점 조작">
            <button onClick={() => viewport.current?.back()} disabled={!canGoBack} aria-label="지도 뒤로가기" title="지도 뒤로가기 · 우클릭" className={cameraButton}><ArrowLeft className="h-4 w-4" /></button>
            <button onClick={() => viewport.current?.zoom(0.78)} aria-label="확대" title="확대" className={cameraButton}><Plus className="h-4 w-4" /></button>
            <button onClick={() => viewport.current?.zoom(1.28)} aria-label="축소" title="축소" className={cameraButton}><Minus className="h-4 w-4" /></button>
            <button onClick={() => { setSuggest(false); viewport.current?.group(null); }} aria-label="처음 보기" title="처음 보기 (전체)" className={cameraButton}><Focus className="h-4 w-4" /></button>
            <span className="mx-0.5 my-1.5 w-px bg-border" aria-hidden />
            <button onClick={() => setShowLines((v) => !v)} aria-pressed={showLines} aria-label="연결선 보이기" title={showLines ? "연결선 숨기기" : "연결선 보이기"} className={`${cameraButton} aria-pressed:text-primary`}><Spline className="h-4 w-4" /></button>
            <button onClick={() => setLegend((v) => !v)} aria-pressed={legend} aria-controls="map-legend" aria-label="범례 보기" title="범례" className={`${cameraButton} aria-pressed:bg-accent sm:hidden`}><Shapes className="h-4 w-4" /></button>
          </div>
        </div>
        {active && (
          <aside ref={asideRef} aria-label="선택한 자료" className="border-t border-border bg-background p-4 lg:max-h-[clamp(440px,68svh,680px)] lg:overflow-auto lg:border-l lg:border-t-0">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-2.5 w-2.5 rounded-full" style={{ background: palette[active.kind] }} />{kindName(active.kind)} · {active.group}</p>
                <h2 className="mt-1 break-words text-xl font-bold leading-snug">{active.title}</h2>
              </div>
              <button onClick={() => viewport.current?.node(null)} aria-label="선택 해제" className="grid h-9 w-9 shrink-0 place-items-center rounded-md hover:bg-accent"><X className="h-4 w-4" /></button>
            </div>
            <button onClick={() => onOpen(active.id)} className="mt-3 inline-flex h-8 items-center gap-1.5 rounded bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90">{active.kind === "note" ? "메모 열기" : "원문 열기"}<ArrowUpRight className="h-4 w-4" /></button>
            {related.length > 0 && (
              <div className="mt-4 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-muted-foreground">이어진 것 {related.length}</h3>
                  <button onClick={() => viewport.current?.frameLinks()} className="h-8 rounded px-2 text-xs font-medium text-primary hover:bg-accent">연결 모아 보기</button>
                </div>
                <div className="-mx-2 mt-1">
                  {related.map(({ link, node }) => (
                    <div key={node.id} data-related className="flex items-center gap-1 rounded hover:bg-accent" onMouseEnter={() => viewport.current?.hover(node.id)} onMouseLeave={() => viewport.current?.hover(null)}>
                      <button onClick={() => jump(node.id)} onFocus={() => viewport.current?.hover(node.id)} onBlur={() => viewport.current?.hover(null)} className="flex min-h-10 min-w-0 flex-1 items-start gap-2 px-2 py-1 text-left text-sm" title={node.title}>
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: palette[node.kind] }} />
                        <span className="min-w-0">
                          <span className="block truncate">{node.title}</span>
                          {/* why it is tied; copies with the same name (NAS and this PC, say) are told apart by where they live */}
                          <span className="block truncate text-xs text-muted-foreground">{why(link)}{alike.has(titleKey(node.title)) || node.kind !== "note" ? ` · ${node.where.label}` : ""}</span>
                        </span>
                      </button>
                      {link.type === "evidence" ? (
                        <span className="sr-only">메모 근거</span>
                      ) : (
                        <button onClick={() => onCompare(active.id, node.id)} className="mr-1 h-8 shrink-0 rounded px-2 text-xs text-muted-foreground hover:bg-background hover:text-foreground" aria-label={node.title + " 연결 근거 보기"}>비교</button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
      <p id="map-keys" className="border-t border-border px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">끌어서 회전 · 점이나 이름을 눌러 선택 <span className="hidden sm:inline">· 휠로 확대·축소 · 우클릭으로 뒤로 · 키보드: Esc 선택 해제, + − 확대·축소, 0 처음 보기, [ ] 이어진 자료 짚기·Enter 이동, Backspace 지도 뒤로</span></p>
    </section>
  );
}
