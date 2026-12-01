import { createPortal } from "react-dom";
import { tabColors, tabLanes, type TabColor, type TabGroup } from "../../shared/tabGroups.ts";
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { Columns2, ChevronRight, Copy, FileText, MoreHorizontal, NotebookPen, Plus, Search, X } from "lucide-react";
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

export const viewNames = { activity: "최근 활동", home: "홈", notes: "메모", folders: "NAS", projects: "프로젝트 문서", calendar: "일정", map: "3D 지도", all: "자료함" };
export type WorkspaceView = keyof typeof viewNames;
export type DeskTab = { key: string; view: WorkspaceView; note: string | null; source: string | null; label: string; kind?: Kind; group?: string; instance?: string;
  /** opened with one click and not touched yet: the next one-click open takes its place (VS Code preview tab) */
  preview?: boolean };

function NoteLabel({ id, tabKey, label, remember, onEdit }: { id: string; tabKey:string; label: string; remember: (key: string, title: string) => void; onEdit?: () => void }) {
  const store = syncs.get(id);
  const state = useSyncExternalStore(f => store.subscribe(f), () => store.state);
  const title = state.draft ? state.draft.title.trim() || state.draft.body.trim().split("\n")[0] || "제목 없는 메모" : null;
  // The editor loads the body when chosen. A restored background tab only needs its saved label.
  useEffect(() => { if (title && title !== label) remember(tabKey, title); }, [tabKey,label,remember,title]);
  useEffect(() => { if (state.status === "missing") dispatchEvent(new CustomEvent("refind:note-deleted", { detail: id })); }, [state.status, id]);
  // writing in a memo keeps its tab (a preview tab becomes a fixed one)
  useEffect(() => { if (state.status === "pending" || state.status === "saving") onEdit?.(); }, [state.status, onEdit]);
  return <>{title || label}{["pending","saving","error","conflict"].includes(state.status) && <span aria-label={state.status === "conflict" ? "저장 충돌" : "저장 대기"}> ●</span>}</>;
}

type TabMenu = { kind:"tab" | "new" | "group"; id:string; x:number; y:number };

