import { ArrowLeft, ArrowUpRight, Focus, Minus, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MapData, MapLink, MapNode } from "../../shared/types.ts";
import { api } from "../api.ts";
import { KIND } from "./ui.tsx";
import { titleKey } from "../../shared/distinguish.ts";

const COLORS = ["#6edcbc", "#84acff", "#ffae83", "#bb9cff", "#f2cf7b", "#68cce8", "#f28cc1", "#a5d57a"];
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase();

function mapLayout(data: MapData) {
  const groups = new Map(data.groups.map((group, i) => [group.id, {
    center: new THREE.Vector3(),
    color: COLORS[i % COLORS.length],
    radius: Math.max(0.9, Math.sqrt(group.count) * 0.33 + 0.45),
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
    const distance = Math.sqrt(i) * 0.33;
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
  })).filter((entry): entry is { link: MapLink; node: MapNode } => !!entry.node);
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
    controls.minDistance = 0.8;
    controls.maxDistance = span * 8;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

    scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x404778, 1.7));
    const keyLight = new THREE.DirectionalLight(0xfff3da, 1.8);
    keyLight.position.set(-3, 7, 5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x85aaff, 1.1);
    rimLight.position.set(2, 1, -5);
    scene.add(rimLight);
    const pointGeo = new THREE.SphereGeometry(0.14, 18, 12);
    const pointMat = new THREE.MeshStandardMaterial({ roughness: 0.46, metalness: 0.14 });
    const mesh = new THREE.InstancedMesh(pointGeo, pointMat, nodes.length);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const orbit = new THREE.RingGeometry(0.98, 1, 72);
    orbit.rotateX(-Math.PI / 2);
    const groupsVisuals = [...groups].map(([id, group]) => {
      const material = new THREE.MeshBasicMaterial({ color: group.color, opacity: 0.38, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const rings = new THREE.Group();
      for (const radius of [1, 0.72]) {
        const ring = new THREE.Mesh(orbit, material);
        ring.scale.setScalar(group.radius * radius);
        ring.position.y = radius === 1 ? 0 : -0.17;
        rings.add(ring);
      }
      rings.position.copy(group.center);
      scene.add(rings);
      const stems = nodes.filter((node) => node.group === id).flatMap((node) => {
        const point = positions.get(node.id)!;
        return [point, new THREE.Vector3(point.x, group.center.y, point.z)];
      });
      const geometry = new THREE.BufferGeometry().setFromPoints(stems);
      const stemMaterial = new THREE.LineBasicMaterial({ color: group.color, opacity: 0.33, transparent: true, depthWrite: false });
      scene.add(new THREE.LineSegments(geometry, stemMaterial));
      return { id, material, stemMaterial, geometry };
    });
    const pointsFor = (links: MapLink[]) => links.flatMap((link) => [positions.get(link.a)!, positions.get(link.b)!]);
    const faint = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pointsFor(validLinks)),
      new THREE.LineBasicMaterial({ color: 0x94a9d2, opacity: 0.34, transparent: true }),
    );
    const strong = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xb7f2e5, opacity: 0.92, transparent: true }));
    strong.frustumCulled = false;
    scene.add(faint, strong);
    const colors = nodes.map((node) => new THREE.Color(groups.get(node.group)!.color));
    const neutral = new THREE.Color(0x526281);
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
      faint.visible = lines && !activeId && !activeGroup && !searchMatches;
      strong.visible = lines && !!activeId;
      for (const visual of groupsVisuals) {
        const focused = !activeGroup || activeGroup === visual.id;
        visual.material.opacity = focused ? 0.38 : 0.09;
        visual.stemMaterial.opacity = focused ? 0.33 : 0.07;
      }
      nodes.forEach((node, i) => {
        const shown = selectable(node);
        const scale = node.id === activeId ? 2.5 : node.id === hotId ? 1.75 : neighbors.has(node.id) ? 1.45 : shown ? 1 : 0.38;
        mesh.setMatrixAt(i, matrix.makeScale(scale, scale, scale).setPosition(positions.get(node.id)!));
        mesh.setColorAt(i, shown ? colors[i] : neutral);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    let width = 1, height = 1;
    let flight: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; start: number } | null = null;
    let fitted = true;
    const direction = new THREE.Vector3(0.24, 0.57, 1).normalize();
    const overviewDistance = () => span * 2.38 / Math.min(1, camera.aspect);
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
      strong.geometry.dispose();
      strong.geometry = new THREE.BufferGeometry().setFromPoints(pointsFor(edges));
      paint();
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
        move(positions.get(nodeId)!, center ? 2.7 : camera.position.distanceTo(controls.target));
      }
      paint();
    };
    const chooseGroup = (groupId: string | null, reset = false) => {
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
      lines: (visible) => { lines = visible; paint(); },
      frameLinks: () => {
        if (!activeId || !neighbors.size) return;
        const bounds = new THREE.Box3().setFromPoints([activeId, ...neighbors].map((id) => positions.get(id)!));
        const sphere = bounds.getBoundingSphere(new THREE.Sphere());
        remember();
        move(sphere.center, Math.max(2.7, (sphere.radius + 0.35) * 2.8 / Math.min(1, camera.aspect)));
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
      }
      dirty = true;
    };
    const observer = new ResizeObserver(size);
    observer.observe(host);
    size();

    const groupButtons = [...groups].map(([groupId, g]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pointer-events-auto absolute left-0 top-0 max-w-[170px] truncate rounded-md border border-white/15 bg-[#111d31]/95 px-2.5 py-1.5 text-xs font-semibold text-slate-100 shadow-sm hover:bg-slate-700 focus-visible:outline-white";
      b.style.borderLeft = "3px solid " + g.color;
      b.textContent = groupId;
      b.title = groupId;
      b.dataset.mapGroup = groupId;
      b.onclick = () => chooseGroup(groupId === activeGroup ? null : groupId);
      labels.appendChild(b);
      return b;
    });
    const pool = Array.from({ length: 24 }, () => {
      const b = document.createElement("button");
      b.type = "button";
      b.hidden = true;
      b.className = "pointer-events-auto absolute left-0 top-0 max-w-[160px] truncate rounded-md border border-white/15 bg-[#172338]/95 px-2 py-1 text-xs text-slate-100 shadow-sm hover:bg-slate-700 focus-visible:outline-white";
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
      const labelsToShow = screenNodes.filter(({ node }) => node.id === activeId || node.id === hotId || neighbors.has(node.id) || !!activeGroup || !!searchMatches || screenNodes.length <= 9);
      labelsToShow.sort((a, b) => Number(b.node.id === activeId) - Number(a.node.id === activeId)
        || Number(b.node.id === hotId) - Number(a.node.id === hotId)
        || Number(neighbors.has(b.node.id)) - Number(neighbors.has(a.node.id)));
      let i = 0;
      const maxLabels = width < 500 ? 10 : pool.length;
      for (const point of labelsToShow) {
        if (i >= maxLabels) break;
        const b = pool[i];
        b.textContent = point.node.title;
        b.title = point.node.title;
        b.dataset.mapNode = point.node.id;
        b.setAttribute("aria-pressed", String(point.node.id === activeId));
        b.style.fontWeight = point.node.id === activeId ? "600" : "";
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
    // Preserve page scrolling for the wheel and pinch-to-zoom for touch.
    canvas.addEventListener("wheel", (event) => {
      event.stopImmediatePropagation();
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoom(event.deltaY > 0 ? 1.12 : 0.89);
    }, { capture: true, passive: false });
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
      renderer.render(scene, camera);
      drawLabels();
    };
    paint();
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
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
      strong.geometry.dispose();
      strong.material.dispose();
      renderer.dispose();
      canvas.remove();
      labels.replaceChildren();
      viewport.current = null;
    };
  }, [data, layout, byId, connections]);

  useEffect(() => {
    if (selected && byId.has(selected)) viewport.current?.node(selected, true);
  }, [selected, byId]);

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
  const cameraButton = "grid h-10 w-10 place-items-center rounded-lg text-slate-100 hover:bg-slate-700 focus-visible:outline-white disabled:text-slate-500 disabled:hover:bg-transparent";
  return (
    <section aria-label="3D 자료 지도" className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="relative z-20 grid gap-2 border-b border-border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(160px,240px)_auto] sm:items-center">
        <div className="relative min-w-0" onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setSuggest(false);
        }}>
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <input value={query} onChange={(e) => { changeQuery(e.target.value); setSuggest(true); }} onFocus={() => setSuggest(true)} onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && matches[0]) jump(matches[0]);
            if (e.key === "Escape") setSuggest(false);
          }} placeholder="지도에서 자료 찾기" aria-label="지도에서 자료 찾기" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-10 text-sm outline-none focus:border-primary" />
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
        <select aria-label="지도에서 저장 위치로 이동" value={group ?? ""} onChange={(e) => { setSuggest(false); viewport.current?.group(e.target.value || null); }} className="h-10 min-w-0 rounded-lg border border-border bg-background px-2.5 text-sm outline-none focus:border-primary">
          <option value="">전체 저장 위치</option>
          {data.groups.map((entry) => <option value={entry.id} key={entry.id}>{entry.id} ({entry.count})</option>)}
        </select>
        <label className="flex min-h-8 w-fit items-center gap-2 px-1 text-sm text-muted-foreground">
          <input type="checkbox" checked={showLines} onChange={(e) => setShowLines(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />연결선
        </label>
      </div>
      <div className={active ? "lg:grid lg:grid-cols-[minmax(0,1fr)_280px]" : ""}>
        <div className="relative h-[clamp(290px,51svh,480px)] overflow-hidden bg-[#0b1423] bg-[radial-gradient(ellipse_at_44%_34%,#263b56_0%,#15253d_44%,#0b1423_85%)] sm:h-[clamp(420px,66svh,650px)]">
          <div ref={hostRef} className="absolute inset-0"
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
          <div className="absolute bottom-3 right-3 flex gap-0.5 rounded-xl border border-white/15 bg-[#111d31]/95 p-0.5 shadow-sm" role="group" aria-label="지도 시점 조작">
            <button onClick={() => viewport.current?.back()} disabled={!canGoBack} aria-label="지도 뒤로가기" title="지도 뒤로가기 · 우클릭" className={cameraButton}><ArrowLeft className="h-4 w-4" /></button>
            <button onClick={() => viewport.current?.zoom(0.78)} aria-label="확대" title="확대" className={cameraButton}><Plus className="h-4 w-4" /></button>
            <button onClick={() => viewport.current?.zoom(1.28)} aria-label="축소" title="축소" className={cameraButton}><Minus className="h-4 w-4" /></button>
            <button onClick={() => { setSuggest(false); viewport.current?.group(null); }} aria-label="전체 보기" title="전체 보기" className={cameraButton}><Focus className="h-4 w-4" /></button>
          </div>
        </div>
        {active && (
          <aside aria-label="선택한 자료" className="border-t border-border bg-background p-4 lg:max-h-[clamp(420px,66svh,650px)] lg:overflow-auto lg:border-l lg:border-t-0">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-muted-foreground">{active.kind === "note" ? "메모" : KIND[active.kind].label} · {active.group}</p>
                <h2 className="mt-1 break-words text-base font-semibold leading-snug">{active.title}</h2>
              </div>
              <button onClick={() => viewport.current?.node(null)} aria-label="선택 해제" className="grid h-9 w-9 shrink-0 place-items-center rounded-md hover:bg-accent"><X className="h-4 w-4" /></button>
            </div>
            <button onClick={() => onOpen(active.id)} className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90">원본 열기<ArrowUpRight className="h-4 w-4" /></button>
            {related.length > 0 && (
              <div className="mt-4 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-muted-foreground">연결 {related.length}개</h3>
                  <button onClick={() => viewport.current?.frameLinks()} className="min-h-9 rounded-md px-2 text-xs font-medium text-primary hover:bg-accent">연결 모아 보기</button>
                </div>
                <div className="mt-1 divide-y divide-border">
                  {related.map(({ link, node }) => (
                    <div key={node.id} className="flex items-center gap-2 py-1">
                      <button onClick={() => jump(node.id)} className="min-h-10 min-w-0 flex-1 rounded-md text-left text-sm hover:text-primary" title={node.title}>
                        <span className="block truncate">{node.title}</span>
                        {/* copies with the same name (NAS and this PC, say) are told apart by where they live */}
                        {alike.has(titleKey(node.title)) && <span className="block truncate text-xs text-muted-foreground">{node.where.label}</span>}
                      </button>
                      {link.type === "evidence" ? (
                        <span className="shrink-0 px-2 text-xs text-primary">메모 근거</span>
                      ) : (
                        <button onClick={() => onCompare(active.id, node.id)} className="min-h-9 shrink-0 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent" aria-label={node.title + " 연결 근거 보기"}>{link.type === "same" ? "같은 파일" : "근거 보기"}</button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
      <p className="border-t border-border px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">끌어서 회전 · 점이나 이름을 눌러 선택 <span className="hidden sm:inline">· 우클릭으로 뒤로 · Ctrl/⌘ + 휠로 확대</span></p>
    </section>
  );
}
