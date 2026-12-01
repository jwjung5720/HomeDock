import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MapNode, MapLink } from "../../shared/types.ts";

export type TimeLayer = { key: string; label: string; nodes: MapNode[] };
const GAP = 11;
const columns = [[-3.6,1.6],[0,-.8],[3.6,1.05],[-3.35,-1.25],[.1,1.8],[3.3,-1.4]];

export default function TemporalScene({ layers, active, selected, matching, ties, reset, onPick, onMove }: {
  layers: TimeLayer[]; active: number; selected: string | null; matching: Set<string> | null; ties: MapLink[];
  reset: number; onPick: (id: string) => void; onMove: (delta: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onPick, onMove });
  callbacks.current = { onPick, onMove };
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const [unavailable, setUnavailable] = useState(false);
  const api = useRef<{
    load: (groups: TimeLayer[], index: number, id: string | null, hits: Set<string> | null, edges: MapLink[]) => void;
    focus: (index: number, id: string | null) => void;
  } | null>(null);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" }); }
    catch { setUnavailable(true); return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.4));
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-label", "회전 가능한 3D 지도");
    el.prepend(canvas);
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x101b25, 20, 67);
    scene.add(new THREE.HemisphereLight(0xe5fff4, 0x213a51, 2.5));
    const light = new THREE.DirectionalLight(0xe2eeff, 2.2);
    light.position.set(-4, 7, 11);
    scene.add(light);
    const camera = new THREE.PerspectiveCamera(48, 1, .1, 135);
    const controls = new OrbitControls(camera, canvas);
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.rotateSpeed = .45;
    controls.maxPolarAngle = Math.PI * .78;
    controls.minPolarAngle = Math.PI * .26;
    controls.minAzimuthAngle = -Math.PI * .37;
    controls.maxAzimuthAngle = Math.PI * .37;

    const objects = new THREE.Group();
    scene.add(objects);
    const ceiling = 4.25, floor = -3.6, wall = 6.55;
    const books = new Map<string, THREE.Mesh>();
    const projected = new THREE.Vector3();
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, w = 1, h = 1, layer = 0, chosen: string | null = null, fingerprint = "";
    let lastWheel = 0, downX = 0, downY = 0;
    const worldTarget = new THREE.Vector3();
    const eye = new THREE.Vector3();
    let visible = new Set<string>();

    const clear = () => {
      objects.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
          object.geometry.dispose();
          if (object.material instanceof THREE.Material) object.material.dispose();
        }
      });
      objects.clear();
      books.clear();
    };
    const line = (coords: number[], color: number, opacity: number) => {
      const geo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(coords, 3));
      return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, opacity, transparent: true }));
    };
    const draw = () => {
      renderer.render(scene, camera);
      for (const [id, label] of labels.current) {
        const book = books.get(id);
        if (!book || !visible.has(id)) { label.style.visibility = "hidden"; continue; }
        projected.copy(book.position);
        projected.y += 1.08;
        projected.z += .19;
        projected.project(camera);
        const x = (projected.x + 1) * w / 2, y = (1 - projected.y) * h / 2;
        const shown = projected.z > -1 && projected.z < 1 && x > 3 && x < w - 3 && y > 8 && y < h - 24;
        label.style.visibility = shown ? "visible" : "hidden";
        if (shown) {
          const left = Math.max(4, Math.min(w - label.offsetWidth - 4, x - label.offsetWidth / 2));
          label.style.transform = `translate(${left}px,${y}px)`;
          label.style.zIndex = id === chosen ? "30" : "1";
        }
      }
    };
    const cancel = () => { if (frame) cancelAnimationFrame(frame); frame = 0; };
    const focus = (index: number, id: string | null) => {
      layer = index;
      chosen = id;
      const point = id ? books.get(id)?.position : null;
      worldTarget.set(point?.x ?? 0, point?.y ?? .35, point?.z ?? -index * GAP);
      eye.copy(worldTarget).add(new THREE.Vector3(point ? .65 : 0, point ? 1 : .8, 12.7 * Math.max(1, .96 / camera.aspect)));
      cancel();
      if (reduce.matches || document.hidden) {
        camera.position.copy(eye); controls.target.copy(worldTarget); controls.update(); draw(); return;
      }
      const from = camera.position.clone(), lookFrom = controls.target.clone();
      const start = performance.now();
      const animate = (now: number) => {
        const p = Math.min(1, (now - start) / 520);
        const e = 1 - (1 - p) ** 3;
        camera.position.lerpVectors(from, eye, e);
        controls.target.lerpVectors(lookFrom, worldTarget, e);
        controls.update();
        draw();
        frame = p < 1 && !document.hidden ? requestAnimationFrame(animate) : 0;
      };
      frame = requestAnimationFrame(animate);
    };
    const load = (groups: TimeLayer[], index: number, id: string | null, hits: Set<string> | null, edges: MapLink[]) => {
      clear();
      visible = new Set();
      const connected = new Set(edges.flatMap((edge) => [edge.a, edge.b]));
      groups.forEach((group, i) => {
        if (Math.abs(index - i) > 3) return;
        const z = -i * GAP;
        const alpha = i === index ? .77 : .31;
        const frame = [-wall,floor,z,wall,floor,z,wall,floor,z,wall,ceiling,z,wall,ceiling,z,-wall,ceiling,z,-wall,ceiling,z,-wall,floor,z];
        for (const x of [-wall, -3.3, 0, 3.3, wall]) frame.push(x, floor, z + GAP / 2, x, floor, z - GAP / 2);
        for (const x of [-wall, wall]) frame.push(x, ceiling, z + GAP / 2, x, ceiling, z - GAP / 2);
        objects.add(line(frame, 0x79bcb8, alpha));
        // Keep the period being viewed clear of documents behind the camera's destination.
        if (i < index) return;
        const included = [...group.nodes].sort((a,b) => Number(b.id === id) - Number(a.id === id)
          || Number(connected.has(b.id) || hits?.has(b.id)) - Number(connected.has(a.id) || hits?.has(a.id))).slice(0, columns.length);
        included.forEach((node, j) => {
          const [x, y] = columns[j];
          const lit = node.id === id || connected.has(node.id) || hits?.has(node.id);
          const muted = !!hits && !lit;
          const tone = node.id === id ? 0xf4cd87 : node.kind === "note" ? 0x73c9b2 : node.kind === "pdf" ? 0x83a3c4 : 0x9e9cc8;
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.34, 2.08, .28),
            new THREE.MeshStandardMaterial({ color: muted ? 0x31434d : tone, roughness: .62 }));
          mesh.position.set(x, y, z - (j % 2) * 1.8);
          mesh.userData.id = node.id;
          const strokes: number[] = [];
          for (const [k, end] of [.38,.44,.26].entries()) strokes.push(-.43,.45-k*.24,.146,end,.45-k*.24,.146);
          mesh.add(line(strokes, muted ? 0x54656e : 0x19414d, .85));
          objects.add(mesh); books.set(node.id, mesh);
          if (i === index || lit) visible.add(node.id);
        });
      });
      for (const edge of edges) {
        const a = books.get(edge.a), b = books.get(edge.b);
        if (a && b) objects.add(line([...a.position.toArray(), ...b.position.toArray()], edge.type === "evidence" ? 0x80e0c9 : 0xb5b2f3, .8));
      }
      const next = `${index}:${id ?? ""}`;
      if (next !== fingerprint) { fingerprint = next; focus(index, id); }
      else draw();
    };
    const resize = () => {
      w = Math.max(1, el.clientWidth); h = Math.max(1, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      focus(layer, chosen);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    controls.addEventListener("change", draw);
    controls.addEventListener("start", cancel);
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      if (performance.now() - lastWheel < 250) return;
      lastWheel = performance.now();
      callbacks.current.onMove(event.deltaY > 0 ? 1 : -1);
    };
    const down = (event: PointerEvent) => { downX = event.clientX; downY = event.clientY; };
    const up = (event: PointerEvent) => {
      if (event.button !== 0 || Math.hypot(event.clientX - downX, event.clientY - downY) > 5) return;
      const box = canvas.getBoundingClientRect();
      pointer.set((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects([...books.values()], false)[0];
      if (hit) callbacks.current.onPick(hit.object.userData.id);
    };
    const lost = () => { cancel(); setUnavailable(true); };
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("webglcontextlost", lost);
    api.current = { load, focus };
    resize();
    return () => { cancel(); ro.disconnect(); controls.dispose(); clear(); renderer.dispose(); canvas.remove(); api.current = null; };
  }, []);
  useEffect(() => { api.current?.load(layers, active, selected, matching, ties); }, [layers, active, selected, matching, ties]);
  useEffect(() => { if (reset) api.current?.focus(active, selected); }, [reset]); // Reset is an explicit command, independent of selection.
  const overlay = layers.flatMap((group, i) => Math.abs(i - active) <= 3 ? group.nodes : []);
  return <div ref={host} className="rf-graph-viewport rf-time-viewport" data-unavailable={unavailable || undefined}>
    {unavailable && <p role="status">3D를 표시할 수 없어요. 시기와 검색 결과에서 자료를 선택할 수 있습니다.</p>}
    <div className="rf-graph-labels">{overlay.map((node) => (
      <button key={node.id} type="button" className="rf-graph-label" aria-label={`${node.title} 선택`}
        data-match={matching?.has(node.id) || undefined} data-selected={selected === node.id || undefined}
        ref={(button) => { if (button) labels.current.set(node.id, button); else labels.current.delete(node.id); }}
        onClick={() => onPick(node.id)}><strong title={node.title}>{node.title}</strong></button>
    ))}</div>
  </div>;
}