export function TabStrip({ tabs, active, memo, groups, select, close, reorder, attach, duplicate, rememberLabel, groupTab, createGroup, editGroup, removeGroup, create, search, sessions, compactLeft, pin }: {
  tabs:DeskTab[]; active:string; memo:string|null; groups:TabGroup[];
  select:(key:string)=>void; close:(key:string)=>void; pin:(key:string)=>void; attach:(key:string)=>void; reorder:(from:string,to:string)=>void;
  duplicate:(key:string)=>void;
  rememberLabel:(key:string,title:string)=>void; groupTab:(key:string,id?:string)=>void; createGroup:(key:string,name:string,color:TabColor)=>void;
  editGroup:(id:string,changes:Partial<Omit<TabGroup,"id">>)=>void; removeGroup:(id:string)=>void;
  create:()=>void; search:()=>void; sessions?:()=>void; compactLeft:boolean;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [menu,setMenu] = useState<TabMenu|null>(null);
  const [name,setName] = useState("");
  const [color,setColor] = useState<TabColor>("blue");
  const liveGroups = groups.filter((g) => tabs.some((t) => t.group === g.id));
  const lanes = tabLanes(tabs,liveGroups,active);
  const visible = lanes.flatMap((l) => l.visible);
  const currentGroup = menu?.kind === "group" ? liveGroups.find((g) => g.id === menu.id) : undefined;
  const currentTab = menu?.kind === "tab" ? tabs.find((t) => t.key === menu.id) : undefined;

  useEffect(() => { strip.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block:"nearest",inline:"nearest" }); }, [active,visible.length]);
  useEffect(() => {
    if (!menu) return;
    const box = menuRef.current;
    if (!box) return;
    const pad = 8;
    box.style.left = Math.max(pad,Math.min(menu.x,innerWidth-box.offsetWidth-pad)) + "px";
    box.style.top = Math.max(pad,Math.min(menu.y,innerHeight-box.offsetHeight-pad)) + "px";
    (box.querySelector("input") ?? box.querySelector("button"))?.focus();
  }, [menu]);

  const showMenu = (e:MouseEvent<HTMLElement>, kind:"tab"|"group", id:string) => {
    e.preventDefault(); e.stopPropagation();
    trigger.current = e.currentTarget;
    const group = liveGroups.find((g) => g.id === id);
    const anchor = e.currentTarget.getBoundingClientRect();
    setName(group?.name ?? "");
    setColor(group?.color ?? "blue");
    setMenu({kind,id,x:e.type==="contextmenu" ? e.clientX : anchor.left,y:e.type==="contextmenu" ? e.clientY : anchor.bottom});
  };
  const dismiss = () => {
    setMenu(null);
    const target = trigger.current;
    if (target?.isConnected) target.focus();
  };

  const renderTab = (t:DeskTab) => {
    const Icon = t.source ? (t.kind ? KIND[t.kind].Icon : FileText) : NotebookPen;
    return <div key={t.key} className="desk-tab" data-active={active === t.key} data-source={t.source ? "" : undefined} draggable data-tab-key={t.key}
      onContextMenu={(e) => showMenu(e,"tab",t.key)}
      onDragStart={(e) => { e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("text/refind-tab",t.key); }}
      onDragOver={(e) => { if(e.dataTransfer.types.includes("text/refind-tab")) e.preventDefault(); }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); reorder(e.dataTransfer.getData("text/refind-tab"),t.key); }}>
      <button role="tab" aria-selected={active === t.key} onClick={() => select(t.key)} onDoubleClick={() => pin(t.key)} data-preview={t.preview || undefined}
        onKeyDown={(e) => {
          if (e.key === "Delete") { e.preventDefault(); close(t.key); return; }
          if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
          e.preventDefault();
          const i = visible.findIndex((tab) => tab.key === t.key);
          const index = (i + (e.key === "ArrowLeft" ? -1 : 1) + visible.length) % visible.length;
          if (e.altKey) reorder(t.key,visible[index].key);
          else { select(visible[index].key); strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[index]?.focus(); }
        }}
        title={t.preview ? `${t.label} · 미리보기 탭 (다음에 여는 것이 이 자리를 써요. 두 번 누르면 고정)` : t.source ? t.label : undefined}>
        <Icon size={14} aria-hidden /><span>{t.note && !t.source && t.view === "notes" ? <NoteLabel id={t.note} tabKey={t.key} label={t.label} remember={rememberLabel} onEdit={t.preview ? () => pin(t.key) : undefined}/> : t.source ? middle(t.label) : t.label}</span>
        {t.source && memo && <Cited note={memo} source={t.source}/>}
      </button>
      <button type="button" aria-label={t.label+" 탭 닫기"} title="닫기 (우클릭: 나란히 열기·그룹)" className="desk-close desk-tab-x" onClick={() => close(t.key)}><X size={13}/></button>
    </div>;
  };
  return <div className="desk-tabbar" data-compact-left={compactLeft || undefined}>
    <div ref={strip} role="tablist" aria-label="작업 탭" className="desk-tabs"
      onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
      {lanes.map((lane) => lane.group ? (
        <div className="desk-tab-group" key={lane.group.id} data-color={lane.group.color}>
          <div className="desk-group-head" onContextMenu={(e) => showMenu(e,"group",lane.group!.id)}
            onDragOver={(e) => { if (e.dataTransfer.types.includes("text/refind-tab")) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault();const key=e.dataTransfer.getData("text/refind-tab");if(key)groupTab(key,lane.group!.id); }}>
            <button type="button" aria-label={lane.group.name+" 그룹"} aria-expanded={!lane.group.collapsed}
              onClick={() => editGroup(lane.group!.id,{collapsed:!lane.group!.collapsed})}>
              <ChevronRight size={12} aria-hidden /><span>{lane.group.name}</span><small>{lane.tabs.length}</small>
            </button>
            <button type="button" aria-label={lane.group.name+" 그룹 설정"} title="그룹 설정" onClick={(e) => showMenu(e,"group",lane.group!.id)}><MoreHorizontal size={13}/></button>
          </div>
          {lane.visible.map(renderTab)}
        </div>
      ) : renderTab(lane.tabs[0]))}
    </div>
    <button className="desk-action" title="새 메모" aria-label="새 메모 탭" onClick={create}><Plus size={17}/></button>
    {sessions && <button className="desk-action" aria-label="작업 세션" title="작업 세션" onClick={sessions}>작업</button>}
    <button className="desk-command" onClick={search} aria-label="검색과 명령 (Ctrl K)"><Search size={15}/><span>검색 · 명령</span><kbd>Ctrl K</kbd></button>
    {menu && createPortal(<>
      <button type="button" className="desk-tab-menu-scrim" tabIndex={-1} aria-label="탭 정리 닫기" onClick={dismiss}/>
      <div ref={menuRef} role="dialog" aria-label={menu.kind === "tab" ? "탭 그룹 정리" : "탭 그룹 설정"} className="desk-tab-menu"
        onKeyDown={(e) => { if(e.key === "Escape"){e.stopPropagation();dismiss();} }}>
        {menu.kind === "tab" ? <>
          {currentTab?.source && active !== menu.id && <button type="button" onClick={() => {attach(menu.id);dismiss();}}><Columns2 size={14} aria-hidden/>지금 화면 옆에 나란히 열기</button>}
          <button type="button" onClick={() => {duplicate(menu.id);dismiss();}}><Copy size={14} aria-hidden/>같은 자료 새 탭에서 열기</button>
          <button type="button" onClick={() => {close(menu.id);dismiss();}}><X size={14} aria-hidden/>탭 닫기</button>
          <hr/>
          <button type="button" onClick={() => { setName(""); setColor("blue"); setMenu({...menu,kind:"new"}); }}>새 그룹에 추가</button>
          {liveGroups.filter((g) => g.id !== currentTab?.group).map((g) => <button type="button" key={g.id} onClick={() => {groupTab(menu.id,g.id);dismiss();}}>
            <i aria-hidden data-color={g.color}/>{g.name}에 추가
          </button>)}
          {currentTab?.group && <button type="button" onClick={() => {groupTab(menu.id);dismiss();}}>그룹에서 빼기</button>}
        </> : (
          <form onSubmit={(e) => {
            e.preventDefault();
            const clean = name.trim() || "새 그룹";
            if (menu.kind === "new") createGroup(menu.id,clean,color);
            else editGroup(menu.id,{name:clean,color});
            dismiss();
          }}>
            <label>그룹 이름<input value={name} maxLength={32} placeholder="새 그룹" onChange={(e) => setName(e.target.value)}/></label>
            <div className="desk-tab-colors" role="group" aria-label="그룹 색">
              {(Object.keys(tabColors) as TabColor[]).map((c) => <button type="button" key={c} data-color={c} aria-label={tabColors[c]} aria-pressed={c===color} onClick={() => setColor(c)}/>)}
            </div>
            <div className="desk-tab-menu-actions">
              {currentGroup && <button type="button" onClick={() => {removeGroup(currentGroup.id);dismiss();}}>그룹 해제</button>}
              <button type="submit">{menu.kind === "new" ? "그룹 만들기" : "저장"}</button>
            </div>
          </form>
        )}
      </div>
    </>,document.body)}
  </div>;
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
