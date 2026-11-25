import { Maximize2, Minus, Plus, ScanSearch } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MapData, MapLink, MapNode } from "../../shared/types.ts";
import { api } from "../api.ts";

const PALETTE = ["#e2734a", "#4f7fd9", "#2aa198", "#d4a72c", "#9b6bd3", "#7b8794", "#d9534f", "#3c9d5d", "#c75b9b", "#5b8ba8"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function webglOk(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Positions: clusters on a sphere, documents scattered around their cluster (stable per id). */
function layout(data: MapData) {
  const G = data.groups.length;
  const R = 2.6 + G * 0.35;
  const centers = new Map<string, THREE.Vector3>();
  data.groups.forEach((g, i) => {
    const y = G === 1 ? 0 : 1 - (i / (G - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.39996;
    centers.set(g.id, new THREE.Vector3(Math.cos(a) * r * R, y * R * 0.7, Math.sin(a) * r * R));
  });
  const pos = new Map<string, THREE.Vector3>();
  for (const n of data.nodes) {
    const c = centers.get(n.group)!;
    const count = data.groups.find((g) => g.id === n.group)!.count;
    const rad = 0.35 + Math.sqrt(count) * 0.18;
    const r = rng(hash(n.id));
    const u = r() * Math.PI * 2;
    const v = Math.acos(2 * r() - 1);
    const d = Math.cbrt(r()) * rad;
    pos.set(n.id, new THREE.Vector3(c.x + d * Math.sin(v) * Math.cos(u), c.y + d * Math.cos(v), c.z + d * Math.sin(v) * Math.sin(u)));
  }
  return { centers, pos, R };
}

export default function MapView({ data, selected, onOpen, onCompare }: { data: MapData; selected: string | null; onOpen: (id: string) => void; onCompare?: (a: string, b: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const api3 = useRef<{ focusGroup: (g: string | null) => void; focusNode: (id: string) => void; zoom: (f: number) => void; setMatch: (ids: Set<string> | null) => void } | null>(null);
  const compareRef = useRef(onCompare); // not a scene dependency: rebuilding the 3D scene on every render would be wasteful
  compareRef.current = onCompare;
  const [focus, setFocus] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [count, setCount] = useState<number | null>(null);
  const groupColor = useMemo(() => new Map(data.groups.map((g, i) => [g.id, PALETTE[i % PALETTE.length]])), [data]);

  useEffect(() => {
    const host = wrap.current!;
    const lab = labels.current!;
    const { centers, pos, R } = layout(data);
    const nodes = data.nodes;
    const index = new Map(nodes.map((n, i) => [n.id, i]));
    const byId = new Map(nodes.map((n) => [n.id, n]));

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    host.prepend(renderer.domElement);
    renderer.domElement.className = "absolute inset-0 h-full w-full touch-none";
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
    const home = new THREE.Vector3(0, R * 0.55, R * 2.6);
    camera.position.copy(home);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableZoom = false; // plain wheel scrolls the page; Ctrl+wheel zooms (below)
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.5;
    controls.addEventListener("start", () => (controls.autoRotate = false));

    // documents
    const geo = new THREE.SphereGeometry(0.075, 16, 12);
    const mat = new THREE.MeshBasicMaterial();
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, nodes.length));
    mesh.count = nodes.length;
    const m4 = new THREE.Matrix4();
    const base = nodes.map((n) => new THREE.Color(groupColor.get(n.group)));
    const dim = new THREE.Color(0.75, 0.75, 0.78);
    let match: Set<string> | null = null;
    let hover: number | null = null;
    let sel: string | null = null;
    const paint = () => {
      nodes.forEach((n, i) => {
        const on = (!match || match.has(n.id)) && (!focusG || n.group === focusG);
        const c = on ? base[i] : base[i].clone().lerp(dim, 0.85);
        mesh.setColorAt(i, c);
        const s = n.id === sel ? 2.2 : i === hover ? 1.7 : match?.has(n.id) ? 1.4 : 1;
        m4.makeScale(s, s, s).setPosition(pos.get(n.id)!);
        mesh.setMatrixAt(i, m4);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    scene.add(mesh);

    // relations: faint for all, strong for the hovered/selected document
    const allLines = new THREE.BufferGeometry();
    allLines.setFromPoints(data.links.flatMap((l) => [pos.get(l.a)!, pos.get(l.b)!]));
    const faint = new THREE.LineSegments(allLines, new THREE.LineBasicMaterial({ color: 0x8a8f99, transparent: true, opacity: 0.18 }));
    scene.add(faint);
    const hotGeo = new THREE.BufferGeometry();
    const hot = new THREE.LineSegments(hotGeo, new THREE.LineBasicMaterial({ color: 0x18181b, transparent: true, opacity: 0.8 }));
    scene.add(hot);
    const showLinks = (id: string | null) => {
      const ls = id ? data.links.filter((l) => l.a === id || l.b === id) : [];
      hotGeo.setFromPoints(ls.flatMap((l) => [pos.get(l.a)!, pos.get(l.b)!]));
      return ls;
    };

    // camera moves
    let focusG: string | null = null;
    let fly: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number } | null = null;
    const flyTo = (target: THREE.Vector3, dist: number) => {
      controls.autoRotate = false;
      const dir = camera.position.clone().sub(controls.target).normalize();
      fly = { from: camera.position.clone(), to: target.clone().add(dir.multiplyScalar(dist)), tFrom: controls.target.clone(), tTo: target.clone(), t: 0 };
    };

    // HTML labels (crisp text, clickable cluster names)
    lab.innerHTML = "";
    const groupEls = data.groups.map((g) => {
      const b = document.createElement("button");
      b.className = "pointer-events-auto absolute left-0 top-0 whitespace-nowrap rounded-full border border-border bg-background/90 px-2.5 py-1 text-xs font-medium shadow-sm backdrop-blur hover:bg-accent";
      b.innerHTML = `<span class="mr-1 inline-block h-2 w-2 rounded-full" style="background:${groupColor.get(g.id)}"></span>${escapeHtml(g.id)} <span class="text-muted-foreground">${g.count}</span>`;
      b.onclick = () => api3.current!.focusGroup(g.id);
      lab.appendChild(b);
      return b;
    });
    const pool = Array.from({ length: 40 }, () => {
      const s = document.createElement("span");
      s.className = "absolute left-0 top-0 hidden max-w-[200px] truncate rounded bg-background/90 px-1.5 py-0.5 text-[11px] shadow-sm ring-1 ring-border";
      lab.appendChild(s);
      return s;
    });

    const v = new THREE.Vector3();
    const project = (p: THREE.Vector3, w: number, h: number) => {
      v.copy(p).project(camera);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, front: v.z < 1 };
    };

    let W = 0, H = 0;
    const resize = () => {
      W = host.clientWidth;
      H = host.clientHeight;
      renderer.setSize(W, H, false);
      camera.aspect = W / Math.max(1, H);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    let raf = 0;
    const tick = () => {
      if (fly) {
        fly.t = Math.min(1, fly.t + 0.05);
        const e = 1 - Math.pow(1 - fly.t, 3);
        camera.position.lerpVectors(fly.from, fly.to, e);
        controls.target.lerpVectors(fly.tFrom, fly.tTo, e);
        if (fly.t >= 1) fly = null;
      }
      controls.update();
      renderer.render(scene, camera);
      // cluster labels, with simple overlap avoidance
      const placed: { x: number; y: number; w: number }[] = [];
      data.groups.forEach((g, i) => {
        const p = project(centers.get(g.id)!.clone().add(new THREE.Vector3(0, 0.9, 0)), W, H);
        const el = groupEls[i];
        const w = el.offsetWidth || 100;
        let y = p.y;
        for (const dy of [0, 28, -28, 56, -56]) if (!placed.some((q) => Math.abs(q.x - p.x) < (q.w + w) / 2 && Math.abs(q.y - (p.y + dy)) < 26)) { y = p.y + dy; break; }
        placed.push({ x: p.x, y, w });
        el.style.transform = `translate(${p.x - w / 2}px, ${y - 12}px)`;
        const inside = p.front && p.x > 0 && p.x < W && y > 0 && y < H;
        el.style.visibility = inside ? "visible" : "hidden"; // never clickable outside the visible map
        el.style.opacity = focusG && focusG !== g.id ? "0.35" : "1";
      });
      // document titles: inside the focused cluster, or for search matches
      const show = nodes.filter((n) => (focusG ? n.group === focusG : false) || (match && match.has(n.id)) || n.id === sel);
      const used: { x: number; y: number; w: number }[] = [];
      let k = 0;
      for (const n of show) {
        if (k >= pool.length) break;
        const p = project(pos.get(n.id)!, W, H);
        if (!p.front || p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
        const w = Math.min(200, n.title.length * 7 + 14);
        const x = p.x + 9;
        let y: number | null = null;
        for (const dy of [0, 18, -18, 36]) {
          const ty = p.y - 9 + dy;
          if (!used.some((q) => x < q.x + q.w && q.x < x + w && Math.abs(q.y - ty) < 17)) { y = ty; break; }
        }
        if (y == null) continue;
        used.push({ x, y, w });
        const s = pool[k++];
        s.textContent = n.title;
        s.style.transform = `translate(${x}px, ${y}px)`;
        s.classList.remove("hidden");
      }
      for (; k < pool.length; k++) pool[k].classList.add("hidden");
      raf = requestAnimationFrame(tick);
    };

    // picking
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down: { x: number; y: number } | null = null;
    const pick = (e: PointerEvent): MapNode | null => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObject(mesh)[0];
      return hit?.instanceId != null ? nodes[hit.instanceId] : null;
    };
    const el = renderer.domElement;
    el.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
    // a relation line under the pointer (screen distance, so thin lines are easy to hit)
    let hoverLink: MapLink | null = null;
    const pickLink = (e: PointerEvent): MapLink | null => {
      const r = renderer.domElement.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      let best: MapLink | null = null;
      let bestD = 7; // px
      for (const l of data.links) {
        const p = project(pos.get(l.a)!, W, H);
        const q = project(pos.get(l.b)!, W, H);
        if (!p.front || !q.front) continue;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / len2));
        if (t < 0.08 || t > 0.92) continue; // near a dot: that's the dot
        const d = Math.hypot(p.x + t * dx - x, p.y + t * dy - y);
        if (d < bestD) (bestD = d), (best = l);
      }
      return best;
    };
    const moveTip = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      tip.current!.style.transform = `translate(${Math.min(e.clientX - r.left + 14, W - 260)}px, ${e.clientY - r.top + 14}px)`;
    };
    el.addEventListener("pointermove", (e) => {
      const n = pick(e);
      const i = n ? index.get(n.id)! : null;
      const l = n || !compareRef.current ? null : pickLink(e);
      const t = tip.current!;
      if (i !== hover || l !== hoverLink) {
        hover = i;
        hoverLink = l;
        paint();
        if (l) {
          hotGeo.setFromPoints([pos.get(l.a)!, pos.get(l.b)!]);
          const A = byId.get(l.a)!;
          const B = byId.get(l.b)!;
          t.innerHTML = `<b class="font-medium">${l.type === "same" ? "같은 파일" : `비슷한 글 ${l.score}`}</b><br>${escapeHtml(A.title)}<br>↔ ${escapeHtml(B.title)}<div class="mt-1 border-t border-white/20 pt-1 opacity-90">누르면 어떤 문단이 비슷한지 보여요</div>`;
          t.classList.remove("hidden");
        } else {
          const ls = showLinks(n?.id ?? sel);
          if (n) {
            const rel = ls.map((lk) => {
              const o = byId.get(lk.a === n.id ? lk.b : lk.a)!;
              return `${lk.type === "same" ? "같은 파일" : `비슷한 글 ${lk.score}`} · ${escapeHtml(o.title)}`;
            });
            t.innerHTML = `<b class="font-medium">${escapeHtml(n.title)}</b><br><span class="opacity-75">${escapeHtml(n.where.label)} · 누르면 열기</span>${rel.length ? `<div class="mt-1 border-t border-white/20 pt-1 opacity-90">${rel.slice(0, 4).join("<br>")}</div>` : ""}`;
            t.classList.remove("hidden");
          } else t.classList.add("hidden");
        }
      }
      if (n || l) moveTip(e);
      el.style.cursor = n || l ? "pointer" : "grab";
    });
    el.addEventListener("pointerleave", () => {
      hover = null;
      hoverLink = null;
      showLinks(sel);
      tip.current?.classList.add("hidden");
      paint();
    });
    el.addEventListener("pointerup", (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
        const n = pick(e);
        const l = n || !compareRef.current ? null : pickLink(e);
        if (n) onOpen(n.id);
        else if (l) compareRef.current?.(l.a, l.b);
      }
      down = null;
    });
    // Ctrl/⌘ + wheel zooms; a plain wheel keeps scrolling the page
    el.addEventListener(
      "wheel",
      (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        api3.current!.zoom(e.deltaY > 0 ? 1.12 : 0.89);
      },
      { passive: false },
    );

    api3.current = {
      focusGroup: (g) => {
        focusG = g;
        setFocus(g);
        paint();
        if (g) flyTo(centers.get(g)!, 1.6 + Math.sqrt(data.groups.find((x) => x.id === g)!.count) * 0.45);
        else {
          controls.autoRotate = false;
          fly = { from: camera.position.clone(), to: home.clone(), tFrom: controls.target.clone(), tTo: new THREE.Vector3(), t: 0 };
        }
      },
      focusNode: (id) => {
        const p = pos.get(id);
        if (!p) return;
        sel = id;
        showLinks(id);
        paint();
        flyTo(p, 3.2);
      },
      zoom: (f) => {
        controls.autoRotate = false;
        const d = camera.position.clone().sub(controls.target);
        const len = THREE.MathUtils.clamp(d.length() * f, 0.6, R * 6);
        camera.position.copy(controls.target).add(d.setLength(len));
      },
      setMatch: (ids) => {
        match = ids;
        paint();
      },
    };
    paint();
    tick();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      geo.dispose();
      mat.dispose();
      allLines.dispose();
      hotGeo.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      lab.innerHTML = "";
      api3.current = null;
    };
  }, [data, groupColor, onOpen]);

  // the document opened from a list / "지도에서 보기" is highlighted here too (same id)
  useEffect(() => {
    if (selected) api3.current?.focusNode(selected);
  }, [selected, data]);

  // 지도에서 찾기: the real search engine decides what matches
  useEffect(() => {
    const q = filter.trim();
    if (!q) {
      api3.current?.setMatch(null);
      setCount(null);
      return;
    }
    const t = setTimeout(() => {
      api.items(q).then((items) => {
        const ids = new Set(items.map((i) => i.id));
        api3.current?.setMatch(ids);
        setCount(data.nodes.filter((n) => ids.has(n.id)).length);
      }, () => {});
    }, 300);
    return () => clearTimeout(t);
  }, [filter, data]);

  const btn = "pointer-events-auto grid h-10 w-10 place-items-center bg-background/90 hover:bg-accent";
  return (
    <section ref={wrap} className="relative h-[440px] overflow-hidden rounded-xl border border-border bg-card shadow-sm sm:h-[600px]" aria-label="3D 자료 지도">
      <div ref={labels} className="pointer-events-none absolute inset-0" />
      <div ref={tip} className="pointer-events-none absolute left-0 top-0 z-10 hidden max-w-[260px] rounded-md bg-primary px-2.5 py-1.5 text-xs text-primary-foreground shadow-lg" />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-3 sm:p-4">
        <label className="pointer-events-auto flex h-10 min-w-0 max-w-sm flex-1 items-center gap-2 rounded-lg border border-border bg-background/90 px-3 shadow-sm backdrop-blur">
          <ScanSearch className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="지도에서 찾기 · 제목, 글자" aria-label="지도에서 찾기" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
          {count != null && <span className="text-xs tabular-nums text-muted-foreground">{count}개</span>}
        </label>
        {focus && (
          <button onClick={() => api3.current?.focusGroup(null)} className="pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-background/90 px-3 text-sm shadow-sm backdrop-blur hover:bg-accent">
            <Maximize2 className="h-4 w-4" />
            전체 보기
          </button>
        )}
        <span className="hidden flex-1 sm:block" />
        <div className="pointer-events-auto hidden overflow-hidden rounded-lg border border-border shadow-sm sm:flex">
          <button onClick={() => api3.current?.zoom(0.8)} className={btn} aria-label="확대">
            <Plus className="h-4 w-4" />
          </button>
          <button onClick={() => api3.current?.zoom(1.25)} className={`${btn} border-l border-border`} aria-label="축소">
            <Minus className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-4 right-4 hidden items-center justify-between text-xs text-muted-foreground sm:flex">
        <span>끌어서 돌리기 · Ctrl + 휠로 확대 · 이름을 누르면 들어가요 · 점을 누르면 열려요</span>
        <span>덩어리 = 있는 곳 · 선 = 같은 파일 / 비슷한 글 · 선을 누르면 근거</span>
      </div>
    </section>
  );
}

/** Without WebGL: the same documents and groups as a plain list (same ids, same opening). */
export function MapFallback({ data, onOpen }: { data: MapData; onOpen: (id: string) => void }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm" aria-label="자료 지도 (목록)">
      <p className="text-xs text-muted-foreground">이 브라우저에서는 3D를 그릴 수 없어서 같은 묶음을 목록으로 보여 드려요.</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.groups.map((g, i) => (
          <div key={g.id}>
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <span className="h-2 w-2 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
              {g.id} <span className="text-xs font-normal text-muted-foreground">{g.count}</span>
            </div>
            <div className="mt-1">
              {data.nodes
                .filter((n) => n.group === g.id)
                .slice(0, 12)
                .map((n) => (
                  <button key={n.id} onClick={() => onOpen(n.id)} className="block w-full truncate rounded px-1.5 py-1 text-left text-xs hover:bg-accent">
                    {n.title}
                  </button>
                ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
