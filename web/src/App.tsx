import AiChat from "./components/AiChat.tsx";
import { PanelLeftOpen, Columns2, Maximize2, CalendarDays, HardDrive, History, Home, Inbox, Orbit, NotebookPen, Plus, Search, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AskResult, Health, Item, Job, Kind, NasStatus, OpenedItem } from "../shared/types.ts";
import { api, askApi, locateApi, nasApi, notesApi, todosApi } from "./api.ts";
import { isResourceTab, moveWorkspaceTab, readTabGroups, resourceTabKey, TAB_INSTANCE, type TabGroup } from "../shared/tabGroups.ts";
import { checkEvidence, evidenceNotice, parseEvidenceHash, QUOTE_MAX, type EvidenceRef } from "../shared/evidence.ts";
import { NOTE_ID_RE, suggestTitle } from "../shared/notes.ts";
import { syncs } from "./notesClient.ts";
import type { BodyEditor } from "./bodyEditor.ts";
import Notes, { focusNewNote, NoteHits, NoteLinks, NoteReads, showNoteLine } from "./components/Notes.tsx";
import QuickResults from "./components/QuickResults";
import HomeHub from "./components/HomeHub";
import Toaster, { toast } from "./components/Toast";
import { Resizer, TabStrip, viewNames, type DeskTab } from "./components/WorkspaceChrome";
import Sidebar, { BottomBar } from "./components/Sidebar";
import "./workspace.css";
import { clearDeskDraft, deskDraft } from "./components/Home.tsx";
import { rememberNote } from "./components/AttachNote.tsx";
import type { OpenHint, ViewerNotice } from "./components/Detail.tsx";
import { distinguish } from "../shared/distinguish.ts";
import AskHeader from "./components/AskHeader.tsx";
import Folders from "./components/Folders.tsx";
import Sentence, { type Place } from "./components/Sentence.tsx";
import AddDialog from "./components/AddDialog.tsx";
import Detail from "./components/Detail.tsx";
import Compare from "./components/Compare.tsx";
import Calendar, { isoDay } from "./components/Calendar.tsx";
import JobsPopup from "./components/JobsPopup.tsx";
import { ResultRow } from "./components/ResultCard.tsx";
import { applyTheme, KIND, LoadFailed, readTheme, type ThemePref, useMedia } from "./components/ui.tsx";
import Library from "./components/Library.tsx";
import { EvidenceBoards, WorkContext, WorkflowDialog, WorkspaceSessions, type BoardDraft } from "./components/WorkflowPanels.tsx";
import type { WorkspaceState } from "../shared/workflow.ts";

const FloatingMap = lazy(() => import("./components/FloatingMap.tsx"));
const views = ["home", "all", "folders", "notes", "calendar", "map"] as const;
type View = (typeof views)[number];

// URL hash keeps the search, filter and open item across reloads: #q=...&kind=...&open=...
function readHash(hash = location.hash) {
  const h = new URLSearchParams(hash.slice(1));
  const k = h.get("kind");
  const day = h.get("day");
  const q = h.get("q") || "";
  const v = h.get("view");
  const view = views.find((candidate) => candidate === v)
    ?? (v === "projects" || v === "activity" ? "all" : hash === "#map" ? "map" : day ? "calendar" : q || k ? "all" : "home");
  const note = h.get("note");
  const instance = h.get("tab");
  return {
    instance:instance&&TAB_INSTANCE.test(instance)?instance:null,
    mode: (h.get("mode") === "sentence" ? "sentence" : "word") as Mode,
    // a place in a document (sentence search, evidence link): checked against today's text before anything is painted
    ref: parseEvidenceHash(hash),
    view,
    globalResults: view === "all" && h.get("scope") === "global",
    note: note && NOTE_ID_RE.test(note) ? note : null,
    loc: h.get("root") ? { root: h.get("root")!, dir: h.get("dir") || "" } : null,
    day: day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : isoDay(new Date()),
    q,
    kind: (k && k in KIND ? k : null) as Kind | null,
    open: h.get("open"),
    focus: h.get("focus"),
    // the page or line a search opened the original at (so a reload lands there again)
    hint: h.get("open") && !h.get("at") && (h.get("page") || h.get("line") || h.get("hq"))
      ? { query: h.get("hq") || q || undefined, page: Number(h.get("page")) || null, line: Number(h.get("line")) || null }
      : null,
  };
}
type Mode = "word" | "sentence";
function hashFor(s: { instance?:string|null; globalResults?: boolean; focus?: string | null; view: View; day: string; q: string; kind: Kind | null; open: string | null; loc: { root: string; dir: string } | null; mode: Mode; place: Place | null; note: string | null; hint?: { query?: string; page: number | null; line: number | null } | null }) {
  const h = new URLSearchParams();
  if (s.mode === "sentence") h.set("mode", "sentence");
  if (s.view !== "home") h.set("view", s.view);
  if (s.view === "notes" && s.note) h.set("note", s.note);
  if (s.view === "folders" && s.loc) {
    h.set("root", s.loc.root);
    if (s.loc.dir) h.set("dir", s.loc.dir);
  }
  if (s.view === "calendar" && s.day !== isoDay(new Date())) h.set("day", s.day);
  if ((s.view === "map" || (s.view === "all" && s.q && s.mode === "word")) && s.focus) h.set("focus", s.focus);
  if (s.view === "all" || s.open) {
    if (s.q) h.set("q", s.q);
    if (s.view === "all" && s.q && s.globalResults) h.set("scope", "global");
    if (s.kind) h.set("kind", s.kind);
  }
  if (s.view === "home" && s.open && (s.q || s.kind)) h.set("view", "home");
  if (s.open) h.set("open", s.open);
  if (s.instance && (s.open || (s.view==="notes"&&s.note))) h.set("tab",s.instance);
  if (s.open && s.place) {
    h.set("at", `${s.place.hit.start}-${s.place.hit.end}`);
    h.set("rev", s.place.revision);
    // the words too, so a reload after the document changed can still find (or honestly not find) them
    if (s.place.hit.quote.length <= QUOTE_MAX) h.set("quote", s.place.hit.quote);
  } else if (s.open && s.hint) {
    if (s.hint.page) h.set("page", String(s.hint.page));
    else if (s.hint.line) h.set("line", String(s.hint.line));
    if (s.hint.query && s.hint.query !== s.q) h.set("hq", s.hint.query.slice(0, 200));
  }
  return h.toString().replace(/\(/g, "%28").replace(/\)/g, "%29");
}
function writeHash(s: Parameters<typeof hashFor>[0]) {
  const next = hashFor(s);
  if (location.hash.slice(1) === next) return;
  // Moving to another screen, memo or folder is a step the browser's Back should undo, so it gets its own history
  // entry; typing a query, a page hint or a filter only rewrites the current one. An open original keeps its own
  // layer entry (see viewerEntry), so changes while one is open or closing are never pushed here.
  const a = new URLSearchParams(location.hash.slice(1)), b = new URLSearchParams(next);
  const place = (h: URLSearchParams) => [h.get("view") ?? "", h.get("note") ?? "", h.get("loc") ?? "", h.get("day") ?? ""].join("|");
  const moved = place(a) !== place(b) && !a.get("open") && !b.get("open");
  const url = next ? "#" + next : location.pathname;
  if (moved) history.pushState(null, "", url); else history.replaceState(null, "", url);
  // things that belong to one screen (picking several memos, open menus) end when the place changes
  if (place(a) !== place(b)) dispatchEvent(new Event("refind:navigated"));
}

