import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MapLink, MapNode } from "../../shared/types.ts";
import { kindName } from "./mapShared.ts";

export type GraphBranch = { node: MapNode; link: MapLink };
export const graphColors: Record<MapLink["type"], string> = { evidence: "#69dfbd", similar: "#97a9ff", same: "#f5bb82" };
const sockets = [
  [-4.5, 1.8, -2.2], [3.9, 1.65, 2.8], [-3.5, -1.2, 2.5],
  [4.7, -1.3, -2.4], [-0.75, 3.7, 0.6], [0.5, -3.25, -0.6],
];

export function graphRelation(link: MapLink, center: string) {
  if (link.type === "evidence") return link.a === center ? "이 메모가 인용한 원문" : "이 자료를 인용한 메모";
  return link.type === "same" ? "같은 원본" : "본문이 비슷함";
}

export default function GraphScene({ center, branches, paused, reset, onSelect }: {
  center: MapNode; branches: GraphBranch[]; paused: boolean; reset: number; onSelect: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef(new Map<string, HTMLElement>());
  const pick = useRef(onSelect);
  pick.current = onSelect;
  const [unavailable, setUnavailable] = useState(false);
  const api = useRef<{ set: (center: string, branches: GraphBranch[]) => void; reset: () => void; pause: (stop: boolean) => void } | null>(null);

  useEffect(() => {
    const viewport = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch {
      setUnavailable(true);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-label", "회전 가능한 3D 지도");
    viewport.prepend(canvas);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xe8fff8, 0x1b2e48, 2.1));
    const light = new THREE.DirectionalLight(0xc1f5e6, 2.4);
    light.position.set(-3, 7, 5);
    scene.add(light);
    const camera = new THREE.PerspectiveCamera(37, 1, 0.1, 120);
    const controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.enableDamping = false;
    controls.maxDistance = 42;
    controls.rotateSpeed = 0.58;
    controls.zoomSpeed = 0.7;

    const group = new THREE.Group();
    scene.add(group);
    const floor = new THREE.Group();
    floor.position.y = -3.85;
    for (const radius of [2.8, 5.75, 7.7]) {
      const points = Array.from({ length: 72 }, (_, i) => {
        const angle = i / 72 * 2 * Math.PI;
        return new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      });
      floor.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ color: 0x527e89, transparent: true, opacity: radius === 5.75 ? 0.32 : 0.18 })));
    }
    scene.add(floor);

    type BranchMesh = { mesh: THREE.Mesh; edge: THREE.Line; target: THREE.Vector3 };
    let shaped: BranchMesh[] = [];
    let seed: THREE.Mesh | null = null;
    let width = 1, height = 1, start = 0, frame = 0, lastFrame = 0, interacting = false, isPaused = false;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const spot = new THREE.Vector3();
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const placed: { left: number; top: number; width: number; height: number }[] = [];
    let down = { x: 0, y: 0 };

    const clear = (part: THREE.Group) => {
      for (const child of [...part.children]) {
        if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
          child.geometry.dispose();
          if (child.material instanceof THREE.Material) child.material.dispose();
        }
        part.remove(child);
      }
    };
    const placeLabel = (object: THREE.Mesh, central = false) => {
      const label = labels.current.get(object.userData.id);
      if (!label) return;
      spot.copy(object.position).project(camera);
      const x = (spot.x + 1) * width / 2;
      const y = (1 - spot.y) * height / 2;
      if (spot.z >= 1 || spot.z <= -1 || x < 0 || x > width || y < 0 || y > height) {
        label.style.visibility = "hidden";
        return;
      }
      const w = label.offsetWidth, h = label.offsetHeight;
      const left = Math.max(6, Math.min(width - w - 6, x - w / 2));
      const offset = central ? 32 : 17;
      const options = [y + offset, y - offset - h, y + offset + h + 5, y - offset - h * 2 - 5];
      const free = (top: number) => top >= 6 && top + h <= height - 6 && placed.every((box) =>
        left + w + 4 < box.left || box.left + box.width + 4 < left ||
        top + h + 4 < box.top || box.top + box.height + 4 < top);
      const top = options.find(free);
      if (top === undefined) {
        label.style.visibility = "hidden";
        return;
      }
      placed.push({ left, top, width: w, height: h });
      label.style.visibility = "visible";
      label.style.transform = `translate(${left.toFixed(1)}px,${top.toFixed(1)}px)`;
      label.style.zIndex = central ? "1000" : String(Math.round((1 - spot.z) * 1000));
    };
    const draw = (now = performance.now()) => {
      const noMotion = motion.matches || isPaused;
      const age = now - start;
      const spread = noMotion ? 1 : 1 - Math.pow(1 - Math.max(0, Math.min(1, age / 640)), 3);
      for (let index = 0; index < shaped.length; index++) {
        const { mesh, edge, target } = shaped[index];
        mesh.position.copy(target).multiplyScalar(spread);
        if (!noMotion && !interacting) {
          mesh.position.y += Math.sin(age / 910 + index * 1.9) * 0.16 * spread;
          mesh.position.z += Math.cos(age / 1220 + index * 1.9) * 0.11 * spread;
        }
        mesh.scale.setScalar(Math.max(0.18, spread));
        const points = edge.geometry.getAttribute("position") as THREE.BufferAttribute;
        points.setXYZ(1, mesh.position.x, mesh.position.y, mesh.position.z);
        points.needsUpdate = true;
      }
      renderer.render(scene, camera);
      placed.length = 0;
      if (seed) placeLabel(seed, true);
      for (const { mesh } of shaped) placeLabel(mesh);
    };
    const tick = (now: number) => {
      frame = 0;
      if (document.hidden || !shaped.length || isPaused || motion.matches) return;
      if (now - lastFrame >= 50 && !interacting) {
        draw(now);
        lastFrame = now;
      }
      frame = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (document.hidden) return;
      draw();
      if (shaped.length && !isPaused && !motion.matches) frame = requestAnimationFrame(tick);
    };
    const resetCamera = () => {
      controls.target.set(0, 0, 0);
      const distance = Math.min(36, Math.max(17.5, 16 / camera.aspect));
      camera.position.set(1.1, 2.9, distance);
      controls.minDistance = width < 500 ? 11 : 8;
      controls.update();
    };
    const resize = () => {
      width = Math.max(1, viewport.clientWidth);
      height = Math.max(1, viewport.clientHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      resetCamera();
      draw();
    };
    const changed = () => draw();
    const beginDrag = () => { interacting = true; };
    const endDrag = () => { interacting = false; };
    const pointerDown = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY }; };
    const pointerUp = (event: PointerEvent) => {
      if (event.button !== 0 || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
      const rect = canvas.getBoundingClientRect();
      pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(shaped.map(({ mesh }) => mesh))[0];
      if (hit) pick.current(hit.object.userData.id);
    };
    const contextLost = () => {
      isPaused = true;
      if (frame) cancelAnimationFrame(frame);
      setUnavailable(true);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    controls.addEventListener("change", changed);
    controls.addEventListener("start", beginDrag);
    controls.addEventListener("end", endDrag);
    canvas.addEventListener("pointerdown", pointerDown);
    canvas.addEventListener("pointerup", pointerUp);
    canvas.addEventListener("webglcontextlost", contextLost);
    document.addEventListener("visibilitychange", wake);
    motion.addEventListener("change", wake);

    api.current = {
      set(id, next) {
        clear(group);
        seed = new THREE.Mesh(new THREE.IcosahedronGeometry(0.93, 2),
          new THREE.MeshStandardMaterial({ color: 0x69dfbd, emissive: 0x183c34, roughness: 0.45, metalness: 0.12 }));
        seed.userData.id = id;
        group.add(seed);
        shaped = next.map(({ node, link }, index) => {
          const color = graphColors[link.type];
          const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(link.type === "evidence" ? 0.57 : 0.48, 1),
            new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.16 }));
          mesh.userData.id = node.id;
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3).setUsage(THREE.DynamicDrawUsage));
          const edge = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.75 }));
          edge.frustumCulled = false;
          group.add(edge, mesh);
          return { mesh, edge, target: new THREE.Vector3(...sockets[index]) };
        });
        start = performance.now();
        wake();
      },
      reset() { resetCamera(); draw(); },
      pause(stop) { isPaused = stop; wake(); },
    };
    resize();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", wake);
      motion.removeEventListener("change", wake);
      controls.dispose();
      clear(group);
      clear(floor);
      renderer.dispose();
      canvas.remove();
      api.current = null;
    };
  }, []);

  useEffect(() => { api.current?.set(center.id, branches); }, [center.id, branches]);
  useEffect(() => { api.current?.pause(paused); }, [paused]);
  useEffect(() => { if (reset) api.current?.reset(); }, [reset]);

  return <div ref={host} className="rf-graph-viewport" data-unavailable={unavailable || undefined}>
    {unavailable && <p role="status">이 브라우저에서는 3D를 열 수 없어요. 아래 자료를 선택해 탐색할 수 있어요.</p>}
    <div className="rf-graph-labels">
      <div className="rf-float-core" ref={(el) => { if (el) labels.current.set(center.id, el); else labels.current.delete(center.id); }}>
        <small>{kindName(center.kind)} · 중심 자료</small><strong title={center.title}>{center.title}</strong>
      </div>
      {branches.map(({ node, link }) => (
        <button key={node.id} type="button" className="rf-graph-label" aria-label={`${node.title} 중심으로 보기`}
          style={{ borderColor: graphColors[link.type] }}
          ref={(el) => { if (el) labels.current.set(node.id, el); else labels.current.delete(node.id); }}
          onClick={() => onSelect(node.id)}>
          <strong title={node.title}>{node.title}</strong><small>{graphRelation(link, center.id)}</small>
        </button>
      ))}
    </div>
  </div>;
}
