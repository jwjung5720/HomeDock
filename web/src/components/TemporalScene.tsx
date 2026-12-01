import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MapNode, MapLink } from "../../shared/types.ts";

export type TimeLayer = { key: string; label: string; nodes: MapNode[] };
const GAP = 11;
export const LAYER_SLOTS = 12;
const columns = [
  [-3.8, 1.75, 0], [0, 1.9, 0], [3.8, 1.65, 0],
  [-3.5, -1.15, 0.3], [0.1, -0.95, 0.3], [3.5, -1.25, 0.3],
  [-5.1, 0.35, -2.1], [-1.85, 0.45, -2.2], [1.9, 0.35, -2.2], [5.1, 0.25, -2.1],
  [-1.95, -2.05, -2.4], [2.0, -2.05, -2.4],
] as const;

export default function TemporalScene({ layers, active, page, selected, matching, ties, reset, dark, onPick, onTravel }: {
  layers: TimeLayer[]; active: number; page: number; selected: string | null; matching: Set<string> | null; ties: MapLink[];
  reset: number; dark: boolean; onPick: (id: string) => void; onTravel: (index: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onPick, onTravel });
  callbacks.current = { onPick, onTravel };
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const [unavailable, setUnavailable] = useState(false);
  const api = useRef<{
    load: (groups: TimeLayer[], index: number, pageIndex: number, id: string | null, hits: Set<string> | null, edges: MapLink[], isDark: boolean) => void;
    focus: (index: number, id: string | null) => void;
  } | null>(null);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" }); }
    catch { setUnavailable(true); return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-label", "회전 가능한 3D 지도");
    el.prepend(canvas);
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x181715, 22, 70);
    const hemi = new THREE.HemisphereLight(0xfffbf2, 0x3a3630, 2.2);
    scene.add(hemi);
    const light = new THREE.DirectionalLight(0xfffaf0, 2.0);
    light.position.set(-4, 8, 12);
    scene.add(light);
    const camera = new THREE.PerspectiveCamera(46, 1, .1, 135);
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
    const ceiling = 4.35, floor = -3.65, wall = 6.75;
    const books = new Map<string, THREE.Mesh>();
    const projected = new THREE.Vector3();
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, w = 1, h = 1, layer = 0, chosen: string | null = null;
    let renderedLayer = -1, layerCount = 0, downX = 0, downY = 0;
    let wheelGoal: number | null = null, wheelCommit: number | null = null;
    let timelineZ = 0;
    let pan: { id: number; x: number; y: number } | null = null;
    const worldTarget = new THREE.Vector3();
    const eye = new THREE.Vector3();
    const right = new THREE.Vector3();
    const upVector = new THREE.Vector3();
    const panOffset = new THREE.Vector3();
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
    const arcLine = (a: THREE.Vector3, b: THREE.Vector3, color: number, opacity: number) => {
      const mid = a.clone().add(b).multiplyScalar(0.5);
      mid.y += Math.max(1.35, a.distanceTo(b) * 0.22);
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(24));
      return new THREE.Line(geo, new THREE.LineBasicMaterial({ color, opacity, transparent: true }));
    };
    const draw = () => {
      for (const book of books.values()) {
        const distance = -book.userData.layer * GAP - timelineZ;
        const opacity = THREE.MathUtils.clamp(1 - (distance - .65) / (GAP * .42), 0, 1);
        (book.material as THREE.MeshStandardMaterial).opacity = opacity;
        book.visible = opacity > .01;
        if (book.children[0]) book.children[0].visible = opacity > .6;
      }
      renderer.render(scene, camera);
      for (const [id, label] of labels.current) {
        const book = books.get(id);
        if (!book?.visible || !visible.has(id) || (book.material as THREE.MeshStandardMaterial).opacity < .6) {
          label.style.visibility = "hidden";
          continue;
        }
        projected.copy(book.position);
        projected.y += 1.08;
        projected.z += .19;
        projected.project(camera);
        const x = (projected.x + 1) * w / 2, y = (1 - projected.y) * h / 2;
        const shown = projected.z > -1 && projected.z < 1 && x > 3 && x < w - 3 && y > 8 && y < h - 24;
        label.style.visibility = shown ? "visible" : "hidden";
        if (shown) {
          const left = Math.max(4, Math.min(w - label.offsetWidth - 4, x - label.offsetWidth / 2));
          label.style.transform = `translate(${Math.round(left)}px,${Math.round(y)}px)`;
          label.style.zIndex = id === chosen ? "30" : String(Math.max(1, Math.round((1 - projected.z) * 20)));
        }
      }
    };
    const cancel = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      wheelGoal = null;
    };
    const focus = (index: number, id: string | null) => {
      layer = index;
      chosen = id;
      const point = id ? books.get(id)?.position : null;
      const destinationZ = -index * GAP;
      worldTarget.set(point?.x ?? 0, point?.y ?? .25, destinationZ);
      eye.copy(worldTarget).add(new THREE.Vector3(point ? .55 : 0, point ? .95 : .75, 13.2 * Math.max(1, .96 / camera.aspect)));
      cancel();
      if (reduce.matches || document.hidden) {
        timelineZ = destinationZ;
        camera.position.copy(eye); controls.target.copy(worldTarget); controls.update(); draw(); return;
      }
      const from = camera.position.clone(), lookFrom = controls.target.clone();
      const initialZ = timelineZ;
      const start = performance.now();
      const animate = (now: number) => {
        const p = Math.min(1, (now - start) / 480);
        const e = 1 - (1 - p) ** 3;
        camera.position.lerpVectors(from, eye, e);
        controls.target.lerpVectors(lookFrom, worldTarget, e);
        timelineZ = THREE.MathUtils.lerp(initialZ, destinationZ, e);
        controls.update();
        draw();
        frame = p < 1 && !document.hidden ? requestAnimationFrame(animate) : 0;
      };
      frame = requestAnimationFrame(animate);
    };
    const load = (groups: TimeLayer[], index: number, pageIndex: number, id: string | null, hits: Set<string> | null, edges: MapLink[], isDark: boolean) => {
      clear();
      layerCount = groups.length;
      chosen = id;
      // Harmonize WebGL fog, corridor, and warm paper/ink slab palette with the rest of ReFind
      scene.fog = new THREE.Fog(isDark ? 0x181715 : 0xf2f0ea, 22, 70);
      hemi.color.setHex(isDark ? 0xfffaf0 : 0xffffff);
      hemi.groundColor.setHex(isDark ? 0x38342e : 0xd8d3c8);
      hemi.intensity = isDark ? 2.1 : 2.5;
      light.intensity = isDark ? 1.9 : 1.7;
      const frameColor = isDark ? 0x706a60 : 0xb4aea2;
      const strokeColor = isDark ? 0x2a2722 : 0x575249;
      const mutedColor = isDark ? 0x35322d : 0xdcd8ce;
      const mutedStroke = isDark ? 0x524e47 : 0xb2aca0;
      const selectedColor = isDark ? 0xe5be68 : 0xf2cf72;

      visible = new Set();
      const connected = new Set(edges.flatMap((edge) => [edge.a, edge.b]));
      groups.forEach((group, i) => {
        if (Math.abs(index - i) > 3) return;
        const z = -i * GAP;
        const alpha = i === index ? (isDark ? .52 : .62) : (isDark ? .20 : .26);
        const frame = [-wall,floor,z,wall,floor,z,wall,floor,z,wall,ceiling,z,wall,ceiling,z,-wall,ceiling,z,-wall,ceiling,z,-wall,floor,z];
        for (const x of [-wall, -3.3, 0, 3.3, wall]) frame.push(x, floor, z + GAP / 2, x, floor, z - GAP / 2);
        for (const x of [-wall, wall]) frame.push(x, ceiling, z + GAP / 2, x, ceiling, z - GAP / 2);
        objects.add(line(frame, frameColor, alpha));
        if (i < index - 1) return;
        const offset = i === index ? pageIndex * LAYER_SLOTS : 0;
        const included = group.nodes.slice(offset, offset + LAYER_SLOTS);
        included.forEach((node, j) => {
          const [x, y, dz] = columns[j];
          const lit = node.id === id || connected.has(node.id) || hits?.has(node.id);
          const muted = !!hits && !lit;
          const tone = node.id === id ? selectedColor
            : node.kind === "note" ? (isDark ? 0x6ba68c : 0x89c2a8)
            : node.kind === "pdf" ? (isDark ? 0xc48b66 : 0xdba784)
            : (isDark ? 0x9b9589 : 0xc2bcb0);
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.26, 1.94, .24),
            new THREE.MeshStandardMaterial({ color: muted ? mutedColor : tone, roughness: .68, metalness: .04, transparent: true }));
          mesh.position.set(x, y, z + dz);
          mesh.userData.id = node.id;
          mesh.userData.layer = i;
          const strokes: number[] = [];
          for (const [k, end] of [.34,.40,.24].entries()) strokes.push(-.40,.42-k*.23,.126,end,.42-k*.23,.126);
          mesh.add(line(strokes, muted ? mutedStroke : strokeColor, .75));
          objects.add(mesh); books.set(node.id, mesh);
          if (i === index || lit) visible.add(node.id);
        });
      });
      for (const edge of edges) {
        const a = books.get(edge.a), b = books.get(edge.b);
        if (a && b) {
          const arcCol = edge.type === "evidence" ? (isDark ? 0x73c9a6 : 0x2b7a58) : (isDark ? 0xd4b678 : 0x9c7b38);
          objects.add(arcLine(a.position, b.position, arcCol, .88));
        }
      }
      const changedPeriod = index !== renderedLayer;
      renderedLayer = index;
      if (index === wheelCommit) {
        wheelCommit = null;
        draw();
      } else if (changedPeriod) {
        wheelCommit = null;
        focus(index, id);
      } else {
        draw();
      }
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
      if (!event.deltaY || event.ctrlKey || !layerCount) return;
      event.preventDefault();
      if (pan) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? h : 1;
      const delta = THREE.MathUtils.clamp(event.deltaY * unit, -220, 220) * .017;
      const continuing = wheelGoal !== null;
      if (!continuing) cancel();
      wheelGoal = THREE.MathUtils.clamp((wheelGoal ?? timelineZ) - delta, -(layerCount - 1) * GAP - 3.5, 3.5);
      if (continuing) return;
      let last = performance.now();
      const travel = (now: number) => {
        frame = 0;
        if (wheelGoal === null) return;
        const gap = wheelGoal - timelineZ;
        const done = reduce.matches || Math.abs(gap) < .035;
        const step = done ? gap : gap * (1 - Math.exp(-Math.min(50, now - last) / 105));
        last = now;
        controls.target.z += step;
        camera.position.z += step;
        timelineZ += step;
        controls.update();
        const index = THREE.MathUtils.clamp(Math.round(-timelineZ / GAP), 0, layerCount - 1);
        if (index !== layer) {
          layer = index;
          wheelCommit = index;
          callbacks.current.onTravel(index);
        }
        if (done || document.hidden) wheelGoal = null;
        else frame = requestAnimationFrame(travel);
      };
      frame = requestAnimationFrame(travel);
    };
    const beginPan = (event: PointerEvent) => {
      if (event.button !== 1 || pan) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
      pan = { id: event.pointerId, x: event.clientX, y: event.clientY };
      el.setPointerCapture(event.pointerId);
      el.dataset.panning = "";
    };
    const movePan = (event: PointerEvent) => {
      if (pan?.id !== event.pointerId) return;
      const units = 2 * camera.position.distanceTo(controls.target) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / h;
      right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      upVector.set(0, 1, 0).applyQuaternion(camera.quaternion);
      panOffset.copy(right).multiplyScalar((pan.x - event.clientX) * units)
        .addScaledVector(upVector, (event.clientY - pan.y) * units);
      pan.x = event.clientX;
      pan.y = event.clientY;
      controls.target.add(panOffset);
      camera.position.add(panOffset);
      controls.update();
    };
    const endPan = (event: PointerEvent) => {
      if (pan?.id !== event.pointerId) return;
      pan = null;
      delete el.dataset.panning;
      if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    };
    const stopMiddleAutoscroll = (event: MouseEvent) => { if (event.button === 1) event.preventDefault(); };
    const down = (event: PointerEvent) => { downX = event.clientX; downY = event.clientY; };
    const up = (event: PointerEvent) => {
      if (event.button !== 0 || Math.hypot(event.clientX - downX, event.clientY - downY) > 5) return;
      const box = canvas.getBoundingClientRect();
      pointer.set((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects([...books.values()].filter((book) => book.visible), false)[0];
      if (hit) callbacks.current.onPick(hit.object.userData.id);
    };
    const lost = () => { cancel(); setUnavailable(true); };
    const pointerEvents = new AbortController();
    const { signal } = pointerEvents;
    el.addEventListener("pointerdown", beginPan, { capture: true, signal });
    el.addEventListener("pointermove", movePan, { signal });
    el.addEventListener("pointerup", endPan, { signal });
    el.addEventListener("pointercancel", endPan, { signal });
    el.addEventListener("lostpointercapture", endPan, { signal });
    el.addEventListener("auxclick", stopMiddleAutoscroll, { signal });
    el.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("webglcontextlost", lost);
    api.current = { load, focus };
    resize();
    return () => { cancel(); pointerEvents.abort(); ro.disconnect(); el.removeEventListener("wheel", wheel); controls.dispose(); clear(); renderer.dispose(); canvas.remove(); api.current = null; };
  }, []);
  useEffect(() => { api.current?.load(layers, active, page, selected, matching, ties, dark); }, [layers, active, page, selected, matching, ties, dark]);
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