/** Keep Tab and Shift+Tab inside a modal window. */
function trapTab(e: React.KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button, input, a[href], [tabindex]:not([tabindex='-1'])")].filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
  if (!all.length) return;
  const first = all[0], last = all[all.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

export default function App() {
  const saved = useMemo(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("refind-tabs") || "null");
      if (!raw || !Array.isArray(raw.tabs) || !Array.isArray(raw.snaps)) return null;
      const tabs = (raw.tabs as DeskTab[]).filter(isResourceTab);
      const keys = new Set(tabs.map((tab) => tab.key));
      const snaps = (raw.snaps as [string, unknown][]).filter((entry) => Array.isArray(entry) && keys.has(entry[0]));
      return {tabs, snaps, activeHash: raw.activeHash as unknown, groups: raw.groups as unknown, layout:raw.version===1 ? raw as WorkspaceState : null};
    } catch { return null; }
  }, []);
  const init = useMemo(() => readHash(location.hash || (typeof saved?.activeHash === "string" ? saved.activeHash : "")), [saved]);
  const [view, setView] = useState<View>(init.view);
  const [day, setDay] = useState(init.day);
  const [mode, setMode] = useState<Mode>(init.mode);
  const [place, setPlace] = useState<Place | null>(null);
  const [compare, setCompare] = useState<{ a: string; b: string } | null>(null); // 비슷한 글 근거
  const [mapFocus, setMapFocus] = useState<string | null>(init.focus);
  const [loc, setLoc] = useState(init.loc);
  const [nas, setNas] = useState<NasStatus | null>(null);
  const [nasError, setNasError] = useState("");
  const [nasRefresh, setNasRefresh] = useState(0);
  const [q, setQ] = useState(init.q); // submitted query
  const [input, setInput] = useState(init.q);
  const [kind, setKind] = useState<Kind | null>(init.kind);
  const [open, setOpen] = useState<string | null>(init.open);
  const [tabCopy,setTabCopy] = useState<{base:string|null;token:string}|null>(()=>init.instance?{base:resourceTabKey(init.view==="notes"?init.note:null,init.open),token:init.instance}:null);
  const [deskReference, setDeskReference] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState("");
  const [adding, setAdding] = useState(false);
  const [selectedCapture,setSelectedCapture]=useState("");
  useEffect(()=>{
    const capture=(event:Event)=>{
      const text=(event as CustomEvent<string>).detail;
      if(typeof text==="string"&&text.trim()){setSelectedCapture(text.slice(0,50000));setAdding(true);}
    };
    addEventListener("refind:capture-text",capture);
    return ()=>removeEventListener("refind:capture-text",capture);
  },[]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsMode, setJobsMode] = useState<"open" | "min" | "closed">("min");
  const [health, setHealth] = useState<Health | null>(null);
  const [rail, setRail] = useState(() => {
    try {
      return localStorage.getItem("refind-side") === "rail";
    } catch {
      return false;
    }
  });
  const [drawer, setDrawer] = useState(false);
  const [globalResults, setGlobalResults] = useState(init.globalResults);
  const [searching, setSearching] = useState(false); // the search window (sidebar "검색", Ctrl K)
  // closing the search window puts focus back where it was opened from
  // (remembered on every focus outside a modal window, because the search box takes focus as the window opens)
  const searchOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const seen = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (el instanceof HTMLElement && !el.closest("[aria-modal=true]")) searchOpener.current = el;
    };
    document.addEventListener("focusin", seen);
    return () => document.removeEventListener("focusin", seen);
  }, []);
  // the search window is modal: focus that wanders out (an editor taking it back a moment after Ctrl K) returns
  // to the search box, so what is typed next is a search, not text in the memo underneath
  useEffect(() => {
    if (!searching) return;
    const keep = (e: FocusEvent) => {
      const box = document.querySelector('[role=dialog][aria-label="검색"]');
      if (!box || !(e.target instanceof Node) || box.contains(e.target)) return;
      // never steal focus from another modal dialog open alongside or above the search dialog
      if (e.target instanceof Element && e.target.closest('[aria-modal="true"]')) return;
      qRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", keep, true);
    return () => document.removeEventListener("focusin", keep, true);
  }, [searching]);
  const wasSearching = useRef(false);
  useEffect(() => {
    if (wasSearching.current && !searching) {
      const back = searchOpener.current;
      if (back?.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus();
    }
    wasSearching.current = searching;
  }, [searching]);
  const [recentOpens, setRecentOpens] = useState<OpenedItem[]>([]);
  useEffect(() => {
    if (searching) todosApi.recent().then((r) => setRecentOpens(r.slice(0, 6)), () => setRecentOpens([]));
  }, [searching]);
  const qRef = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState<OpenHint | null>(init.hint);
  // the control / origin that opened the viewer: "돌아가기" restores palette (when opened from desk Ctrl+K) or list focus & scroll
  const opener = useRef<HTMLElement | null>(null);
  const openOrigin = useRef<
    | { kind: "palette"; query: string; itemId: string }
    | { kind: "list"; el: HTMLElement | null; scrollBox: HTMLElement | null; scrollTop: number }
    | null
  >(null);
  const paletteFocusId = useRef<string | null>(null);
  const pendingCitation = useRef<AbortController | null>(null);
  useEffect(() => () => pendingCitation.current?.abort(), []);
  const closeDetail = useCallback(() => {
    pendingCitation.current?.abort();
    opener.current = null;
    openOrigin.current = null;
    setOpen(null);
    setTabCopy(null);
    setDeskReference(false);
    setPlace(null);
    setHint(null);
    setNotice(null);
  }, []);
  /** Open an item from a list; `at` is where the word search found it, `p` an exact place. */
  const openItem = useCallback((id: string, at?: { place?: Place | null; hint?: OpenHint | null; fromPalette?: string | null; besideDesk?: boolean }) => {
    pendingCitation.current?.abort();
    const el = document.activeElement;
    if (at?.fromPalette) {
      opener.current = null;
      openOrigin.current = { kind: "palette", query: at.fromPalette, itemId: id };
    } else {
      const target = el instanceof HTMLElement && el !== document.body ? el : null;
      opener.current = target;
      const scrollBox = target?.closest<HTMLElement>(".scroll-thin") ?? null;
      openOrigin.current = { kind: "list", el: target, scrollBox, scrollTop: scrollBox?.scrollTop ?? 0 };
    }
    setPlace(at?.place ?? null);
    setHint(at?.hint ?? null);
    setNotice(null);
    setSourceOnly(false);
    setDeskReference(!!at?.besideDesk);
    setTabCopy(old=>old?.base==="source:"+id?old:null);
    setOpen(id);
  }, []);
  const [returning, setReturning] = useState<{ el: HTMLElement | null; scrollBox: HTMLElement | null; scrollTop: number } | null>(null);
  const back = useCallback(() => {
    const origin = openOrigin.current;
    const el = opener.current;
    closeDetail();
    if (origin?.kind === "palette") {
      paletteFocusId.current = origin.itemId;
      setInput(origin.query);
      setSearching(true);
      return;
    }
    if (origin?.kind === "list") setReturning({ el: origin.el, scrollBox: origin.scrollBox, scrollTop: origin.scrollTop });
    else if (el) setReturning({ el, scrollBox: null, scrollTop: 0 });
  }, [closeDetail]);
  // after the lists are shown again, restore scroll and focus the result that was opened
  useEffect(() => {
    if (!returning) return;
    setReturning(null);
    if (returning.scrollBox?.isConnected) returning.scrollBox.scrollTop = returning.scrollTop;
    if (returning.el?.isConnected && returning.el.getClientRects().length) returning.el.focus({ preventScroll: true });
  }, [returning]);
  // when returning from an original opened via desk Ctrl+K palette, move focus back to that candidate once it renders
  useEffect(() => {
    if (!searching || !paletteFocusId.current) return;
    const targetId = paletteFocusId.current;
    let tries = 0;
    const tick = () => {
      const btn = document.querySelector<HTMLElement>(`[role=dialog][aria-label="검색"] [data-source-id="${CSS.escape(targetId)}"]`);
      if (btn) {
        paletteFocusId.current = null;
        btn.focus({ preventScroll: true });
        return;
      }
      if (++tries < 25) timer = setTimeout(tick, 40);
      else paletteFocusId.current = null;
    };
    let timer = setTimeout(tick, 40);
    return () => clearTimeout(timer);
  }, [searching]);

  const [noteId, setNoteIdRaw] = useState<string | null>(init.note);
  const activeBase = resourceTabKey(view==="notes"?noteId:null,open);
  const activeInstance = tabCopy?.base===activeBase?tabCopy?.token??null:null;
  const [noteSearch, setNoteSearch] = useState(false);
  const [creating, setCreating] = useState(false);
  // what the viewer says about a place opened from a note or an address; shown only while that place is open
  const [notice, setNotice] = useState<(ViewerNotice & { itemId: string; place: Place | null }) | null>(null);
  const renderedUrl = useRef(location.href);
  const addressViewer = useRef(false);
  const ignoreHashChange = useRef<string | null>(null);
  useEffect(() => {
    if (pendingCitation.current && !pendingCitation.current.signal.aborted) return;
    writeHash({ view, day, q, kind, open, loc, mode, place, globalResults, note: noteId, focus: mapFocus, hint,instance:activeInstance });
    renderedUrl.current = location.href;
  }, [view, day, q, kind, open, loc, mode, place, globalResults, noteId, mapFocus, hint,activeInstance]);
  // The open original is a layer with its own history entry, so the browser / phone Back closes it instead of leaving ReFind.
  // Every other way of closing it ("돌아가기", Esc, switching views) takes that entry back out.
  const viewerEntry = useRef(false);
  const ownBack = useRef(false); // the next popstate is our own history.back()
  const hashNow = useRef(() => {});
  hashNow.current = () => writeHash({ view, day, q, kind, open, loc, mode, place, globalResults, note: noteId, focus: mapFocus, hint,instance:activeInstance });
  const popRef = useRef(() => {});
  popRef.current = () => {
    viewerEntry.current = false;
    back(); // like "돌아가기": focus goes back to the result that opened it
  };
  useEffect(() => {
    if (!open) addressViewer.current = false;
    if (open && !addressViewer.current && !viewerEntry.current) {
      history.pushState(history.state, "", location.href);
      viewerEntry.current = true;
    } else if (!open && viewerEntry.current) {
      viewerEntry.current = false;
      ownBack.current = true;
      history.back();
    }
  }, [open]);
  // the comparison (비슷한 글 근거) is a layer of its own too, whether it opened over the map or over an original,
  // so Back closes just the comparison and the screen under it stays as it was
  const compareEntry = useRef(false);
  useEffect(() => {
    if (compare && !compareEntry.current) {
      history.pushState(history.state, "", location.href);
      compareEntry.current = true;
    } else if (!compare && compareEntry.current) {
      compareEntry.current = false;
      ownBack.current = true;
      history.back();
    }
  }, [compare]);
  useEffect(() => {
    const pop = () => {
      if (ownBack.current) {
        ownBack.current = false;
        ignoreHashChange.current = renderedUrl.current !== location.href ? location.href : null;
        hashNow.current();
        renderedUrl.current = location.href;
        return;
      }
      // Traversal to a different fragment is handled by its hashchange event.
      if (renderedUrl.current !== location.href) return;
      if (compareEntry.current) {
        compareEntry.current = false;
        setCompare(null);
        return;
      }
      if (viewerEntry.current) popRef.current();
    };
    addEventListener("popstate", pop);
    return () => removeEventListener("popstate", pop);
  }, []);
  // An address typed or pasted into this tab (or a plain #link) changes only the hash; show what it names.
  const applyHash = useRef(() => {});
  applyHash.current = () => {
    renderedUrl.current = location.href;
    pendingCitation.current?.abort();
    viewerEntry.current = false;
    compareEntry.current = false;
    const h = readHash();
    setCompare(null);
    setNoteSearch(false);
    setSearching(false);
    setView(h.view);
    setGlobalResults(h.globalResults);
    setSourceFilter("");
    setTagFilter("");
    openOrigin.current = null;
    opener.current = null;
    setDeskReference(false);
    setDay(h.day);
    setMode(h.mode);
    setMapFocus(h.focus);
    setLoc(h.loc);
    setQ(h.q);
    setInput(h.q);
    setKind(h.kind);
    if (h.note) setNoteId(h.note);
    else setNoteIdRaw(null);
    addressViewer.current = !!h.open;
    setHint(h.hint);
    setOpen(h.open);
    setTabCopy(h.instance?{base:resourceTabKey(h.view==="notes"?h.note:null,h.open),token:h.instance}:null);
    if (h.open && h.ref) void openRef(h.ref, "link");
    else {
      setPlace(null);
      setNotice(null);
      setOpen(h.open);
    }
  };
  useEffect(() => {
    const change = (event: HashChangeEvent) => {
      const ignore = ignoreHashChange.current === event.newURL;
      ignoreHashChange.current = null;
      if (!ignore) applyHash.current();
    };
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);

  /** Open a place (note evidence or an address) after checking it against the document as it is now. */
  const openRef = useCallback(async (r: EvidenceRef, from: "note" | "link") => {
    pendingCitation.current?.abort();
    const controller = new AbortController();
    pendingCitation.current = controller;
    const label = from === "note" ? "메모의 근거 링크" : "주소의 위치";
    setDeskReference(false);
    const el = document.activeElement;
    opener.current = from === "note" && el instanceof HTMLElement && el !== document.body ? el : null;
    setHint(null);
    let t: { text: string | null; revision: string };
    try {
      t = await locateApi.text(r.itemId, controller.signal);
      if (controller.signal.aborted) return;
      pendingCitation.current = null;
    } catch (e) {
      if (controller.signal.aborted) return;
      pendingCitation.current = null;
      setPlace(null);
      setNotice({ itemId: r.itemId, place: null, tone: "warn", label, text: `원문을 읽지 못해 위치를 확인하지 못했어요 (${(e as Error).message}).`, quote: r.quote });
      setOpen(r.itemId);
      return;
    }
    const c = checkEvidence(t.text, t.revision, r);
    const p = "hit" in c ? { itemId: r.itemId, revision: t.revision, hit: c.hit } : null;
    const n = evidenceNotice(c, r, from);
    setPlace(p);
    setNotice(n ? { ...n, label, itemId: r.itemId, place: p } : null);
    setSourceOnly(false);
    setOpen(r.itemId);
  }, []);
  // reload with #open=…&at=start-end&rev=…(&quote=…) → rebuild the place only where today's text still holds it
  const [restoring, setRestoring] = useState(!!(init.open && init.ref));
  useEffect(() => {
    if (!init.open || !init.ref) return;
    openRef(init.ref, "link").finally(() => setRestoring(false));
  }, [init, openRef]);
  const setNoteId = useCallback((id: string | null) => {
    setNoteIdRaw(id);
    if (id) rememberNote(id);
  }, []);
  const openNote = useCallback(
    (id: string) => {
      pendingCitation.current?.abort();
      setNoteSearch(false);
      setOpen(null);
      setPlace(null);
      setTabCopy(old=>old?.base==="note:"+id?old:null);
      setNoteId(id);
      setView("notes");
      setDrawer(false);
    },
    [setNoteId],
  );
  // A memo made by "새 메모" and left without a single word is removed when you move on, so blank memos don't pile up
  // (the button can't wait for the first keystroke: the editor needs a real memo to type into).
  const freshNotes = useRef(new Set<string>());
  const leftNote = useRef<string | null>(null);
  useEffect(() => {
    const prev = leftNote.current;
    leftNote.current = view === "notes" ? noteId : null;
    if (!prev || prev === leftNote.current || !freshNotes.current.has(prev)) return;
    const st = syncs.get(prev).state;
    const c = st.draft ?? st.note;
    if (st.status === "loading" || (c && (c.title.trim() || c.body.trim()))) { freshNotes.current.delete(prev); return; }
    freshNotes.current.delete(prev);
    void notesApi.remove(prev).then(() => notesApi.purge(prev)).then(() => {
      setTabs((old) => old.filter((t) => !(t.note === prev && !t.source)));
      dispatchEvent(new Event("refind:notes-changed"));
    }, () => {});
  }, [view, noteId]);
  const newNote = useCallback(async (body = "", title = "", folderId?: string) => {
    if (creating) return false;
    setCreating(true);
    try {
      const n = await notesApi.create({ body, title: title.trim() || suggestTitle(body), folderId }); // no title: its first line, not "제목 없음"
      syncs.get(n.id).seed(n);
      if (!body.trim() && !title.trim()) freshNotes.current.add(n.id);
      pinNextTab.current = true; // a memo you just made is not a preview
      focusNewNote(n.id);
      openNote(n.id);
      return true;
    } catch (e) {
      alert(`새 메모를 만들지 못했어요: ${(e as Error).message}`);
      return false;
    } finally {
      setCreating(false);
    }
  }, [creating, openNote]);
  // "작성 중인 메모에 인용" from the source beside the desk: the draft becomes a memo only now (a visit that only
  // searched leaves nothing behind), the quote goes after the line the caret was on, and writing goes on in that memo
  const citeFromDesk = useCallback(async (md: string) => {
    const first = deskDraft();
    // no title on the desk: name it after the first line or the source, not "제목 없음" (it can be renamed)
    const named = first.title.trim() || suggestTitle(first.body, md);
    const n = await notesApi.create({ title: named, body: first.body });
    // hand off to the memo's NoteSync immediately once the id exists so any typing while PUT is in flight
    // goes into the same save queue (and never splits across the desk and the memo)
    const d = deskDraft();
    clearDeskDraft();
    const s = syncs.get(n.id);
    s.seed(n);
    if (d.title !== first.title || d.body !== first.body) {
      const nextTitle = d.title !== first.title ? d.title.trim() : (d.title.trim() || named);
      s.edit({ title: nextTitle, body: d.body });
    }
    s.rememberCursor(d.caret);
    s.stageAppend(md, true, d.title === first.title);
    focusNewNote(n.id);
    setNoteSearch(false);
    setNoteId(n.id);
    setView("notes");
    await s.flush();
    return n.id;
  }, [setNoteId]);
  // memo and original side by side once there is room for both (narrower: the original takes the screen)
  const wideEditor = useMedia("(min-width: 1000px)");
  type Lead = {id:string;query:string;place:Place|null;hint:OpenHint|null;tab?:string};
  const [lead,setLead] = useState<Lead|null>(()=>{
    const tab=resourceTabKey(init.view==="notes"?init.note:null, init.open, init.instance);
    const savedTab=saved?.snaps.find(entry=>entry[0]===tab)?.[1] as {lead?:Lead}|undefined;
    return savedTab?.lead??null;
  });
  useEffect(()=>{if(!open)setLead(null)},[open]);
  const [sourceOnly,setSourceOnly] = useState(false);
  const stored = (key: string, fallback: number) => { try { const n = Number(localStorage.getItem(key)); return n > 0 ? n : fallback; } catch { return fallback; } };
  const [panelWidth,setPanelWidth] = useState(() => stored("refind-panel-width", 228));
  const [sourceWidth,setSourceWidth] = useState(() => stored("refind-source-width", 510));
  useEffect(() => { try { localStorage.setItem("refind-panel-width", String(panelWidth)); localStorage.setItem("refind-source-width", String(sourceWidth)); } catch {} }, [panelWidth, sourceWidth]);
  const [sourceFilter,setSourceFilter] = useState("");
  const [tagFilter,setTagFilter] = useState("");
  const writingContext = (view === "notes" && !!noteId) || (view === "home" && deskReference);
  const splitSources = wideEditor && !!lead && !!open;
  const fullOriginal = !!open && !restoring && !writingContext && !splitSources;
  const dockOriginal = wideEditor && !!open && !restoring && (writingContext || splitSources);
  // beside a memo: one panel with three tabs (the original being quoted, the memo's quotes, what Claude read)
  // Writing starts as one full-width page: the panel comes with an original (a citation, "/ 자료 인용", Ctrl K) or
  // when asked for with its button, and only for this memo while it is open. Nothing is remembered across visits,
  // so an empty panel never comes back by itself (the old "refind-note-panel" setting is dropped).
  const [restoredLayout] = useState<WorkspaceState|null>(() => {
    try {return JSON.parse(sessionStorage.getItem("refind-restore-layout")??"null");} catch {return null;}
  });
  useEffect(()=>{sessionStorage.removeItem("refind-restore-layout")},[]);
  const [notePanel, setNotePanel] = useState(!!(restoredLayout??saved?.layout)?.notePanel);
  useEffect(() => { try { localStorage.removeItem("refind-note-panel"); } catch {} }, []);
  const [noteTab, setNoteTab] = useState<NonNullable<WorkspaceState["noteTab"]>>((restoredLayout??saved?.layout)?.noteTab??"source");
  const previousPanelNote = useRef(noteId);
  useEffect(() => {
    if (previousPanelNote.current !== noteId && noteTab!=="context" && noteTab!=="evidence") setNotePanel(false);
    previousPanelNote.current = noteId;
  }, [noteId,noteTab]);
  const [workflowDialog,setWorkflowDialog] = useState<"sessions"|"board"|"context"|null>(null);
  const [boardDraft,setBoardDraft] = useState<BoardDraft>();
  const openBoard = (draft?:BoardDraft) => {setBoardDraft(draft);setWorkflowDialog("board");};
  const closeWorkflow = () => {setWorkflowDialog(null);setBoardDraft(undefined);};
  useEffect(()=>{
    const handler = (event:Event) => {
      const {id,from,to,quote} = (event as CustomEvent<{id:string;from:number;to:number;quote:string}>).detail;
      const editor = syncs.peek(id);
      if (!editor)return;
      void editor.flush().then(()=>{
        const note=editor.state.note;
        if (note?.body.slice(from,to)!==quote) {toast("메모를 저장한 뒤 다시 근거에 추가해 주세요.");return;}
        openBoard({itemId:"note:"+id,start:from,end:to,quote,revision:note.revision});
      });
    };
    addEventListener("refind:board-note",handler);
    return ()=>removeEventListener("refind:board-note",handler);
  },[]);
  useEffect(()=>{ if((restoredLayout??saved?.layout)?.sourceOnly)setSourceOnly(true); },[restoredLayout]);
  // an original opening shows it; with it closed and the panel kept open, the panel shows the memo's links instead of an empty 원문 tab
  useEffect(() => { setNoteTab((t) => (open ? "source" : t === "source" ? "links" : t)); }, [open]);
  /** close the panel (and the original in it) and go on writing where the caret and selection were */
  const closeNotePanel = () => {
    setNotePanel(false);
    if (open) closeDetail();
    requestAnimationFrame(() => {
      const view = document.querySelector<BodyEditor>("main .cm-content")?.view;
      view?.focus(); // also puts the page's caret back where the editor's state has it
    });
  };
  const openNotePanel = () => { setNotePanel(true); if (!open) setNoteTab((t) => (t === "source" ? "links" : t)); };
  // the note's search panel stays mounted while an original is open over it, so going back keeps
  // its query, results (no reload), scroll position and the result that had focus
  const noteSearchOpen = view === "notes" && !!noteId && noteSearch;
  const showNoteSearch = noteSearchOpen && !open;
  const closeSearchRef = useRef<HTMLButtonElement>(null);
  const searchScroll = useRef<HTMLDivElement>(null);
  const searchTop = useRef(0);
  useEffect(() => {
    if (noteSearchOpen && !wideEditor) closeSearchRef.current?.focus({ preventScroll: true });
  }, [noteSearchOpen, wideEditor]);
  useEffect(() => {
    searchTop.current = 0;
    if (searchScroll.current) searchScroll.current.scrollTop = 0;
  }, [q, mode, view, globalResults]);
  useLayoutEffect(() => {
    if (showNoteSearch && searchScroll.current) searchScroll.current.scrollTop = searchTop.current;
  }, [showNoteSearch]);
  const closeNoteSearch = useCallback(() => {
    // focus was inside the panel that is going away: on a desk, back to the search box it came from
    // (on a phone that would pop the keyboard up, so it is left alone)
    const inside = !!document.activeElement?.closest("[data-note-search]");
    setNoteSearch(false);
    if (inside && wideEditor) qRef.current?.focus({ preventScroll: true });
  }, [wideEditor]);
  useEffect(() => {
    if (!showNoteSearch) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeNoteSearch();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [showNoteSearch, closeNoteSearch]);
  // Avoid overlapping status requests and refresh promptly while a manual scan is running.
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      let delay = 30_000;
      try {
        const status = await nasApi.status();
        if (!live) return;
        setNas(status);
        setNasError("");
        if (status.working) delay = 2000;
      } catch (error) {
        if (!live) return;
        setNasError((error as Error).message);
      }
      timer = setTimeout(tick, delay);
    };
    void tick();
    return () => { live = false; clearTimeout(timer); };
  }, [nasRefresh]);

  const [askResponse, setAskResponse] = useState<{ query: string; result: AskResult } | null>(null);
  const asked = mode === "word" && askResponse?.query === q ? askResponse.result : null;
  const searchRequest = useRef(0);
  const searchAcrossSources = (view === "all" && globalResults) || noteSearchOpen;
  const load = useCallback(() => {
    const request = ++searchRequest.current;
    setErr("");
    const fail = (e: Error) => {
      if (request !== searchRequest.current) return;
      setItems([]);
      setErr(e.message);
    };
    if (!q || mode === "sentence" || !searchAcrossSources) {
      setAskResponse(null);
      setItems([]);
      return;
    }
    // a search box query is read as a question: terms + filters → numbered evidence
    askApi(q).then((r) => {
      if (request !== searchRequest.current) return;
      setAskResponse({ query: q, result: r });
      setItems(r.items ?? r.evidence.map((e) => e.item)); // every match; the first 8 are the numbered evidence
    }, fail);
  }, [q, mode, searchAcrossSources]);
  const hl = asked ? asked.plan.terms.join(" ") : q; // what to highlight in originals
  useEffect(() => {
    setItems(null);
    load();
  }, [load]);
  // checked again now and then and on coming back to the window, so the "Karakeep 연결 끊김" bar comes and goes
  useEffect(() => {
    const check = () => api.health().then(setHealth, () => setHealth({ karakeep: false, ai: false }));
    check();
    const t = setInterval(check, 30_000);
    addEventListener("focus", check);
    return () => { clearInterval(t); removeEventListener("focus", check); };
  }, []);

  // processing popup: poll while something is running, refresh results when a job ends
  const runningRef = useRef(0);
  const pollJobs = useCallback(() => {
    api.jobs().then((js) => {
      const recent = js.filter((j) => Date.now() - Date.parse(j.startedAt) < 6 * 3600_000);
      const running = recent.filter((j) => j.state === "running").length;
      if (running < runningRef.current) {
        load();
        dispatchEvent(new Event("refind:library-changed"));
      }
      runningRef.current = running;
      setJobs(recent);
    }, () => {});
  }, [load]);
  useEffect(() => { // a memo's dated lines went onto the calendar
    const added = (e: Event) => toast(`메모의 날짜 ${(e as CustomEvent<number>).detail}개를 일정에 넣었어요`, { label: "일정 보기", run: () => navigate("calendar") });
    addEventListener("refind:calendar-added", added);
    return () => removeEventListener("refind:calendar-added", added);
  });
  useEffect(() => { // files dropped on the home page
    const started = () => { setJobsMode("open"); pollJobs(); dispatchEvent(new Event("refind:library-changed")); };
    addEventListener("refind:jobs-started", started);
    return () => removeEventListener("refind:jobs-started", started);
  }, [pollJobs]);
  useEffect(() => {
    pollJobs();
    const t = setInterval(pollJobs, 2000);
    return () => clearInterval(t);
  }, [pollJobs]);

  const toggleSide = useCallback(() => {
    if (innerWidth < 768) setDrawer((d) => !d);
    else
      setRail((r) => {
        try {
          localStorage.setItem("refind-side", r ? "open" : "rail");
        } catch {}
        return !r;
      });
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        // do not stack the search dialog on top of another open modal (e.g. NoteHistory, Compare)
        const existingModal = document.querySelector('[aria-modal="true"], dialog[open]');
        if (existingModal && existingModal.getAttribute("aria-label") !== "검색") return;
        e.preventDefault();
        setSearching(true);
        setDrawer(false);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && !e.defaultPrevented && !(e.target as HTMLElement).closest("input,textarea,[contenteditable=true]")) {
        e.preventDefault();
        toggleSide();
      }
      if (e.key === "Escape") setDrawer(false);
      // Whale (and some other browsers) go back a page on Backspace outside a text field, which leaves ReFind
      // for the browser's start page. The map's own Backspace runs first and has already called preventDefault.
      const t = e.target as HTMLElement;
      if (e.key === "Backspace" && !e.defaultPrevented && !t.closest?.("input,textarea,select,[contenteditable]:not([contenteditable=false])")) e.preventDefault();
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [toggleSide]);

  const shown = (items || []).filter(i => (!kind || i.kind === kind) && (!sourceFilter || i.where.type === sourceFilter) && (!tagFilter || i.tags.some(t => t.name === tagFilter)));
  const evidenceOf = useMemo(() => new Map(asked?.evidence.map((e) => [e.item.id, e]) ?? []), [asked]);
  const tells = useMemo(() => distinguish(items ?? []), [items]);
  /** A word-search result, opened where it matched. */
  const resultRow = (it: Item) => {
    const e = evidenceOf.get(it.id);
    const page = e?.page ?? it.passage?.page ?? null;
    const line = e?.line ?? null;
    return <ResultRow key={it.id} item={it} n={e?.n} page={page} line={line} quote={e?.quote} tell={tells.get(it.id)} onOpen={() => openItem(it.id, { hint: { page, line } })} />;
  };
  const pickPlace = (p: Place) => openItem(p.itemId, { place: p });
  const [theme, setTheme] = useState<ThemePref>(readTheme);
  const [section, setSection] = useState<"files" | "library">("files");
  const [mapPanel, setMapPanel] = useState(false);
  // below 1440px a docked original leaves the memo too narrow (399px at 1280): the side panel steps aside until a dock button asks for it
  const roomy = useMedia("(min-width: 1440px)");
  const crowded = dockOriginal && !roomy;
  useEffect(() => { setMapPanel(false); }, [view, crowded]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const pickTheme = (next: ThemePref) => { applyTheme(next); setTheme(next); };
  const allNotes = () => {
    closeDetail();
    setNoteSearch(false);
    setNoteId(null);
    setView("notes");
    setDrawer(false);
  };
  const navigate = (next: View) => {
    pendingCitation.current?.abort();
    closeDetail();
    setNoteSearch(false);
    setView(next);
    setDrawer(false);
  };
  const openHome = () => {
    setQ("");
    setInput("");
    setKind(null);
    navigate("home");
  };
  // Resource tabs keep the original viewing context and their groups across visits.
  const [tabs, setTabs] = useState<DeskTab[]>(() => saved?.tabs ?? []);
  const [tabGroups, setTabGroups] = useState(() => readTabGroups(saved?.groups));
  useEffect(() => {
    // Sessions written before the tab row was displayed used "메모" for every note.
    if (!saved?.tabs.some((t) => t.note && !t.source && t.label === viewNames.notes)) return;
    const controller = new AbortController();
    void notesApi.list("", {limit:200,signal:controller.signal}).then(({notes}) => {
      if (controller.signal.aborted) return;
      const labels = new Map(notes.map((n) => [n.id, n.title.trim() || n.snippet?.text || "제목 없는 메모"]));
      setTabs((old) => old.map((t) => {
        const title = t.note && !t.source && t.label === viewNames.notes ? labels.get(t.note) : undefined;
        return title && title !== t.label ? {...t,label:title} : t;
      }));
    }).catch(() => {});
    return () => controller.abort();
  }, [saved]);
  const [sourceNames, setSourceNames] = useState<Record<string,{title:string;kind:Kind}>>({});
  const identify = useCallback((id:string,title:string,kind:Kind) => {
    setSourceNames(prev => prev[id]?.title === title && prev[id]?.kind === kind ? prev : {...prev,[id]:{title,kind}});
  },[]);
  const memoKey = resourceTabKey(view === "notes" ? noteId : null, null);
  const tabKey = resourceTabKey(view === "notes" ? noteId : null, open,activeInstance);
  const label = open ? sourceNames[open]?.title || items?.find(i=>i.id===open)?.title || "원문" : viewNames.notes;
  const snapshot = {view,day,mode,globalResults,deskReference,place,mapFocus,loc,q,kind,open,noteId,hint,notice,noteSearch,sourceOnly,sourceFilter,tagFilter,lead};
  const historyByTab = useRef(new Map<string, typeof snapshot>((saved?.snaps ?? []) as [string, typeof snapshot][]));
  // saved right away when the set of tabs changes, a moment later for what a tab shows, and when the page goes away
  const saveTabs = useRef(() => {});
  const restoringNamed = useRef(false);
  const scrollByTab = useRef<Record<string,number>>((restoredLayout??saved?.layout)?.scroll??{});
  const makeWorkspace = ():WorkspaceState => ({
    version:1, tabs, groups:tabGroups.filter(g=>tabs.some(t=>t.group===g.id)),
    activeHash:"#"+hashFor({...snapshot,note:noteId,focus:mapFocus,instance:activeInstance}),
    snaps:tabs.map(t=>[t.key,historyByTab.current.get(t.key)]).filter(([,value])=>value),
    panelWidth,sourceWidth,sideRail:rail,notePanel,noteTab,sourceOnly,scroll:{...scrollByTab.current},
    mapLayout:sessionStorage.getItem("refind-map-view")?.slice(0,80_000),
  });
  const resumeWorkspace = async (workspace:WorkspaceState) => {
    const dirty = syncs.all().filter(s=>s.dirty);
    await Promise.all(dirty.map(s=>s.flush()));
    const desk=deskDraft();
    const textDraft=tabs.some(tab=>tab.source&&localStorage.getItem("refind-text-draft:"+tab.source));
    if ((dirty.some(s=>s.dirty)||textDraft||desk.title.trim()||desk.body.trim()) &&
      !confirm("저장되지 않은 글이 있어요. 이 브라우저에 초안을 보관한 채 작업을 열까요?")) return;
    localStorage.setItem("refind-tabs",JSON.stringify(workspace));
    localStorage.setItem("refind-panel-width",String(workspace.panelWidth));
    localStorage.setItem("refind-source-width",String(workspace.sourceWidth));
    localStorage.setItem("refind-side",workspace.sideRail?"rail":"open");
    if (workspace.mapLayout) sessionStorage.setItem("refind-map-view",workspace.mapLayout);
    else sessionStorage.removeItem("refind-map-view");
    sessionStorage.setItem("refind-restore-layout",JSON.stringify(workspace));
    restoringNamed.current=true;
    history.replaceState(null,"",location.pathname+location.search+workspace.activeHash);
    location.reload();
  };
  useEffect(()=>{
    if(!tabKey)return;
    const key=tabKey;
    const nodes = ["main [data-scroll]", "[data-workflow-source-scroll]"];
    let tries = 0;
    const restore = setInterval(()=>{
      nodes.forEach((selector,index)=>{
        const el = document.querySelector<HTMLElement>(selector);
        const top = scrollByTab.current[key+":"+index];
        if(el&&top)el.scrollTop=top;
      });
      if(++tries>=4)clearInterval(restore);
    },60);
    const track = (event:Event) => {
      if (!(event.target instanceof HTMLElement))return;
      const index=nodes.findIndex(selector=>event.target instanceof HTMLElement&&event.target.matches(selector));
      if(index>=0)scrollByTab.current[key+":"+index]=event.target.scrollTop;
    };
    addEventListener("scroll",track,true);
    return ()=>{clearInterval(restore);removeEventListener("scroll",track,true)};
  },[tabKey]);
  saveTabs.current = () => {
    if (!restoringNamed.current) try { localStorage.setItem("refind-tabs",JSON.stringify(makeWorkspace())); }
    catch (e) { console.warn("tabs not saved", e); }
  };
  useLayoutEffect(() => {
    const history = historyByTab.current;
    if (tabKey) history.set(tabKey, snapshot);
    // A saved deep link or a quote from the desk can open an original and a memo together.
    if (open && memoKey && !history.has(memoKey)) {
      history.set(memoKey, {...snapshot, open:null, place:null, hint:null, notice:null, sourceOnly:false, lead:null});
    }
  });
  useLayoutEffect(() => saveTabs.current(), [tabs, tabGroups, tabKey]);
  useEffect(() => { const t = setTimeout(() => saveTabs.current(), 300); return () => clearTimeout(t); });
  useEffect(() => { const bye = () => saveTabs.current(); addEventListener("pagehide", bye); return () => removeEventListener("pagehide", bye); }, []);
  useLayoutEffect(() => {
    if (!tabKey) return;
    const row: DeskTab = {key:tabKey,view,note:noteId,source:open,label,kind:open ? sourceNames[open]?.kind : undefined,instance:activeInstance??undefined};
    setTabs((prev) => {
      const withMemo: DeskTab[] = open && memoKey && !prev.some((t) => t.key === memoKey)
        ? [...prev, {key:memoKey,view:"notes",note:noteId,source:null,label:viewNames.notes}]
        : prev;
      const old = withMemo.find((t) => t.key === tabKey);
      if (!old) {
        // a one-click open replaces the current preview tab in place (VS Code); a new memo or a pinned open adds a tab
        const fresh = { ...row, preview: !pinNextTab.current };
        pinNextTab.current = false;
        const at = withMemo.findIndex((t) => t.preview && t.key !== memoKey);
        if (at < 0 || !fresh.preview) return [...withMemo, fresh];
        const next = [...withMemo];
        historyByTab.current.delete(next[at].key);
        next[at] = { ...fresh, group: next[at].group };
        return next;
      }
      const nextLabel = row.source && label !== "원문" ? label : old.label;
      const nextKind = row.kind ?? old.kind;
      if (old.label === nextLabel && old.kind === nextKind && old.note === noteId && old.view === view) return withMemo;
      return withMemo.map((t) => t.key === tabKey ? {...row,label:nextLabel,kind:nextKind,group:t.group} : t);
    });
  }, [tabKey,memoKey,label,view,noteId,open,sourceNames,activeInstance]);
  const showTab = (t:typeof snapshot, instance?:string) => {
    const base=resourceTabKey(t.view==="notes"?t.noteId:null,t.open);
    setTabCopy(instance?{base,token:instance}:null);
    pendingCitation.current?.abort();setSearching(false);setDrawer(false);setView(views.includes(t.view) ? t.view : "all");setDay(t.day);setMode(t.mode);setGlobalResults(!!t.globalResults);setDeskReference(!!t.deskReference);
    setPlace(t.place);setMapFocus(t.mapFocus);setLoc(t.loc);setQ(t.q);setInput(t.q);setKind(t.kind);setOpen(t.open);
    setNoteId(t.noteId);setHint(t.hint);setNotice(t.notice);setNoteSearch(t.noteSearch);setSourceOnly(t.sourceOnly);setLead(t.lead);
    setSourceFilter(t.sourceFilter);setTagFilter(t.tagFilter);
  };
  const selectTab = (key:string) => {
    const t=historyByTab.current.get(key);
    if(t&&key!==tabKey)showTab(t,tabs.find(tab=>tab.key===key)?.instance);
  };
  const duplicateTab = (key:string) => {
    const source=tabs.find(tab=>tab.key===key);
    const original=historyByTab.current.get(key);
    if (!source||!original)return;
    const instance=Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>b.toString(16).padStart(2,"0")).join("");
    const copy=resourceTabKey(source.note,source.source,instance)!;
    historyByTab.current.set(copy,original);
    setTabs(old=>{
      const at=old.findIndex(tab=>tab.key===key);
      return [...old.slice(0,at+1),{...source,key:copy,instance},...old.slice(at+1)];
    });
    showTab(original,instance);
  };
  const attachTab=(key:string)=>{
    const target=historyByTab.current.get(key);
    if(!target?.open||key===tabKey)return;
    if(open)setLead({id:open,query:hint?.query??hl,place,hint,tab:tabKey??undefined});
    openItem(target.open,{place:target.place,hint:target.hint});
    const instance=tabs.find(item=>item.key===key)?.instance;
    setTabCopy(instance?{base:"source:"+target.open,token:instance}:null);
  };
  const pinNextTab = useRef(false);
  const pinTab = useCallback((key:string) => setTabs((old) => old.some((t) => t.key === key && t.preview) ? old.map((t) => t.key === key ? {...t, preview:false} : t) : old), []);
  const closeTab=(key:string)=>{
    const index=tabs.findIndex(t=>t.key===key);
    const remaining=tabs.filter(t=>t.key!==key);
    if(key===tabKey){
      const group = tabs[index]?.group;
      const neighbor = group ? remaining.filter((t) => t.group === group && historyByTab.current.has(t.key)) : [];
      const next = neighbor.findLast((t) => tabs.indexOf(t) < index) ?? neighbor[0] ?? remaining[Math.max(0,index-1)];
      if(next)selectTab(next.key);
      else if(open)closeDetail();
      else allNotes();
    }
    historyByTab.current.delete(key);
    setTabs(remaining);
  };
  const noteRef=useRef(noteId);noteRef.current=noteId;
  const viewRef=useRef(view);viewRef.current=view;
  // a deleted note takes its tab with it
  useEffect(()=>{
    const gone=(e:Event)=>{const id=(e as CustomEvent<string>).detail;
      // deleted from the side list while it was the open memo: show the memo list instead of an empty editor
      if(noteRef.current===id&&viewRef.current==="notes")setNoteId(null);
      setTabs(old=>old.filter(t=>{const keep=!(t.view==="notes"&&t.note===id&&!t.source);if(!keep)historyByTab.current.delete(t.key);return keep;}));};
    addEventListener("refind:note-deleted",gone);
    return()=>removeEventListener("refind:note-deleted",gone);
  },[]);
  const rememberLabel = useCallback((key: string, title: string) => {
    setTabs((old) => old.map((t) => t.key === key && t.label !== title ? {...t,label:title} : t));
  }, []);
  const reorder = (from: string, to: string) => setTabs((old) => moveWorkspaceTab(old, from, to));
  const groupTab = (key: string, id?: string) => setTabs((old) => old.map((t) => t.key === key ? {...t, group:id} : t));
  const createGroup = (key: string, name: string, color: TabGroup["color"]) => {
    const id = globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
    setTabGroups((old) => [...old, {id,name,color,collapsed:false}]);
    groupTab(key,id);
  };
  const editGroup = (id: string, changes: Partial<Omit<TabGroup,"id">>) =>
    setTabGroups((old) => old.map((g) => g.id === id ? {...g,...changes} : g));
  const removeGroup = (id: string) => {
    setTabs((old) => old.map((t) => t.group === id ? {...t,group:undefined} : t));
    setTabGroups((old) => old.filter((g) => g.id !== id));
  };
  const dockButton=(name:string,Icon:typeof Search,action:()=>void,active=false)=><button type="button" title={name} aria-label={name} aria-pressed={active} onClick={action}><Icon size={21} strokeWidth={1.65}/></button>;
  const filters=<div className="desk-filters"><select aria-label="자료 출처" value={sourceFilter} onChange={e=>setSourceFilter(e.target.value)}>
    <option value="">모든 출처</option><option value="stored">저장한 자료</option><option value="web">웹</option><option value="nas">NAS</option>
    </select><select aria-label="자료 태그" value={tagFilter} onChange={e=>setTagFilter(e.target.value)}><option value="">모든 태그</option>
    {[...new Set([...(items||[]).flatMap(i=>i.tags.map(t=>t.name)),...(tagFilter?[tagFilter]:[])])].sort().map(t=><option key={t}>{t}</option>)}</select></div>;
  const panelOpen=(drawer||!rail)&&(!crowded||mapPanel||drawer);
  const phone=!useMedia("(min-width: 768px)");
  const sideShown=drawer||(!phone&&!rail&&(!crowded||mapPanel));
  const showRight=view==="notes"&&!!noteId&&wideEditor&&!lead&&!showNoteSearch&&(notePanel||(!!open&&!restoring));
  const showPanel=(next:"files"|"library")=>{
    if(innerWidth<768){setSection(next);setDrawer(d=>!(d&&section===next));return;}
    if(panelOpen&&section===next){if(crowded)setMapPanel(false);else toggleSide();return;}
    setSection(next);
    if(rail)toggleSide();
    if(crowded)setMapPanel(true);
  };
  const openPaletteItem = (item: Item, match: OpenHint) => {
    const fromHome = view === "home";
    const draft = fromHome && item.kind !== "text" ? deskDraft() : null;
    setSearching(false);
    openItem(item.id, { hint: match, fromPalette: fromHome ? input.trim() : null,
      besideDesk: !!(draft && (draft.title || draft.body.trim())) });
  };
  // a tab (often one restored from the last visit) whose item is gone: close it and land somewhere real
  const sourceGone=()=>{
    toast("열려던 자료가 지워졌거나 없어서 그 탭을 닫았어요.");
    const others=tabs.filter(t=>t.key!==tabKey);
    if(tabKey&&tabs.some(t=>t.key===tabKey))closeTab(tabKey);else closeDetail();
    if(!others.length)openHome();
  };
  const showLibrary=(f:{kind?:Kind|null;source?:string;tag?:string})=>{
    setGlobalResults(false);setMode("word");setQ("");setInput("");setKind(f.kind??null);setSourceFilter(f.source??"");setTagFilter(f.tag??"");navigate("all");
  };
  // the same places as the sidebar, plus the two ways to add something; found in Ctrl K by any of their words
  const openWorkflowSource = async (ref:EvidenceRef,page?:number|null) => {
    closeWorkflow();
    if (ref.itemId.startsWith("note:")) {
      const id=ref.itemId.slice(5);
      try {
        const n=await notesApi.get(id);
        if(!n){toast("근거의 원본 메모를 찾지 못했어요.");return;}
        const checked=checkEvidence(n.body,n.revision,ref);
        if ("hit" in checked) showNoteLine(id,checked.hit.line);
        else toast("메모가 바뀌어 인용 위치를 확인하지 못했어요.");
        openNote(id);
      } catch {toast("근거의 원본 메모를 읽지 못했어요.");}
      return;
    }
    setNoteTab("source");
    if (!ref.quote) openItem(ref.itemId,{hint:{page:page??null,line:null}});
    else await openRef(ref,view==="notes"?"note":"link");
  };
  const mapWorkflowSource = (id:string) => {
    closeWorkflow();setMapFocus(id);navigate("map");
  };
  const paletteCommands: { label: string; words: string[]; Icon: typeof Home; run: () => void }[] = [
    { label: "새 메모", words: ["새 메모", "메모 만들기", "new note"], Icon: NotebookPen, run: () => void newNote() },
    { label: "자료 넣기", words: ["자료 넣기", "업로드", "파일 넣기", "링크 저장", "add"], Icon: Plus, run: () => setAdding(true) },
    { label: "작업 세션", words: ["작업 세션","현재 작업 저장","작업 복원","workspace"], Icon: History, run: () => setWorkflowDialog("sessions") },
    { label: "근거 보드", words: ["근거 보드","발췌","evidence"], Icon: Inbox, run: () => openBoard() },
    ...(view==="notes"&&noteId?[{label:"관련 자료",words:["관련 자료","추천","재발견"],Icon:Search,run:()=>{
      if(wideEditor){setNotePanel(true);setNoteTab("context")}else setWorkflowDialog("context");
    }}]:[]),
    { label: "홈", words: ["홈", "home", "처음"], Icon: Home, run: openHome },
    { label: "자료함", words: ["자료함", "라이브러리", "library"], Icon: Inbox, run: () => showLibrary({}) },
    { label: "NAS", words: ["nas", "나스", "폴더", "파일"], Icon: HardDrive, run: () => navigate("folders") },
    { label: "일정", words: ["일정", "캘린더", "달력", "calendar", "할 일"], Icon: CalendarDays, run: () => navigate("calendar") },
    { label: "3D 지도", words: ["기억 탐색", "자료 지도", "지도", "map", "3d"], Icon: Orbit, run: () => { setMapFocus(null); navigate("map"); } },
  ];
  return (
    <div className="desk-shell rf-shell flex h-full">
      {drawer && <button className="desk-scrim" aria-label="사이드바 닫기" onClick={()=>setDrawer(false)}/>}
      {sideShown && <Sidebar drawer={drawer} current={view === "notes" ? null : view} noteId={view==="notes"?noteId:null}
        onHome={openHome} onLibrary={()=>showLibrary({})} onCalendar={()=>navigate("calendar")} onMap={()=>{setMapFocus(null);navigate("map");}} onSearch={()=>{setDrawer(false);setSearching(true);}}
        onNew={()=>{setDrawer(false);void newNote();}} onNewInFolder={(id)=>void newNote("","",id)} creating={creating} onPick={(id)=>openNote(id)}
        onCollapse={()=>{if(drawer)setDrawer(false);else if(crowded)setMapPanel(false);else toggleSide();}} health={health} nas={nas} onNas={()=>navigate("folders")} theme={theme} pickTheme={pickTheme}/>}
      <div className="rf-stage flex min-w-0 flex-1 flex-col" data-open-original={open ? "" : undefined}>
        {!sideShown && !phone && <button type="button" className="rf-side-open" aria-label="사이드바 열기" title="사이드바 열기 (Ctrl B)" onClick={()=>{if(innerWidth<768)setDrawer(true);else if(crowded)setMapPanel(true);else toggleSide();}}><PanelLeftOpen size={17}/></button>}
        {health && !health.karakeep && <p role="status" className="desk-offline">자료 수집함(Karakeep)에 연결할 수 없어요. 메모와 NAS 파일은 그대로 찾고 열 수 있고, 웹·업로드 자료는 연결되면 다시 보여요.</p>}
        {tabKey && <TabStrip tabs={tabs} active={tabKey} memo={noteId} groups={tabGroups}
          select={selectTab} close={closeTab} pin={pinTab} reorder={reorder} attach={attachTab} duplicate={duplicateTab} rememberLabel={rememberLabel}
          groupTab={groupTab} createGroup={createGroup} editGroup={editGroup} removeGroup={removeGroup}
          create={() => void newNote()} search={() => setSearching(true)} sessions={()=>setWorkflowDialog("sessions")} compactLeft={!sideShown} />}
        <div className="desk-panes flex min-h-0 flex-1">
        <main hidden={fullOriginal || (!!open && wideEditor && sourceOnly)} className={`scroll-thin min-h-0 min-w-0 flex-1 bg-background ${view === "folders" || view === "notes" || view === "map" ? "overflow-hidden" : "overflow-auto"}`}>
          {lead && open && (lead.id!==open||lead.tab!==tabKey) && wideEditor ? (
            <div className="flex h-full flex-col"><Detail id={lead.id} key={lead.id} q={lead.query} place={lead.place} hint={lead.hint}
              docked passive onClose={()=>setLead(null)} onGone={()=>setLead(null)} onOpenNote={openNote} onCompare={(a,b)=>setCompare({a,b})}/></div>
          ) : view === "folders" ? (
            <Folders status={nas} statusError={nasError} refreshStatus={() => setNasRefresh((n) => n + 1)} loc={loc} setLoc={setLoc}
              onOpen={(id, match) => openItem(id, { hint: match ? { ...match, line: null } : null })} />
          ) : view === "notes" ? (
            <Notes panel={showRight} onPanel={wideEditor ? () => (showRight ? closeNotePanel() : openNotePanel()) : undefined} onSearch={() => setSearching(true)} onMap={(id) => { closeDetail(); setMapFocus("note:" + id); navigate("map"); }} onFindSentence={(text) => { setMode("sentence"); setInput(text); setQ(text); setNoteSearch(true); }} noteId={noteId} setNoteId={(id) => { closeDetail(); setNoteSearch(false); setNoteId(id); }} onNew={() => void newNote()} creating={creating} onOpenEvidence={(r) => void openRef(r, "note")} />
          ) : view === "all" && q && mode === "sentence" ? (
            <Sentence q={q} onPick={pickPlace} />
          ) : view === "calendar" ? (
            <Calendar day={day} setDay={setDay} onOpen={openItem} onOpenNote={openNote} selected={open} />
          ) : view === "map" ? (
            <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">3D 지도를 여는 중…</p>}>
              <FloatingMap focus={mapFocus} onSelect={setMapFocus} onOpenItem={(id, hint) => openItem(id, { hint })} onOpenNote={(id, line) => { if (line) showNoteLine(id, line); openNote(id); }} />
            </Suspense>
          ) : view === "home" ? (
            <HomeHub onNew={newNote} creating={creating} onSearch={()=>setSearching(true)} onOpenNote={openNote} onOpenItem={(id)=>openItem(id)} onCalendar={()=>navigate("calendar")} onNotes={allNotes} onLibrary={()=>showLibrary({})}/>
          ) : (
            <Library query={q} global={globalResults} onScope={setGlobalResults} kind={kind} tag={tagFilter} onKind={setKind} onTag={setTagFilter}
              onQuery={(query) => { setMode("word"); setQ(query); setInput(query); }}
              onAdd={() => setAdding(true)}
              onOpen={(it) => openItem(it.id, { hint: { query: q, page: it.passage?.page ?? null, line: null } })}>
              {globalResults && q && <>
                {err && <LoadFailed what="통합 검색 결과를" err={err} onRetry={load}/>}
                {asked && <AskHeader key={q} r={asked} question={q} onOpen={(e) => openItem(e.item.id, { hint: { page: e.page, line: e.line } })} />}
                <NoteHits q={q} onOpen={openNote} />
                {shown.some((it) => it.where.type === "nas") && <section className="mb-4" aria-label="NAS 검색 결과">
                  <h2 className="px-2 text-sm font-semibold">NAS 검색 결과</h2>
                  {shown.filter((it) => it.where.type === "nas").map(resultRow)}
                </section>}
              </>}
            </Library>
          )}
        </main>
        {noteSearchOpen && (
          <section data-note-search role={wideEditor ? "complementary" : "dialog"} aria-modal={wideEditor ? undefined : true} aria-label="자료 검색 결과" className={`${wideEditor ? "w-[min(42vw,600px)] shrink-0 border-l border-border" : "fixed inset-0 z-40"} ${showNoteSearch ? "flex" : "hidden"} min-h-0 flex-col bg-background`}>
            <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 sm:px-4">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold">자료 검색 <span className="font-normal text-muted-foreground">· 쓰던 메모 옆에서</span></h2>
                {q && <p className="truncate text-xs text-muted-foreground" title={q}>“{q}”{mode === "word" && items ? ` · ${items.length}개` : ""}</p>}
              </div>
              <select aria-label="검색 방식" value={mode} onChange={(e) => setMode(e.target.value === "sentence" ? "sentence" : "word")} className="h-9 rounded-lg border border-border bg-background px-2 text-sm">
                <option value="word">단어</option><option value="sentence">정확한 문장</option>
              </select>
              <button ref={closeSearchRef} onClick={closeNoteSearch} aria-label="검색 결과 닫기" title="검색 결과 닫기 (Esc)" className="grid h-9 w-9 place-items-center rounded-lg hover:bg-accent"><X className="h-4 w-4" /></button>
            </div>
            <div ref={searchScroll} onScroll={(e) => (searchTop.current = e.currentTarget.scrollTop)} className="scroll-thin min-h-0 flex-1 overflow-auto">
              {mode === "sentence" ? (
                <Sentence q={q} onPick={pickPlace} />
              ) : (
                <div className="space-y-2.5 p-3 sm:p-4" aria-label="검색 결과">
                  {err && <p role="alert" className="text-sm text-bad">{err}</p>}
                  {!items && <p role="status" className="text-sm text-muted-foreground">검색 중…</p>}
                  {items?.length === 0 && !err && <p className="text-sm text-muted-foreground">일치하는 자료가 없어요.</p>}
                  {filters}<select aria-label="검색 결과 종류" value={kind || ""} onChange={e=>setKind(e.target.value as Kind || null)}><option value="">모든 종류</option>{Object.entries(KIND).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}</select>
                  {shown.map(resultRow)}
                  {asked?.more && <p role="note" data-more className="px-2 py-3 text-sm text-muted-foreground sm:px-3">관련도 높은 {asked.items.length}개까지만 보여요. 더 찾으려면 검색어를 구체적으로 쓰거나 종류·출처·태그로 좁혀 보세요.</p>}
                </div>
              )}
            </div>
          </section>
        )}
      {(showRight || (open && !restoring)) && (
        // one slot for the original whether it sits beside a memo (with tabs) or on its own: moving between the
        // two keeps the same viewer, so a quote made from the desk does not lose the memo's caret to a fresh one
        <div className={fullOriginal ? "rf-library-reader" : showRight ? "desk-source rf-right" : dockOriginal ? "desk-source" : "contents"}
          style={showRight ? { width: sourceOnly && open ? "100%" : `min(${sourceWidth}px, 58%)` } : dockOriginal ? { width: sourceOnly ? "100%" : `min(${sourceWidth}px, 58%)` } : undefined}>
          {(showRight || dockOriginal) && !sourceOnly && <div className="desk-source-handle"><Resizer label="원문 너비" min={300} max={1000} value={sourceWidth} change={setSourceWidth} reverse/></div>}
          {showRight ? <div className="rf-rtabs" role="tablist" aria-label="옆 패널">
            {([["source","원문"],["links","연결"],["context","관련 자료"],["evidence","근거 보드"],["reads","AI 기록"]] as const).map(([k,l])=>
              <button key={k} role="tab" aria-selected={noteTab===k} onClick={()=>setNoteTab(k)}>{l}</button>)}
            <span className="flex-1"/>
            {noteTab==="source"&&open&&<button className="rf-icon" onClick={()=>setSourceOnly(!sourceOnly)} title={sourceOnly?"분할 보기":"원문만 크게 보기"} aria-label={sourceOnly?"분할 보기":"탭 전체로 보기"}>{sourceOnly?<Columns2 size={15}/>:<Maximize2 size={15}/>}</button>}
            <button className="rf-icon" aria-label="옆 패널 닫기" title="옆 패널 닫기" onClick={closeNotePanel}><X size={16}/></button>
          </div> : dockOriginal ? <div className="desk-source-head"><span>참고 원문</span><button onClick={()=>setSourceOnly(!sourceOnly)}>{sourceOnly?<Columns2 size={14}/>:<Maximize2 size={14}/>} {sourceOnly?"분할 보기":"탭 전체로 보기"}</button></div> : null}
          {showRight && noteTab==="links" ? <div className="min-h-0 flex-1 overflow-auto scroll-thin"><NoteLinks id={noteId!} onOpenItem={(id)=>openItem(id)} onOpenNote={openNote} onOpenEvidence={(r)=>void openRef(r,"note")} onFindSentence={(text)=>{setMode("sentence");setInput(text);setQ(text);setNoteSearch(true);}} onMap={(id)=>{closeDetail();setMapFocus("note:"+id);navigate("map");}}/></div> : null}
          {showRight && noteTab==="context" && <div className="min-h-0 flex-1 overflow-auto"><WorkContext key={noteId} noteId={noteId!} exclude={open} onOpen={(ref,page)=>void openWorkflowSource(ref,page)} onMap={mapWorkflowSource}/></div>}
          {showRight && noteTab==="evidence" && <div className="rf-workflow-body min-h-0 flex-1 overflow-auto"><EvidenceBoards onOpen={(ref,page)=>void openWorkflowSource(ref,page)}/></div>}
          {showRight && noteTab==="reads" ? <div className="min-h-0 flex-1 overflow-auto scroll-thin"><NoteReads id={noteId!}/></div> : null}
          {showRight && noteTab==="source" && !(open && !restoring) ? <div className="rf-right-empty"><p><b>원문이 여기 열려요</b>본문의 인용을 누르거나, <kbd>/</kbd> 의 "자료 인용"이나 <kbd>Ctrl K</kbd> 로 자료를 찾아 열어 보세요.</p>
              <button className="rf-chip-btn" onClick={()=>setSearching(true)}>자료 찾기</button></div> : null}
          <div className={showRight && noteTab!=="source" ? "hidden" : "contents"}>
          {open && !restoring ? <Detail onIdentify={identify} onGone={sourceGone}
          key={tabKey??open}
          id={open}
          docked={fullOriginal || showRight || dockOriginal}
          onCopyToNote={(text, title) => newNote(text, title)}
          onOpenEvidence={(ref) => void openRef(ref, view === "notes" ? "note" : "link")}
          onEvidenceBoard={openBoard} onOpenRelated={id=>openItem(id)}
          onPage={page=>{setPlace(null);setNotice(null);setHint({page,line:null});}}
          activeNoteId={view === "notes" ? noteId : null}
          deskCite={view === "home" ? citeFromDesk : undefined}
          onOpenNoteAt={(id, line) => { showNoteLine(id, line); setNoteSearch(false); setNoteId(id); setView("notes"); }}
          // a citation whose place could not be confirmed paints nothing (not the last search's words either):
          // the notice says so, and what it says must be what the page shows
          q={notice && notice.itemId === open && notice.tone === "warn" && !notice.place ? "" : hint?.query ?? (view === "folders" ? "" : hl)}
          place={place}
          hint={hint}
          notice={notice && notice.itemId === open && notice.place === place ? notice : null}
          onOpenNote={openNote}
          onClose={back}
          onMap={view === "all" || view === "folders" ? undefined : (id) => {
            closeDetail();
            setView("map");
            setMapFocus(id);
          }}
          onCompare={(a, b) => setCompare({ a, b })}
        /> : null}
          </div>
        </div>
      )}
        </div>
      </div>
      {phone && <BottomBar current={searching?null:view==="home"?"home":view==="notes"?"notes":view==="folders"?"folders":view==="all"?"all":null} creating={creating}
        onHome={openHome} onNotes={allNotes} onNew={()=>void newNote()} onMenu={()=>setDrawer((value)=>!value)} menuOpen={drawer} onNas={()=>navigate("folders")} onLibrary={()=>showLibrary({})} onSearch={()=>setSearching(true)}/>}
      <Toaster/>
      {workflowDialog==="sessions"&&<WorkflowDialog label="작업 세션" onClose={closeWorkflow}><WorkspaceSessions snapshot={makeWorkspace} restore={resumeWorkspace}/></WorkflowDialog>}
      {workflowDialog==="board"&&<WorkflowDialog label={boardDraft?"근거에 추가":"근거 보드"} onClose={closeWorkflow}>
        <EvidenceBoards draft={boardDraft} onOpen={(ref,page)=>void openWorkflowSource(ref,page)} onSaved={()=>{closeWorkflow();toast("근거 보드에 저장했어요.")}}/>
      </WorkflowDialog>}
      {workflowDialog==="context"&&noteId&&<WorkflowDialog label="관련 자료" onClose={closeWorkflow}><WorkContext noteId={noteId} onOpen={(ref,page)=>void openWorkflowSource(ref,page)} onMap={mapWorkflowSource}/></WorkflowDialog>}
      {compare && (
        <Compare
          a={compare.a}
          b={compare.b}
          onClose={() => setCompare(null)}
          onPlace={(p) => {
            if (compareEntry.current) {
              compareEntry.current = false;
              if (viewerEntry.current) {
                // an original is already open under it and has its own entry: drop the comparison's
                ownBack.current = true;
                history.back();
              } else viewerEntry.current = true; // reuse the comparison's entry for the original about to open
            }
            setCompare(null);
            setPlace(p);
            pendingCitation.current?.abort();
            setOpen(p.itemId);
          }}
        />
      )}
      {searching && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="검색"
          className="fixed inset-0 z-50 bg-black/30"
          onMouseDown={(e) => e.target === e.currentTarget && setSearching(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation(); // only the search window closes, not an original open under it
              setSearching(false);
            } else if (e.key === "Tab") trapTab(e);
          }}
        >
          <form
            role="search"
            aria-label="메모와 자료 검색"
            className="mx-auto mt-[12vh] w-[calc(100%-32px)] max-w-[640px] overflow-hidden rounded-lg border border-border bg-background shadow-2xl"
            onSubmit={(e) => {
              e.preventDefault();
              const query = input.trim();
              setSearching(false);
              closeDetail();
              setQ(query);
              setSourceFilter("");setTagFilter("");setKind(null);
              if (view === "notes" && noteId) setNoteSearch(!!query);
              else { setGlobalResults(true); setView("all"); }
            }}
          >
            <div className="relative border-b border-border">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={qRef}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                value={input}
                data-mode={mode}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.nativeEvent.isComposing) e.preventDefault();
                  if (e.key === "ArrowDown") {
                    const first = e.currentTarget.form?.querySelector<HTMLButtonElement>("[data-recent]");
                    if (first) { e.preventDefault(); first.focus(); }
                  }
                  if (e.key === "Escape") {
                    e.stopPropagation(); // only the search window closes, not an original open under it
                    setSearching(false);
                  }
                }}
                placeholder={mode === "sentence" ? "찾을 문장을 그대로 적으세요" : "메모와 자료에서 찾기"}
                aria-label="검색"
                className="h-12 w-full bg-transparent pl-11 pr-11 text-base outline-none placeholder:text-muted-foreground"
              />
              {input && (
                <button type="button" onClick={() => { setInput(""); qRef.current?.focus(); }} className="absolute right-3 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-accent" aria-label="검색어 지우기">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <div role="radiogroup" aria-label="찾는 방식" className="flex rounded bg-muted p-0.5">
                {(["word", "sentence"] as Mode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => {
                      setMode(m);
                      qRef.current?.focus();
                    }}
                    className={`h-7 rounded px-2.5 text-xs ${mode === m ? "bg-background font-medium text-foreground shadow-sm" : "hover:text-foreground"}`}
                  >
                    {m === "word" ? "단어로" : "문장 그대로"}
                  </button>
                ))}
              </div>
              <span className="flex-1" />
              <span className="hidden sm:inline">Enter 찾기 · Esc 닫기</span>
            </div>
            {input.trim() && (() => {
              // screens and actions are found by name too ("일정", "nas", "새 메모"), above the documents
              const words = input.trim().toLocaleLowerCase().split(/\s+/);
              const hits = paletteCommands.filter((c) => words.every((w) => c.words.some((k) => k.includes(w))));
              return hits.length > 0 && <div className="border-t border-border px-2 pt-2">
                <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">바로 가기</p>
                <ul>{hits.map(({ label, Icon: I, run }) => <li key={label}>
                  <button type="button" data-recent onClick={() => { setSearching(false); run(); }} className="flex w-full min-w-0 items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm hover:bg-accent focus:bg-accent focus:outline-none">
                    <I className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{label}</span>
                  </button></li>)}</ul>
              </div>;
            })()}
            {mode === "word" && input.trim() && <QuickResults besideNote={view === "notes" && !!noteId}
              query={input.trim()} openNote={(id) => { setSearching(false); openNote(id); }}
              openItem={(item) => openPaletteItem(item, { query: input.trim(), page: item.passage?.page ?? null, line: null })}
              ai={!!health?.ai} openEvidence={({ item, page, line }) => openPaletteItem(item, { page, line })}/>}
            {!input.trim() && (
              <div
                className="border-t border-border px-2 pb-2 pt-2"
                onKeyDown={(e) => {
                  if (e.key === "Escape") { e.stopPropagation(); setSearching(false); return; }
                  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                  e.preventDefault();
                  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-recent]")];
                  const i = all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
                  (i < 0 ? qRef.current : all[Math.min(i, all.length - 1)])?.focus();
                }}
              >
                <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">바로 하기</p>
                <ul>
                  {paletteCommands.map(({ label, Icon: I, run }) => (
                    <li key={label}>
                      <button type="button" data-recent onClick={() => { setSearching(false); run(); }} className="flex w-full min-w-0 items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm hover:bg-accent focus:bg-accent focus:outline-none">
                        <I className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {recentOpens.length > 0 && <>
                  <p className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground">최근에 연 자료</p>
                  <ul>
                    {recentOpens.map((o) => (
                      <li key={o.itemId}>
                        <button type="button" data-recent onClick={() => { setSearching(false); openItem(o.itemId); }} className="flex w-full min-w-0 items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm hover:bg-accent focus:bg-accent focus:outline-none">
                          <History className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="truncate">{o.itemTitle || "이름 없는 자료"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>}
              </div>
            )}
          </form>
        </div>
      )}
      {adding && (
        <AddDialog
          selectedText={selectedCapture}
          onClose={() => {setAdding(false);setSelectedCapture("");}}
          onAdded={(received) => {
            const duplicate = received.find(j=>j.duplicate);
            if (duplicate) toast(duplicate.duplicate==="url"?"같은 URL이 있어 기존 자료를 열 수 있어요.":"내용이 완전히 같은 파일이 있어 기존 자료를 열 수 있어요.");
            setJobsMode("open");
            pollJobs();
            dispatchEvent(new Event("refind:library-changed"));
          }}
        />
      )}
      <AiChat configured={!!health?.ai} onOpen={(e) => openItem(e.item.id, { hint: { page: e.page, line: e.line } })} />
      <JobsPopup jobs={jobs} nas={nas?.working || null} mode={jobsMode} setMode={setJobsMode} onOpen={id=>openItem(id)} />
    </div>
  );
}
