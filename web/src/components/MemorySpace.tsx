import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LANES, laneOf, monthTicks, spaceLayout, type MemResult } from "../../shared/memory.ts";

const W = 20, D = 8, H = 4;

/**
 * The space view of 기억 탐색: the current results on three readable axes (x = when, z = which source, y = rank
 * for the current search). An orthographic, gently tilted camera; zoom and pan, with only a little turning. Nothing
 * is drawn while nothing changes. Clicking a mark chooses it (same choice as the list).
 */
export default function MemorySpace({ results, ranked, selected, onSelect }: {
  results: MemResult[]; ranked: boolean; selected: string | null; onSelect: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const api = useRef<{ render: () => void; set: (rs: MemResult[], ranked: boolean, sel: string | null) => void } | null>(null);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setFailed(true); return; }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
    cam.position.set(0, 7, 15); // from the front and a little above: time runs left to right, sources go back
    cam.zoom = 1;
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = false;
    controls.minPolarAngle = Math.PI * 0.22; controls.maxPolarAngle = Math.PI * 0.42; // a slanted view, never upside down
    controls.minAzimuthAngle = -0.5; controls.maxAzimuthAngle = 0.5;
    controls.minZoom = 0.6; controls.maxZoom = 4;
    controls.screenSpacePanning = true;
    controls.target.set(-2.2, H / 3, 0); // room on the left for the source names
    const css = getComputedStyle(document.documentElement);
    const color = (v: string, fb: string) => { const raw = css.getPropertyValue(v).trim(); return raw ? new THREE.Color(`hsl(${raw.split(/\s+/).map((p, i) => (i ? p : p.replace("deg", ""))).join(",")})`) : new THREE.Color(fb); };
    const ink = color("--foreground", "#ddd"), faint = color("--muted-foreground", "#888"), line = color("--border", "#333"), hl = color("--hl", "#c9a640");
    // floor grid: one strip per source lane
    const grid = new THREE.Group();
    for (let i = 0; i < LANES.length; i++) {
      const z = -D / 2 + (i / (LANES.length - 1)) * D;
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-W / 2 - 2.5, 0, z), new THREE.Vector3(W / 2 + 0.5, 0, z)]);
      grid.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: line })));
    }
    scene.add(grid);
    const geo = new THREE.BoxGeometry(0.42, 0.42, 0.42);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    let marks: THREE.InstancedMesh | null = null;
    let stems: THREE.LineSegments | null = null;
    let ties: THREE.LineSegments | null = null;
    let points: { id: string; x: number; y: number; z: number }[] = [];
    let labels: { el: HTMLElement; v: THREE.Vector3 }[] = [];
    const size = () => {
      // the whole floor fits: the time axis plus the lane names on the left
      const w = el.clientWidth, h = el.clientHeight, a = w / Math.max(1, h), half = Math.max(W / 2 + 6, (D + H) * a * 0.55);
      cam.left = -half; cam.right = half; cam.top = half / a; cam.bottom = -half / a;
      cam.updateProjectionMatrix(); renderer.setSize(w, h);
    };
    const place = () => {
      const w = el.clientWidth, h = el.clientHeight;
      for (const l of labels) {
        const p = l.v.clone().project(cam);
        l.el.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px)`;
      }
    };
    const render = () => { renderer.render(scene, cam); place(); };
    const set = (rs: MemResult[], isRanked: boolean, sel: string | null) => {
      for (const o of [marks, stems, ties]) if (o) { scene.remove(o); if (o !== marks) (o as THREE.LineSegments).geometry.dispose(); }
      const shown = rs.slice(0, 150);
      const layout = spaceLayout(shown, isRanked, W, D, H);
      points = layout;
      marks = new THREE.InstancedMesh(geo, mat, Math.max(1, layout.length));
      const m = new THREE.Matrix4();
      layout.forEach((p, i) => {
        const r = shown[i];
        m.makeTranslation(p.x, p.y + 0.17, p.z);
        marks!.setMatrixAt(i, m);
        marks!.setColorAt(i, r.id === sel ? hl : r.found === "neighbor" ? ink.clone().lerp(hl, 0.45) : ink.clone().lerp(faint, 0.25));
      });
      marks.count = layout.length;
      if (marks.instanceColor) marks.instanceColor.needsUpdate = true;
      scene.add(marks);
      // a thin stem shows the height (rank) of each mark
      const sv: number[] = [];
      if (isRanked) for (const p of layout) sv.push(p.x, 0, p.z, p.x, p.y, p.z);
      stems = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(sv, 3)), new THREE.LineBasicMaterial({ color: line }));
      scene.add(stems);
      // real ties only: a neighbour to the item it was found from
      const tv: number[] = [];
      const at = new Map(layout.map((p) => [p.id, p]));
      for (const r of shown) if (r.from && at.has(r.from) && at.has(r.id)) { const a = at.get(r.from)!, b = at.get(r.id)!; tv.push(a.x, a.y + 0.17, a.z, b.x, b.y + 0.17, b.z); }
      ties = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(tv, 3)), new THREE.LineBasicMaterial({ color: hl }));
      scene.add(ties);
      // labels: lanes, months, the chosen item
      const ov = overlay.current!;
      ov.replaceChildren();
      labels = [];
      const label = (text: string, v: THREE.Vector3, cls: string) => { const s = document.createElement("span"); s.className = cls; s.textContent = text; ov.appendChild(s); labels.push({ el: s, v }); };
      LANES.forEach((name, i) => label(name, new THREE.Vector3(-W / 2 - 2.6, 0, -D / 2 + (i / (LANES.length - 1)) * D), "rf-ms-lane"));
      for (const t of monthTicks(shown, W)) label(t.label, new THREE.Vector3(t.x, 0, D / 2 + 0.9), "rf-ms-tick");
      if (layout.some((p) => p.undated)) label("날짜 모름", new THREE.Vector3(-W / 2 - 1.5, 0, D / 2 + 0.9), "rf-ms-tick");
      if (isRanked) label("↑ 검색어와 더 잘 맞음", new THREE.Vector3(-W / 2 - 2.5, H, -D / 2), "rf-ms-axis");
      const chosen = shown.find((r) => r.id === sel);
      const cp = chosen && at.get(chosen.id);
      if (chosen && cp) label(chosen.title, new THREE.Vector3(cp.x, cp.y + 0.6, cp.z), "rf-ms-sel");
      render();
    };
    api.current = { render, set };
    const ray = new THREE.Raycaster();
    const click = (e: PointerEvent) => {
      if (!marks) return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
      const hit = ray.intersectObject(marks)[0];
      if (hit?.instanceId !== undefined && points[hit.instanceId]) onSelectRef.current(points[hit.instanceId].id);
    };
    let down = { x: 0, y: 0 };
    renderer.domElement.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
    renderer.domElement.addEventListener("pointerup", (e) => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) click(e); });
    controls.addEventListener("change", render);
    const ro = new ResizeObserver(() => { size(); render(); });
    ro.observe(el);
    size();
    return () => { ro.disconnect(); controls.dispose(); geo.dispose(); mat.dispose(); renderer.dispose(); renderer.domElement.remove(); api.current = null; };
  }, []);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  useEffect(() => { api.current?.set(results, ranked, selected); }, [results, ranked, selected]);

  if (failed) return <p className="rf-quiet p-6">이 기기에서는 공간 보기를 쓸 수 없어요. 목록으로 같은 탐색을 할 수 있어요.</p>;
  return (
    <div className="rf-ms" aria-label="공간 보기: 가로는 시기, 깊이는 출처, 높이는 검색어와 맞는 정도">
      <div ref={host} className="rf-ms-canvas" />
      <div ref={overlay} className="rf-ms-labels" aria-hidden />
      {results.length > 150 && <p className="rf-ms-note">앞의 150개만 보여요. 필터로 좁혀 보세요.</p>}
      <p className="rf-ms-legend" aria-hidden>가로 시기 · 깊이 출처 · 높이 검색 순위 · <i data-k="n" /> 주변에서 발견 · 끌어서 이동, 휠로 확대</p>
    </div>
  );
}
