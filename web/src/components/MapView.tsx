import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, Library, Orbit, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MapData, MapLink, MapNode } from "../../shared/types.ts";
import { api } from "../api.ts";
import { useDark } from "./ui.tsx";
import { KIND_COLOR, kindName, mapConnections, strength, why, type NodeKind } from "./mapShared.ts";
import { extendMindTree, localMatches, mindBranches, mindPath, mindSlots, visibleMindTree, pageStart, stackCopies, searchTerms, shelves, sortNodes, tieCounts, wallGrid, type MapDensity, type MapSort, type MindNode } from "../../shared/mapStructure.ts";
import { createCardScene, type CardRect, type CardScene, type SceneTheme } from "./mapScene.ts";

/** a title as people read it: two documents with the same one are told apart on the map */
const sameName = (title: string) => title.normalize("NFC").trim().toLocaleLowerCase();
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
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

// colours: the app's kind colours, its primary blue for choices, and one colour per kind of tie
const SHELF_COLORS = {
  light: ["#2563eb", "#0d9468", "#c2410c", "#7c3aed", "#0e7490", "#be185d", "#4d7c0f", "#a16207"],
  dark: ["#6b9bff", "#34d399", "#f0915f", "#a78bfa", "#56ccf2", "#f472b6", "#a3d65c", "#f5b942"],
};
const THEME: Record<"light" | "dark", SceneTheme> = {
  light: { dark: false, bg: "#f2f4f7", accent: "#2463eb", tie: { evidence: "#0d9468", same: "#2463eb", similar: "#7c5cc4", project: "#566879" } },
  dark: { dark: true, bg: "#090b10", accent: "#5c9dff", tie: { evidence: "#34d399", same: "#6b9bff", similar: "#a78bfa", project: "#8b9db2" } },
};

type Kind = "all" | "linked" | NodeKind;
type Saved = { mode?: "mind" | "shelf"; tree?: MindNode[]; trail?: {id: string; branch: number}[]; branch?: number; query: string; density: MapDensity; shelf: string | null; shelfView: boolean; kind: Kind; sort: MapSort; start: number; shelfStart: number; sel: string | null };
const SAVE_KEY = "refind-map-view";
/** The map's own state survives leaving the map and coming back (and a reload in the same tab). */
function readSaved(): Partial<Saved> {
  try { return JSON.parse(sessionStorage.getItem(SAVE_KEY) || "{}") as Partial<Saved>; } catch { return {}; }
}

