import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Columns2, BookOpen, CalendarDays, FileText, FolderTree, Layers, NotebookPen, Orbit, Plus, Search, X } from "lucide-react";
import { syncs } from "../notesClient";
import { KIND } from "./ui";
import type { Kind } from "../../shared/types";
import { findEvidence } from "../../shared/evidence";

/** long file names keep their start and their distinguishing end: "2026_서울시_청년…최종보고서_v3.pdf" */
export const middle = (s: string, n = 28) => (s.length <= n ? s : s.slice(0, Math.ceil(n * 0.55)) + "…" + s.slice(-Math.floor(n * 0.42)));

/** how many times the memo being written quotes this source (shown on the source's tab) */
function Cited({ note, source }: { note: string; source: string }) {
  const store = syncs.get(note);
  const body = useSyncExternalStore(f => store.subscribe(f), () => store.state.draft?.body ?? "");
  const n = findEvidence(body).filter(e => e.itemId === source).length;
  return n ? <b className="desk-cited" title={`지금 메모에서 ${n}번 인용`} aria-label={`인용 ${n}`}>{n}</b> : null;
}

export const viewNames = { activity: "최근 활동", home: "작성 데스크", notes: "메모", folders: "NAS 폴더", projects: "프로젝트 문서", calendar: "캘린더", map: "지식 맵", all: "자료함" };
export type WorkspaceView = keyof typeof viewNames;
const icons = { activity: CalendarDays, home: NotebookPen, notes: NotebookPen, folders: FolderTree, projects: BookOpen, calendar: CalendarDays, map: Orbit, all: Layers };
export type DeskTab = { key: string; view: WorkspaceView; note: string | null; source: string | null; label: string; kind?: Kind };

function NoteLabel({ id }: { id: string }) {
  const store = syncs.get(id);
  const state = useSyncExternalStore(f => store.subscribe(f), () => store.state);
  // a tab restored after a reload names a note that nothing has loaded yet
  useEffect(() => { if (store.state.status === "loading") void store.load().catch(() => {}); }, [store]);
  // a tab kept from before names a memo that is gone (deleted elsewhere): close it
  useEffect(() => { if (state.status === "missing") dispatchEvent(new CustomEvent("refind:note-deleted", { detail: id })); }, [state.status, id]);
  return <>{state.draft?.title.trim() || state.draft?.body.trim().split("\n")[0] || "제목 없는 메모"}{["pending","saving","error","conflict"].includes(state.status) && <span aria-label={state.status === "conflict" ? "저장 충돌" : "저장 대기"}> ●</span>}</>;
}

export function TabStrip({ tabs: given, active, memo, select, close, reorder, attach, create, search }: {
  tabs: DeskTab[]; active: string; memo: string | null; select: (key: string) => void; close: (key: string) => void;
  attach:(key:string)=>void; reorder: (from: string, to: string) => void; create: () => void; search: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  // my writing first, then the originals (each keeps its own order), with a divider between
  const tabs = [...given.filter(t => !t.source), ...given.filter(t => t.source)];
  const firstSource = tabs.findIndex(t => t.source);
  // after the tab row has the new tab in it, so a just-opened tab is never left off-screen
  useEffect(() => { strip.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active, tabs.length]);
  return <div className="desk-tabbar"><div ref={strip} role="tablist" aria-label="작업 탭" className="desk-tabs">
    {tabs.map((t,i) => {
      const Icon = t.source ? (t.kind ? KIND[t.kind].Icon : FileText) : icons[t.view];
      return <div key={t.key} className="desk-tab" data-active={active === t.key} data-source={t.source ? "" : undefined} data-first-source={i === firstSource && i > 0 ? "" : undefined} draggable
        onDragStart={e => e.dataTransfer.setData("text/refind-tab",t.key)} onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); reorder(e.dataTransfer.getData("text/refind-tab"),t.key); }}>
        <button role="tab" aria-selected={active === t.key} onClick={() => select(t.key)} onKeyDown={e => {
          if (e.key === "Delete") { e.preventDefault(); close(t.key); return; }
          if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
          e.preventDefault(); const index = (i + (e.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length;
          if (e.altKey) reorder(t.key,tabs[index].key);
          else { select(tabs[index].key); strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[index]?.focus(); }
        }} title={t.source ? t.label : undefined}><Icon size={15}/><span>{t.note && !t.source && t.view === "notes" ? <NoteLabel id={t.note}/> : t.source ? middle(t.label) : t.label}</span>{t.source && memo && <Cited note={memo} source={t.source}/>}</button>
        {t.source && active!==t.key && <button className="desk-close" title="현재 화면 옆에 열기" aria-label={t.label+" 옆에 열기"} onClick={()=>attach(t.key)}><Columns2 size={13}/></button>}
        <button aria-label={t.label+" 탭 닫기"} className="desk-close" onClick={() => close(t.key)}><X size={13}/></button>
      </div>;
    })}
  </div><button className="desk-action" title="새 메모" aria-label="새 메모 탭" onClick={create}><Plus size={17}/></button>
  <button className="desk-command" onClick={search} aria-label="검색과 명령 (Ctrl K)"><Search size={15}/><span>검색 · 명령</span><kbd>Ctrl K</kbd></button></div>;
}

export function Resizer({ label,value,min,max,change,reverse=false }: { label:string;value:number;min:number;max:number;change:(v:number)=>void;reverse?:boolean }) {
  const start = useRef({x:0,value});
  const [moving,setMoving] = useState(false);
  const clamp = (n:number) => Math.min(max,Math.max(min,n));
  return <div role="separator" aria-label={label} aria-orientation="vertical" tabIndex={0} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)}
    className="desk-resize" data-moving={moving} onPointerDown={e=>{start.current={x:e.clientX,value};e.currentTarget.setPointerCapture(e.pointerId);setMoving(true);}}
    onPointerMove={e=>{if(moving)change(clamp(start.current.value+(e.clientX-start.current.x)*(reverse?-1:1)));}}
    onLostPointerCapture={()=>setMoving(false)} onKeyDown={e=>{if(e.key!=="ArrowLeft"&&e.key!=="ArrowRight")return;e.preventDefault();change(clamp(value+(e.key==="ArrowRight"?16:-16)*(reverse?-1:1)));}}/>;
}