/** the words of the search, marked where they occur */
function marked(text: string, terms: string[]): ReactNode {
  if (!terms.length || !text) return text;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

/**
 * The material map: one page of cards at a time on a gently curved wall (8 large or 12 smaller), the shelves
 * (where things live) one click away. A card's words are HTML laid over its 3D face, so titles keep one readable
 * size whatever the depth. The first click chooses a card (its summary and ties show); 열기 or Enter opens it.
 *
 * `embedded`: inside the search workspace — the wall shows the search results (`marked`), the workspace keeps
 * its own search and selection panel. `onSelect` reports every change of the chosen card.
 */
export default function MapView({ data: raw, selected: asked, onOpen, onCompare, embedded = false, onSelect, marked: found, visible = true }: {
  visible?: boolean;
  data: MapData; selected: string | null; onOpen: (id: string) => void; onCompare: (a: string, b: string) => void;
  embedded?: boolean; onSelect?: (id: string | null) => void; marked?: string[];
}) {
  const dark = useDark();
  // one card per file: copies stored several times stand behind one card (the app may still name any copy)
  const { data, copies, cardOf } = useMemo(() => stackCopies(raw), [raw]);
  const focus = asked ? cardOf.get(asked) ?? asked : null;
  const results = useMemo(() => found && [...new Set(found.map((id) => cardOf.get(id) ?? id))], [found, cardOf]);
  const tone = dark ? "dark" : "light";
  const saved = useMemo(() => (embedded ? {} : readSaved()), [embedded]);
  const [mode, setMode] = useState(saved.mode ?? "mind");
  const mind = !embedded && mode === "mind";
  const [tree, setTree] = useState(saved.tree ?? []);
  const [trail, setTrail] = useState(saved.trail ?? []);
  const [branch, setBranch] = useState(saved.branch ?? 0);
  const [query, setQuery] = useState(saved.query ?? "");
  const [density, setDensity] = useState<MapDensity>(saved.density ?? "big");
  const [shelf, setShelf] = useState<string | null>(saved.shelf ?? null);
  const [shelfView, setShelfView] = useState(saved.shelfView ?? false);
  const [kind, setKind] = useState<Kind>(saved.kind ?? "all");
  const [sort, setSort] = useState<MapSort>(saved.sort ?? "recent");
  const [start, setStart] = useState(saved.start ?? 0);
  const [shelfStart, setShelfStart] = useState(saved.shelfStart ?? 0);
  const [sel, setSel] = useState<string | null>(saved.sel ?? null);
  const [look, setLook] = useState(false);
  const [reveal, setReveal] = useState<string | null>(null);
  const [remote, setRemote] = useState<{ query: string; ids: string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [box, setBox] = useState({ w: typeof innerWidth === "number" ? innerWidth : 1200, h: 800 });
  const [announce, setAnnounce] = useState("");

  const pendingFocus = useRef<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const lookRef = useRef<HTMLDivElement>(null);
  const scene = useRef<CardScene | null>(null);
  const cardEls = useRef(new Map<string, HTMLButtonElement>());

  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  const connections = useMemo(() => mapConnections(data), [data]);
  const twins = useMemo(() => twinCues(data.nodes), [data]);
  const shelfList = useMemo(() => shelves(data), [data]);
  const shelfColor = useMemo(() => new Map(shelfList.map((g, i) => [g.id, SHELF_COLORS[tone][i % SHELF_COLORS[tone].length]])), [shelfList, tone]);
  const kindColor = (k: NodeKind) => KIND_COLOR[tone][k] ?? KIND_COLOR[tone].file;
  const ties = (id: string) => tieCounts(connections, id).all;

  // --- what the wall shows ---
  const q = query.trim();
  const terms = useMemo(() => searchTerms(q), [q]);
  const matches = useMemo(() => {
    if (!q) return null;
    return new Set([...localMatches(raw.nodes, q).map((id) => cardOf.get(id) ?? id), ...(remote?.query === q ? remote.ids : [])]);
  }, [raw, cardOf, q, remote]);
  const list = useMemo(() => {
    if (embedded) {
      const ids = results?.length ? results : data.nodes.map((n) => n.id);
      const out = ids.map((id) => byId.get(id)).filter((n): n is MapNode => !!n);
      if (focus && byId.has(focus) && !ids.includes(focus)) out.unshift(byId.get(focus)!);
      return out;
    }
    const base = data.nodes.filter((n) => (!shelf || n.group === shelf) && (kind === "all" || (kind === "linked" ? ties(n.id) > 0 : n.kind === kind)));
    return sortNodes(base, sort, connections);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, embedded, results, focus, byId, shelf, kind, sort, connections]);
  const grid = mind ? { cols: box.w < 560 ? 1 : 2, rows: box.w < 560 ? 3 : 2 } : wallGrid(box.w, box.h, density);
  const per = Math.min(mind ? 4 : Infinity, grid.cols * grid.rows);
  const showShelves = !embedded && !mind && shelfView;
  const entryList = mind && matches ? list.filter((n) => matches.has(n.id)) : list;
  const total = showShelves ? shelfList.length : entryList.length;
  const first = pageStart(Math.min(showShelves ? shelfStart : start, Math.max(0, total - 1)), per);
  const wallPage = showShelves ? [] : list.slice(first, first + per);
  const shelfPage = showShelves ? shelfList.slice(first, first + per) : [];
  const active = sel ? byId.get(sel) ?? null : null;
  const activeTies = useMemo(() => (sel ? (connections.get(sel) ?? []) : [])
    .map((link) => ({ link, node: byId.get(link.a === sel ? link.b : link.a) }))
    .filter((t): t is { link: MapLink; node: MapNode } => !!t.node)
    .sort((a, b) => strength(b.link) - strength(a.link)), [sel, connections, byId]);
  const previous = trail.length ? byId.get(trail[trail.length - 1].id) : undefined;
  const narrow = box.w < 680;
  const branches = mind && active ? mindBranches(active, data.nodes, connections.get(active.id) ?? [], previous?.id) : [];
  const branchStart = Math.min(branch, Math.max(0, Math.ceil(branches.length / 2) - 1) * 2);
  const visibleBranches = branches.slice(branchStart, branchStart + 2);
  const starts = mind && !active
    ? entryList.slice(first, first + per)
    : [];
  const extended = mind && active ? extendMindTree(tree, active.id, visibleBranches) : tree;
  useEffect(() => { if (extended !== tree) setTree(extended); }, [extended, tree]);
  const treeNodes = mind && active
    ? visibleMindTree(extended, active.id, narrow, visibleBranches.map((b) => b.node.id)).filter((n) => byId.has(n.id))
    : [];
  const rootId = mind && active ? mindPath(extended, active.id)[0] : undefined;
  const rootOutside = rootId && !treeNodes.some((n) => n.id === rootId) ? byId.get(rootId) : undefined;
  const page = mind ? (active ? treeNodes.map((n) => byId.get(n.id)!) : starts) : wallPage;
  const layout = mind && active ? mindSlots(treeNodes, narrow) : undefined;
  const matchCount = matches ? list.filter((n) => matches.has(n.id)).length : 0;
  const shelfMatches = useMemo(() => {
    const m = new Map<string, number>();
    if (matches) for (const id of matches) { const g = byId.get(id)?.group; if (g) m.set(g, (m.get(g) ?? 0) + 1); }
    return m;
  }, [matches, byId]);
  const kinds = useMemo(() => (["pdf", "image", "text", "link", "file", "note"] as NodeKind[]).filter((k) => data.nodes.some((n) => n.kind === k)), [data]);

  // --- moving around ---
  const goTo = (index: number) => {
    if (showShelves) setShelfStart(pageStart(index, per));
    else setStart(pageStart(index, per));
  };
  const turnPage = (dir: number) => {
    if (mind && active) {
      const next = branchStart + dir * 2;
      if (next < 0 || next >= branches.length) return false;
      setBranch(next);
      return true;
    }
    const next = first + dir * per;
    if (next < 0 || next >= total) return false;
    goTo(next);
    return true;
  };
  const select = (id: string | null) => {
    setSel(id);
    if (!id) setLook(false);
  };
  /** show this document on the wall (clearing a shelf or kind filter that hides it) and choose it */
  const follow = (id: string) => {
    if (id === sel) return;
    if (sel) setTrail((t) => [...t, {id: sel, branch: branchStart}].slice(-32));
    setBranch(0);
    pendingFocus.current = id;
    select(id);
    setLook(false);
  };
  const returnToCue = () => {
    const step = trail.findLast((entry) => byId.has(entry.id));
    if (step) {
      setTrail(trail.slice(0, trail.lastIndexOf(step)));
      setBranch(step.branch);
      pendingFocus.current = step.id;
      select(step.id);
    } else {
      setTrail([]);
      setBranch(0);
      select(null);
    }
  };
  const show = (id: string) => {
    if (mind) { follow(id); return; }
    if (!embedded && !list.some((n) => n.id === id)) {
      setShelf(null);
      setKind("all");
    }
    setShelfView(false);
    setReveal(id);
  };
  useEffect(() => {
    if (!reveal) return;
    const i = list.findIndex((n) => n.id === reveal);
    if (i < 0) return;
    setReveal(null);
    setStart(pageStart(i, per));
    select(reveal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, list, per]);
  // the app (a memo's "지도에서 보기", the search workspace) chooses a card
  useEffect(() => {
    if (focus && byId.has(focus) && focus !== sel) show(focus);
    else if (embedded && !focus && sel) select(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, byId]);
  const reported = useRef<string | null | undefined>(undefined);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  useEffect(() => {
    if (reported.current === sel) return;
    const firstReport = reported.current === undefined;
    reported.current = sel;
    if (firstReport && sel === focus) return;
    onSelectRef.current?.(sel);
  }, [sel, focus]);
  /** one step back: summary → chosen card → shelf (or the shelf view) → the whole wall; search and density stay */
  const back = () => {
    if (look) closeLook();
    else if (sel) { if (mind) returnToCue(); else select(null); }
    else if (showShelves) setShelfView(false);
    else if (shelf) { setShelf(null); setStart(0); }
    else return false;
    return true;
  };
  const canBack = look || !!sel || showShelves || !!shelf;
  const open = (id: string) => {
    if (sel !== id) { if (mind) follow(id); else select(id); }
    setLook(false);
    onOpen(id);
  };
  const step = (dir: number) => {
    if (mind && active) { turnPage(dir); return; }
    if (!list.length) return;
    const i = sel ? list.findIndex((n) => n.id === sel) : -1;
    const next = i < 0 ? (dir > 0 ? first : Math.min(list.length - 1, first + per - 1)) : Math.max(0, Math.min(list.length - 1, i + dir));
    show(list[next].id);
  };
  const nextMatch = () => {
    if (!matches?.size) return;
    const i = sel ? list.findIndex((n) => n.id === sel) : -1;
    const hit = [...list.slice(i + 1), ...list.slice(0, i + 1)].find((n) => matches.has(n.id));
    if (hit) show(hit.id);
  };

  // a new search keeps every card where it is; only when this page has no match does the wall turn to the first one
  useEffect(() => {
    if (mind || !matches?.size || showShelves) return;
    if (page.some((n) => matches.has(n.id))) return;
    const i = list.findIndex((n) => matches.has(n.id));
    if (i >= 0) setStart(pageStart(i, per));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, mind]);
  useEffect(() => {
    if (q.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      api.items(q).then((items) => { if (live) setRemote({ query: q, ids: items.map((i) => cardOf.get(i.id) ?? i.id).filter((id) => byId.has(id)) }); }, () => {});
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [q, byId]);
  useEffect(() => {
    if (embedded) return;
    try { sessionStorage.setItem(SAVE_KEY, JSON.stringify({ mode, tree, trail, branch, query, density, shelf, shelfView, kind, sort, start: first, shelfStart, sel } satisfies Saved)); } catch { /* private mode: the map just starts fresh */ }
  }, [embedded, mode, tree, trail, branch, query, density, shelf, shelfView, kind, sort, first, shelfStart, sel]);
  useEffect(() => {
    const n = sel ? byId.get(sel) : null;
    setAnnounce(n ? `${n.title} 선택 · ${kindName(n.kind)} · 이어진 자료 ${activeTies.length}개 · Enter로 열기` : "");
  }, [sel, byId, activeTies.length]);

  // --- the 3D picture ---
  // made before the bars are measured (both run before paint), so the first frame already has the right framing
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let made: CardScene;
    try {
      made = createCardScene(stage, place);
    } catch {
      setFailed(true);
      return;
    }
    scene.current = made;
    made.setVisible(visible);
    return () => { made.dispose(); scene.current = null; };
  }, []);
  useLayoutEffect(() => { scene.current?.setVisible(visible); }, [visible]);
  useEffect(() => { scene.current?.setTheme(THEME[tone]); }, [tone, failed]);
  const lastFirst = useRef(first);
  const layoutKey = treeNodes.map((n) => `${n.id}:${n.row}:${n.parent}:${n.reason}`).join();
  const wallKey = showShelves ? "s:" + shelfPage.map((g) => g.id).join() : page.map((n) => n.id + (matches ? (matches.has(n.id) ? "+" : "-") : "")).join();
  useEffect(() => {
    const dir = first > lastFirst.current ? 1 : first < lastFirst.current ? -1 : 0;
    lastFirst.current = first;
    scene.current?.setWall(showShelves
      ? shelfPage.map((g) => ({ id: "shelf:" + g.id, color: shelfColor.get(g.id)!, dim: !!matches && !shelfMatches.get(g.id) }))
      : page.map((n) => ({ id: n.id, color: kindColor(n.kind), dim: !(mind && active) && !!matches && !matches.has(n.id), hit: !!matches?.has(n.id) })), grid, dir as -1 | 0 | 1, layout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallKey, grid.cols, grid.rows, tone, failed, mind, narrow, sel, layoutKey]);
  useEffect(() => {
    const links = activeTies.map((t) => ({ to: t.node.id, type: t.link.type }));
    if (mind) {
      scene.current?.setSelected(sel, treeNodes.flatMap((n) => n.parent ? [{
        from: n.parent, to: n.id,
        type: n.reason === "같은 프로젝트" ? "project" : n.reason === "내용 유사" ? "similar" : "evidence",
      }] : []));
    } else {
      scene.current?.setSelected(sel, links);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, activeTies, wallKey, failed, mind, layoutKey]);
  // the bars at the top and bottom leave the wall the room between them
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const r = root.getBoundingClientRect();
      setBox((b) => (Math.abs(b.w - r.width) > 1 || Math.abs(b.h - r.height) > 1 ? { w: r.width, h: r.height } : b));
      const top = topRef.current ? topRef.current.getBoundingClientRect().bottom - r.top + 10 : 14;
      // the bar holds the pager and, once a card is chosen, the dock above it: wide screens keep the dock's room
      // free all the time (nothing jumps when choosing), phones give it up until it is needed
      const bar = bottomRef.current?.parentElement;
      const docked = !!bar?.querySelector(".rf-dock");
      const bottom = bar ? r.bottom - bar.getBoundingClientRect().top + 10 + (embedded || docked || r.width < 560 ? 0 : 60) : 14;
      scene.current?.setMargins({ top: Math.round(top), bottom: Math.round(bottom), side: r.width < 560 ? 10 : 18 });
    };
    measure();
    const o = new ResizeObserver(measure);
    o.observe(root);
    if (topRef.current) o.observe(topRef.current);
    if (bottomRef.current?.parentElement) o.observe(bottomRef.current.parentElement);
    return () => o.disconnect();
  }, [embedded, failed, mind && !!active]);

  /** lay each card's words over its face: one on-screen size, hidden (with the button) when the card is not on screen */
  function place(rects: (CardRect | null)[], ids: (string | null)[]) {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      const el = id ? cardEls.current.get(id) : undefined;
      const r = rects[i];
      if (!el || !id) return;
      if (!r) { el.removeAttribute("data-on"); return; }
      seen.add(id);
      el.dataset.on = "";
      if (pendingFocus.current === id) { pendingFocus.current = null; el.focus({ preventScroll: true }); }
      el.style.transform = `translate(${Math.round(r.x * 4) / 4}px,${Math.round(r.y * 4) / 4}px)`;
      el.style.width = `${r.w}px`;
      el.style.height = `${r.h}px`;
      const chosen = el.getAttribute("aria-pressed") === "true";
      const pad = Math.max(10, Math.min(22, r.w * 0.055));
      const foot = r.h * 0.15;
      // a title takes one line or two: judged from its length (no layout read per frame)
      const chars = (el.querySelector(".rf-mcard-title")?.textContent ?? "").length;
      const lineH = chosen ? 23 : 20;
      const title = (chars * (chosen ? 15.5 : 13.5) > r.w - pad * 2.2 ? 2 : 1) * lineH;
      const lines = Math.max(0, Math.min(chosen ? 5 : 4, Math.floor((r.h - pad - 20 - 8 - title - 17 - foot - 4) / 19)));
      el.style.setProperty("--p", `${pad}px`);
      el.style.setProperty("--foot", `${foot}px`);
      el.style.setProperty("--lines", String(lines));
      el.dataset.lines = String(lines);
      el.toggleAttribute("data-nofoot", foot < 17);
      el.toggleAttribute("data-narrow", r.w < 250);
    });
    for (const [id, el] of cardEls.current) if (!seen.has(id)) el.removeAttribute("data-on");
  }

  // --- input on the wall itself ---
  const press = useRef<{ x: number; y: number; id: number; touch: boolean; moved: boolean } | null>(null);
  const wheel = useRef({ sum: 0, until: 0 });
  const pageRef = useRef(turnPage);
  pageRef.current = turnPage;
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    // the wheel turns pages (one page per notch or per trackpad swipe), never the page behind
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const w = wheel.current;
      const now = performance.now();
      if (now < w.until) return;
      w.sum += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 16 : 1);
      if (Math.abs(w.sum) < 60) return;
      pageRef.current(Math.sign(w.sum));
      w.sum = 0;
      w.until = now + 380;
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);
  const onStageDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    press.current = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== "mouse", moved: false };
    if (e.button === 0) stageRef.current?.focus({ preventScroll: true });
  };
  const onStageMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 6) return;
    p.moved = true;
    if (!p.touch) { scene.current?.turnBy(e.movementX, e.movementY); }
  };
  const onStageUp = (e: React.PointerEvent) => {
    const p = press.current;
    press.current = null;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (p.touch && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) { turnPage(dx < 0 ? 1 : -1); return; }
    if (!p.moved && e.button === 0 && sel) back();
  };

  const onKeys = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
    if (t.matches("input, textarea, select")) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape") { if (back()) done(); return; }
    if (e.key === "/" && !embedded) { done(); searchRef.current?.focus(); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      done();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      if ((sel || look) && !showShelves) step(dir); else turnPage(dir);
      return;
    }
    if (e.key === "PageDown" || e.key === "PageUp") { done(); turnPage(e.key === "PageDown" ? 1 : -1); return; }
    if (e.key === "Enter" && sel && !t.closest("button")) { done(); open(sel); return; }
    if (e.key === " " && sel && !embedded && !t.closest("button:not(.rf-mcard)")) { done(); setLook((v) => !v); }
  };
  // the summary takes the focus; closing it gives the focus back to the card
  useEffect(() => { if (look) lookRef.current?.focus(); }, [look]);
  const closeLook = () => {
    setLook(false);
    if (sel) cardEls.current.get(sel)?.focus({ preventScroll: true });
  };
  // keys pressed with the focus nowhere in particular (after a click on the empty wall, say) still reach the map
  const keysRef = useRef(onKeys);
  keysRef.current = onKeys;
  useEffect(() => {
    if (!visible) return;
    const k = (e: KeyboardEvent) => {
      if (e.target !== document.body || e.defaultPrevented || document.querySelector('[aria-modal="true"]:not([data-map-look])')) return;
      if (!["Escape", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Enter", " ", "/"].includes(e.key)) return;
      keysRef.current({ key: e.key, target: rootRef.current!, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, nativeEvent: e,
        preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() } as unknown as React.KeyboardEvent);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [visible]);

  // --- what it looks like ---
  const ficon = (n: MapNode) => (
    <span className="rf-kind" style={{ color: kindColor(n.kind), background: `${kindColor(n.kind)}${dark ? "2e" : "1c"}` }}>{kindName(n.kind)}</span>
  );
  const whereOf = (n: MapNode) => {
    const cue = twins.get(n.id);
    return cue && cue !== n.where.label ? `${n.where.label} · ${cue}` : n.where.label;
  };
  const docCard = (n: MapNode) => {
    const chosen = n.id === sel;
    const quiet = !(mind && active) && !!matches && !matches.has(n.id);
    const count = ties(n.id);
    const past = mind && !!active && previous?.id === n.id;
    const entry = treeNodes.find((t) => t.id === n.id);
    const reason = entry ? (chosen ? "현재 단서" : entry.reason || "시작 단서") : undefined;
    return (
      <button key={n.id} type="button" ref={(el) => { if (el) cardEls.current.set(n.id, el); else cardEls.current.delete(n.id); }}
        className="rf-mcard" data-map-card={n.id} data-mind-role={entry ? (chosen ? "center" : !entry.parent ? "root" : past ? "trail" : "branch") : undefined} data-mind-parent={entry?.parent ?? undefined} style={{ "--kind": kindColor(n.kind) } as React.CSSProperties} aria-pressed={chosen} data-quiet={quiet ? "" : undefined} data-hit={matches?.has(n.id) ? "" : undefined}
        aria-label={`${n.title}${reason ? ` · ${reason}` : ""} · ${kindName(n.kind)} · ${whereOf(n)}${count ? ` · 연결 ${count}개` : ""}${copies.has(n.id) ? ` · 사본 ${copies.get(n.id)!.length}개` : ""}`}
        onClick={() => (chosen ? (embedded ? open(n.id) : setLook(true)) : past ? returnToCue() : mind ? follow(n.id) : select(n.id))}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); if (mind && !chosen) { if (past) returnToCue(); else follow(n.id); } else open(n.id); } }}
        onFocus={() => scene.current?.setHover(n.id)}
        onBlur={() => scene.current?.setHover(null)}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          const r = e.currentTarget.getBoundingClientRect();
          scene.current?.setHover(n.id, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        }}
        onPointerLeave={() => scene.current?.setHover(null)}
      >
        <span className="rf-mcard-meta" aria-hidden>{reason ? <span className="rf-mind-reason">{reason}</span> : ficon(n)}{!reason && count ? <span className="rf-ties">연결 {count}</span> : null}{copies.has(n.id) ? <span className="rf-ties rf-copies">사본 {copies.get(n.id)!.length}</span> : null}<span className="rf-date">{day(n.date)}</span></span>
        <span className="rf-mcard-title">{marked(n.title, terms)}</span>
        {n.preview ? <span className="rf-mcard-sum" aria-hidden={!chosen}>{marked(n.preview, terms)}</span> : null}
        <span className="rf-mcard-foot" aria-hidden><i style={{ background: shelfColor.get(n.group) }} />{whereOf(n)}</span>
      </button>
    );
  };
  const shelfCard = (g: { id: string; count: number }) => {
    const id = "shelf:" + g.id;
    const sample = list.length ? data.nodes.filter((n) => n.group === g.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4) : [];
    const color = shelfColor.get(g.id)!;
    const hits = shelfMatches.get(g.id) ?? 0;
    return (
      <button key={id} type="button" ref={(el) => { if (el) cardEls.current.set(id, el); else cardEls.current.delete(id); }}
        className="rf-mcard rf-shelf-card" style={{ "--kind": shelfColor.get(g.id) } as React.CSSProperties} aria-pressed={false} data-quiet={matches && !hits ? "" : undefined}
        aria-label={`${g.id} 서재 · 자료 ${g.count}개${matches ? ` · 찾은 자료 ${hits}개` : ""} · 펼치기`}
        onClick={() => { setShelf(g.id); setShelfView(false); setStart(0); select(null); }}
        onFocus={() => scene.current?.setHover(id)} onBlur={() => scene.current?.setHover(null)}
        onPointerMove={(e) => { if (e.pointerType !== "mouse") return; const r = e.currentTarget.getBoundingClientRect(); scene.current?.setHover(id, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}
        onPointerLeave={() => scene.current?.setHover(null)}
      >
        <span className="rf-mcard-meta" aria-hidden><span className="rf-kind" style={{ color, background: `${color}${dark ? "2e" : "1c"}` }}>서재 · {g.count}개</span>{matches ? <span className="rf-ties">찾은 자료 {hits}</span> : null}</span>
        <span className="rf-mcard-title">{g.id}</span>
        <span className="rf-mcard-sum rf-mcard-list" aria-hidden>{sample.map((n) => <span key={n.id}><i style={{ background: kindColor(n.kind) }} />{n.title}</span>)}</span>
        <span className="rf-mcard-foot" aria-hidden><i style={{ background: color }} />눌러서 이 서재 펼치기 →</span>
      </button>
    );
  };

  const ticks = useMemo(() => {
    const n = showShelves || mind ? 0 : list.length;
    if (n <= 1) return [];
    const max = Math.min(n, box.w < 560 ? 24 : 48);
    return Array.from({ length: max }, (_, i) => {
      const idx = Math.floor((i * n) / max);
      return { idx, node: list[idx] };
    });
  }, [list, showShelves, box.w, mind]);
  const end = Math.min(first + per, total);
  const pager = (
    <div ref={bottomRef} className="rf-orn" role="group" aria-label="장 넘기기">
      <button type="button" className="rf-orn-btn" onClick={() => turnPage(-1)} disabled={first === 0} aria-label="이전 장"><ChevronLeft size={15} /></button>
      <span className="rf-orn-count" aria-live="polite">{total ? `${first + 1}–${end}` : "0"} / {total}{showShelves ? " 서재" : ""}{matches && !showShelves ? <b> · 찾은 자료 {matchCount}</b> : null}</span>
      {ticks.length > 0 && <div className="rf-ticks" aria-hidden>
        {ticks.map(({ idx, node }) => (
          <i key={idx} onClick={() => goTo(idx)} title={node.title}
            data-in={idx >= first && idx < end ? "" : undefined} data-sel={node.id === sel ? "" : undefined}
            data-quiet={matches && !matches.has(node.id) ? "" : undefined}
            style={{ background: kindColor(node.kind), color: kindColor(node.kind), height: 9 + Math.min(3, ties(node.id)) * 4 }} />
        ))}
      </div>}
      <button type="button" className="rf-orn-btn" onClick={() => turnPage(1)} disabled={end >= total} aria-label="다음 장"><ChevronRight size={15} /></button>
      {!embedded && !showShelves && <div className="rf-sort" role="group" aria-label={mind ? "시작 단서 순서" : "정렬"}>
        {([["recent", "최신순"], ["linked", "연결순"], ["name", "이름순"]] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={sort === k} onClick={() => { setSort(k); setStart(0); }}>{mind && k === "linked" ? "연결부터" : l}</button>
        ))}
      </div>}
    </div>
  );

  const bigN = wallGrid(box.w, box.h, "big"), manyN = wallGrid(box.w, box.h, "many");
  return (
    <section ref={rootRef} aria-label="자료 지도" onKeyDown={onKeys}
      className={`rf-space rf-map ${dark ? "rf-dark" : ""} ${embedded ? "rf-embedded" : ""} relative h-full min-h-[420px] overflow-hidden`}>
      <p className="sr-only" aria-live="polite">{announce}</p>
      <div ref={stageRef} tabIndex={-1} className={`rf-stage-3d absolute inset-0 outline-none ${failed ? "rf-plain" : ""}`}
        aria-describedby="map-keys"
        onPointerDown={onStageDown} onPointerMove={onStageMove} onPointerUp={onStageUp} onPointerCancel={() => { press.current = null; }}
        onContextMenu={(e) => { if ((e.target as HTMLElement).closest("button")) return; if (back()) e.preventDefault(); }}>
        <div className="rf-mcards" role="list" aria-label={showShelves ? "서재 묶음" : shelf ? `${shelf} 자료` : "자료 카드"}>
          {failed && <p className="rf-plain-note" role="status">이 브라우저에서는 3D로 그릴 수 없어 목록으로 보여 드려요.</p>}
          {showShelves ? shelfPage.map(shelfCard) : page.map(docCard)}
          {!showShelves && !page.length && <p className="rf-empty">{shelf || kind !== "all" ? "이 조건에 맞는 자료가 없어요." : mind && matches ? "일치하는 시작 단서를 찾지 못했어요." : "지도에 표시할 자료가 없어요."}</p>}
        </div>
      </div>

      {!embedded && (
        <div ref={topRef} className={`rf-top ${mind ? "rf-mind-top" : ""}`}>
          <header className="rf-hud">
            {canBack && <button type="button" className="rf-pill rf-back" onClick={back} aria-label="한 단계 뒤로" title="한 단계 뒤로 (Esc)"><ArrowLeft size={15} /><span>뒤로</span></button>}
            <h1 className="rf-brand-m"><Orbit size={16} aria-hidden />자료 지도</h1>
            <label className="rf-search">
              <Search size={15} aria-hidden />
              <input ref={searchRef} value={query} placeholder={mind ? "기억나는 단서로 찾기" : "제목·요약으로 찾기"} aria-label="지도에서 자료 찾기"
                onChange={(e) => { setQuery(e.target.value); if (mind && !active) setStart(0); }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") { e.preventDefault(); nextMatch(); }
                  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (query) setQuery(""); else stageRef.current?.focus(); }
                }} />
              {query ? <button type="button" className="rf-search-x" onClick={() => { setQuery(""); searchRef.current?.focus(); }} aria-label="검색어 지우기"><X size={14} /></button> : <kbd aria-hidden>/</kbd>}
            </label>
            <button type="button" className="rf-pill" onClick={() => { setMode(mind ? "shelf" : "mind"); setLook(false); if (mind && active) { setShelfView(false); setReveal(active.id); } }}>
              {mind ? <Library size={15} /> : <Orbit size={15} />}{mind ? "자료 서가" : "단서 지도"}
            </button>
            {!mind && <><div className="rf-seg" role="group" aria-label="한 화면에 보일 카드 수">
              <button type="button" aria-pressed={density === "big"} onClick={() => setDensity("big")}>크게 {bigN.cols * bigN.rows}장</button>
              <button type="button" aria-pressed={density === "many"} onClick={() => setDensity("many")}>많이 {manyN.cols * manyN.rows}장</button>
            </div>
            <button type="button" className="rf-pill" aria-pressed={showShelves} onClick={() => { setShelfView((v) => !v); select(null); }}>
              <Library size={15} aria-hidden />{showShelves ? "문서 벽으로" : "서재 묶음"}
            </button></>}
          </header>
          {mind && !active && <p className="rf-mind-intro">기억나는 자료에서 시작해 가지를 펼쳐 보세요.</p>}
          {mind && active ? <div className="rf-subhud" aria-label="탐색한 경로">
            {rootOutside && <button type="button" className="rf-shelf" onClick={() => follow(rootOutside.id)}>시작 단서 · {rootOutside.title}</button>}
            {previous ? <button type="button" className="rf-shelf" onClick={returnToCue}>이전 단서 · {previous.title}</button> : null}
            <button type="button" className="rf-shelf" onClick={() => { setTree([]); setTrail([]); setBranch(0); select(null); }}>처음부터</button>
            {matches && <button type="button" className="rf-shelf" onClick={nextMatch}>다음 일치 · {matchCount}개</button>}
          </div> : <nav className="rf-subhud" aria-label="서재와 종류">
            <button type="button" className="rf-shelf" aria-pressed={!shelf && !showShelves} onClick={() => { setShelf(null); setShelfView(false); setStart(0); }}>
              전체 <em>{matches ? matches.size : data.nodes.length}</em>
            </button>
            {shelfList.map((g) => (
              <button key={g.id} type="button" className="rf-shelf" aria-pressed={shelf === g.id && !showShelves} title={g.id}
                onClick={() => { setShelf(g.id); setShelfView(false); setStart(0); select(null); }}>
                <i style={{ background: shelfColor.get(g.id) }} /><span>{g.id}</span> <em>{matches ? shelfMatches.get(g.id) ?? 0 : g.count}</em>
              </button>
            ))}
            <span className="rf-sep" aria-hidden />
            {([["all", "전체 종류"], ...kinds.map((k) => [k, kindName(k)]), ["linked", "연결 있음"]] as [Kind, string][]).map(([k, l]) => (
              <button key={k} type="button" className="rf-kchip" aria-pressed={kind === k} onClick={() => { setKind(k); setStart(0); setShelfView(false); }}>{l}</button>
            ))}
          </nav>}
        </div>
      )}

      <div className="rf-bottom-bar">
        {active && !embedded && (
          <aside className="rf-dock" aria-label="선택한 자료">
            <span className="rf-dock-dot" style={{ background: kindColor(active.kind) }} aria-hidden />
            <span className="rf-dock-title" title={active.title}>{active.title}</span>
            <button type="button" className="rf-open" onClick={() => open(active.id)}>{active.kind === "note" ? "메모 열기" : "원문 열기"}<kbd aria-hidden>↵</kbd></button>
            <button type="button" className="rf-pill" onClick={() => setLook(true)} aria-haspopup="dialog">요약 크게<kbd aria-hidden>Space</kbd></button>
            {activeTies.length > 0 && <span className="rf-dock-ties">연결 {activeTies.length}</span>}
            <button type="button" className="rf-pill rf-dock-x" onClick={() => select(null)} aria-label="선택 해제" title="선택 해제 (Esc)"><X size={14} /><span>Esc</span></button>
          </aside>
        )}
        {mind && active ? <div ref={bottomRef} className="rf-orn" role="group" aria-label="다음 단서">
          {branches.length > 2 && <button type="button" className="rf-orn-btn" onClick={() => turnPage(-1)} disabled={!branchStart} aria-label="이전 관계"><ChevronLeft size={15} /></button>}
          <span className="rf-orn-count">{branches.length ? `다음 단서 ${branchStart + 1}–${branchStart + visibleBranches.length} / ${branches.length}` : "이 자료에서 이어지는 단서가 없어요"}</span>
          {branches.length > 2 && <button type="button" className="rf-orn-btn" onClick={() => turnPage(1)} disabled={branchStart + 2 >= branches.length} aria-label="다음 관계"><ChevronRight size={15} /></button>}
        </div> : pager}
      </div>
      {!embedded && <p id="map-keys" className="rf-hint">{mind ? <><b>클릭</b> 단서 따라가기 · <b>우클릭 · Esc</b> 이전 단서 · <b>Enter</b> 선택한 원문 열기</> : <><b>휠 · ←→</b> 넘기기 · <b>/</b> 찾기 · <b>클릭</b> 선택 · <b>Enter</b> 열기 · <b>Esc</b> 한 단계 뒤로</>}</p>}
      {embedded && <p id="map-keys" className="sr-only">휠이나 좌우 화살표로 넘기고, 카드를 눌러 고르고, Enter로 열어요.</p>}

      {look && active && (
        <div className="rf-ql-back" onPointerDown={(e) => { if (e.target === e.currentTarget) closeLook(); }}>
          <div ref={lookRef} data-map-look className="rf-ql" role="dialog" aria-modal="true" aria-label={`${active.title} 요약`} tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLook(); }
              if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !(e.target as HTMLElement).matches("input")) { e.preventDefault(); e.stopPropagation(); step(e.key === "ArrowRight" ? 1 : -1); }
              if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); e.stopPropagation(); open(active.id); }
            }}>
            <span className="rf-ql-badge" style={{ color: kindColor(active.kind), background: `${kindColor(active.kind)}${dark ? "2e" : "1c"}` }}>{kindName(active.kind)} · {active.group}</span>
            <h2 className="rf-ql-title">{marked(active.title, terms)}</h2>
            <p className="rf-ql-meta">{active.where.detail || active.where.label}{twins.get(active.id) ? ` · ${twins.get(active.id)}` : ""} · {day(active.date)}</p>
            <p className="rf-ql-sum">{active.preview ? marked(active.preview, terms) : "요약이 아직 없어요. 원문을 열어 확인해 보세요."}</p>
            {(active.tags?.length ?? 0) > 0 && <p className="rf-ql-tags">{active.tags!.map((t) => <span key={t}>#{t}</span>)}</p>}
            {copies.has(active.id) && <>
              <h3 className="rf-ql-h">같은 파일의 다른 사본 · {copies.get(active.id)!.length}</h3>
              <ul className="rf-ql-ties">
                {copies.get(active.id)!.slice(0, 12).map((c) => (
                  <li key={c.id}>
                    <button type="button" className="rf-ql-tie" onClick={() => { setLook(false); onOpen(c.id); }}>
                      <i style={{ background: THEME[tone].tie.same }} aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{sameName(c.title) !== sameName(active.title) ? `${c.title} · ` : ""}{c.where.type === "nas" ? c.where.detail : c.where.label}</span>
                      <small>{kindName(c.kind)} · {day(c.date)} {when(c.date).split(" ").pop()}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </>}
            <h3 className="rf-ql-h">연결된 자료 · {activeTies.length}</h3>
            {!activeTies.length && <p className="rf-ql-none">이어진 자료가 아직 없어요.</p>}
            <ul className="rf-ql-ties">
              {activeTies.slice(0, 12).map(({ link, node }) => (
                <li key={node.id}>
                  <button type="button" className="rf-ql-tie" onClick={() => { setLook(false); show(node.id); }}>
                    <i style={{ background: THEME[tone].tie[link.type] }} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{node.title}</span>
                    <small>{why(link)}{twins.get(node.id) && sameName(node.title) === sameName(active.title) ? ` · ${twins.get(node.id)}` : ""}</small>
                  </button>
                  {link.type !== "evidence" && <button type="button" className="rf-ql-cmp" onClick={() => onCompare(active.id, node.id)} aria-label={`${node.title} 연결 근거 보기`}>비교</button>}
                </li>
              ))}
            </ul>
            <div className="rf-ql-foot">
              <span><kbd>←</kbd> <kbd>→</kbd> 닫지 않고 다음 요약 보기</span>
              <span className="flex items-center gap-2">
                <button type="button" className="rf-open" onClick={() => open(active.id)}>{active.kind === "note" ? "메모 열기" : "원문 열기"}<ArrowUpRight size={14} /></button>
                <button type="button" className="rf-pill" onClick={closeLook}>닫기<kbd aria-hidden>Esc</kbd></button>
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
