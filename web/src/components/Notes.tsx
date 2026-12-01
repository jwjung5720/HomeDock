import type { BodyEditor } from "../bodyEditor.ts";
import { EditorView } from "@codemirror/view";
import NoteGraph from "./NoteGraph";
import { PanelRight, AlertTriangle, ArrowLeft, ChevronRight, Check, CloudOff, Download, FileSearch, Folder, HardDrive, History, Keyboard, Link2, ListChecks, Loader2, MoreHorizontal, NotebookPen, Plus, RotateCw, Search, Trash2, X } from "lucide-react";
import NoteMenu, { deleteNote } from "./NoteMenu.tsx";
import { toast } from "./Toast.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { checkEvidence, findEvidence, relinkEvidence, type EvidenceRef } from "../../shared/evidence.ts";
import { NOTE_FOLDER_NAME_MAX, noteTitle, type NoteFolder, type NoteContent, type NoteRead, type NoteSummary } from "../../shared/notes.ts";
import type { ProjectInfo } from "../../shared/projects.ts";
import { locateApi, noteFoldersApi, notesApi, projectsApi } from "../api.ts";
import { ago, syncs, useNoteSync } from "../notesClient.ts";
import type { OtherDraft, SyncState } from "../noteSync.ts";
import { bodyDiff } from "../../shared/lineDiff.ts";
import CitationContext from "./CitationContext.tsx";
import { LoadFailed } from "./ui.tsx";
import NoteBody from "./NoteBody.tsx";
import NoteHistory from "./NoteHistory.tsx";
import { Lines, LogRow, type View as LinesView } from "./Projects.tsx";

/** a memo to show at a line (a paragraph citing the source beside it): selected and scrolled to once shown */
let lineOf: { id: string; line: number } | null = null;
export function showNoteLine(id: string, line: number) {
  lineOf = { id, line };
  setTimeout(() => dispatchEvent(new CustomEvent("refind:note-line")), 0); // the memo may be on screen already
}

/** Select the paragraph starting at 1-based `line` and scroll the editor so it sits near the top. */
function selectParagraph(el: BodyEditor, line: number) {
  const v = el.value;
  let from = 0;
  for (let i = 1; i < line && from >= 0; i++) from = v.indexOf("\n", from) + 1 || v.length;
  const blank = v.slice(from).search(/\n[ \t]*(\n|$)/);
  const to = blank < 0 ? v.length : from + blank;
  el.focus({ preventScroll: true });
  el.view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: "start", yMargin: 96 }) });
}

/** a note made a moment ago: its title gets the focus once it is shown */
let focusTitleOf: string | null = null;
export const focusNewNote = (id: string) => (focusTitleOf = id);

/** Re-render every 30 s so "5분 전" stays true. */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** The title being typed (if that note is open somewhere on the page), else the saved one. */
function useLiveTitle(id: string, fallback: string) {
  const s = syncs.peek(id);
  return useSyncExternalStore(
    (f) => (s ? s.subscribe(f) : () => {}),
    () => s?.state.draft?.title ?? fallback,
  );
}

function useProjects() {
  const [ps, setPs] = useState<ProjectInfo[]>([]);
  useEffect(() => {
    projectsApi.list().then(
      (r) => setPs(r.projects),
      () => {},
    );
  }, []);
  return ps;
}

/** A memo with no title and no text (a "새 메모" that was never written in). */
export const isEmptyNote = (n: NoteSummary) => !n.title.trim() && !n.snippet; // no title, no non-blank line

/**
 * Recent notes or search results; refreshed shortly after any note is saved. Only the newest request may answer.
 * Empty memos are left out, except `keep` (the one being written right now).
 */
export function useNoteList(q: string, project: string | null, limit?: number, keep?: string | null) {
  const [list, setList] = useState<NoteSummary[] | null>(null);
  const [err, setErr] = useState("");
  const req = useRef(0);
  const load = useCallback(() => {
    const my = ++req.current;
    notesApi.list(q, { project, limit }).then(
      (r) => {
        if (my !== req.current) return;
        setList(r.notes);
        setErr("");
      },
      (e) => my === req.current && setErr(e.message),
    );
  }, [q, project, limit]);
  useEffect(load, [load]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(t);
      t = setTimeout(load, 800);
    };
    const off = syncs.onSaved(soon);
    addEventListener("refind:notes-changed", soon);
    return () => {
      off();
      removeEventListener("refind:notes-changed", soon);
      clearTimeout(t);
    };
  }, [load]);
  const shown = useMemo(() => list?.filter((n) => n.id === keep || !isEmptyNote(n)) ?? null, [list, keep]);
  return { list: shown, err, reload: load };
}

/** "오늘 / 어제 / 지난 7일 / 이번 달 / 2026년 10월 …": a long list read by when it was last touched. */
export function groupByDay(list: NoteSummary[], now: number) {
  const d = new Date(now);
  const day0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const month0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const groups: { label: string; items: NoteSummary[] }[] = [];
  for (const n of list) {
    const t = Date.parse(n.updatedAt);
    const u = new Date(t);
    const label = t >= day0 ? "오늘" : t >= day0 - 864e5 ? "어제" : t >= day0 - 7 * 864e5 ? "지난 7일" : t >= month0 ? "이번 달" : `${u.getFullYear()}년 ${u.getMonth() + 1}월`;
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(n);
    else groups.push({ label, items: [n] });
  }
  return groups;
}

/** Memo list inside the app sidebar (Notion-style): grouped by date, with a filter box once there are many. */
/** one colour per project name, the same everywhere (sidebar dot, home card, breadcrumb) */
export const projectColor = (name: string | null) => {
  if (!name) return "hsl(var(--muted-foreground))";
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return ["#7C5CC4", "#D9480F", "#0F8A7E", "#2563EB", "#B45309", "#BE185D", "#4D7C0F"][h % 7];
};
const NOTE_DRAG_TYPE = "application/x-refind-note";

export function SidebarNotes({ activeId, onPick, byProject = false, createFolder = 0, onNewInFolder, creatingNote }: {
  activeId:string|null; onPick:(id:string,newTab?:boolean)=>void; byProject?:boolean;
  createFolder?:number; onNewInFolder?:(id:string)=>void; creatingNote?:boolean;
}) {
  const [folders,setFolders] = useState<NoteFolder[]>([]);
  const [expanded,setExpanded] = useState<Record<string,boolean>>({});
  const [editor,setEditor] = useState<{id:string|null;name:string}|null>(null);
  const [folderError,setFolderError] = useState("");
  const [folderBusy,setFolderBusy] = useState(false);
  const readFolders = useCallback(() => {
    void noteFoldersApi.list().then(({folders}) => { setFolders(folders); setFolderError(""); },
      (e) => setFolderError((e as Error).message));
  }, []);
  useEffect(readFolders,[readFolders]);
  useEffect(() => {
    if (createFolder) {
      setFolderError("");
      setEditor({id:null,name:""});
    }
  }, [createFolder]);
  const saveFolder = async () => {
    if (!editor || !editor.name.trim() || folderBusy) return;
    setFolderBusy(true);setFolderError("");
    try {
      const saved = editor.id ? await noteFoldersApi.rename(editor.id,editor.name) : await noteFoldersApi.create(editor.name);
      setFolders((old) => editor.id ? old.map((f) => f.id === saved.id ? saved : f) : [...old,saved]);
      setExpanded((old) => ({...old,[saved.id]:true}));
      setEditor(null);
    } catch (e) { setFolderError((e as Error).message); }
    finally { setFolderBusy(false); }
  };
  const removeFolder = async (folder: NoteFolder) => {
    if (folderBusy || !confirm(`‘${folder.name}’ 폴더를 지울까요? 안의 메모는 폴더 밖으로 이동해요.`)) return;
    setFolderBusy(true);setFolderError("");
    try {
      await noteFoldersApi.remove(folder.id);
      setFolders((old) => old.filter((f) => f.id !== folder.id));
      setEditor(null);
      dispatchEvent(new Event("refind:notes-changed"));
    } catch (e) { setFolderError((e as Error).message); }
    finally { setFolderBusy(false); }
  };

  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 200);
    return () => clearTimeout(t);
  }, [input]);
  const { list, err, reload } = useNoteList(q, null, 500, activeId);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const moving = useRef(new Set<string>());
  const moveByDrop = async (event: DragEvent, folder: NoteFolder) => {
    if (!event.dataTransfer.types.includes(NOTE_DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropFolder(null);
    const id = event.dataTransfer.getData(NOTE_DRAG_TYPE);
    const note = list?.find((entry) => entry.id === id);
    if (!note || note.folderId === folder.id || moving.current.has(id)) return;
    moving.current.add(id);
    setFolderError("");
    try {
      await noteFoldersApi.move(id, folder.id);
      setExpanded((old) => ({ ...old, [folder.id]: true }));
      reload();
      dispatchEvent(new Event("refind:notes-changed"));
      toast(`메모를 ‘${folder.name}’ 폴더로 옮겼어요`);
    } catch (error) {
      setFolderError((error as Error).message);
    } finally {
      moving.current.delete(id);
    }
  };
  const [menu, setMenu] = useState<{ id: string; title: string; at: { x: number; y: number } } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // picking several memos at once: move them to a project, or to the trash
  const [picked, setPicked] = useState<Set<string> | null>(null);
  // picking several memos belongs to the list you started it in: moving to another screen ends it
  useEffect(() => {
    if (!picked) return;
    const end = () => setPicked(null);
    addEventListener("refind:navigated", end);
    addEventListener("hashchange", end);
    return () => { removeEventListener("refind:navigated", end); removeEventListener("hashchange", end); };
  }, [picked]);
  const projects = useProjects();
  const [bulkErr, setBulkErr] = useState("");
  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulkProject = async (project: string | null) => {
    setBulkErr("");
    try {
      for (const id of picked ?? []) {
        const s = syncs.get(id);
        await s.load();
        s.edit({ project });
        await s.flush();
        if (s.state.status === "conflict" || s.state.status === "error") throw new Error("일부 메모를 옮기지 못했어요. 그 메모를 열어 확인해 주세요");
      }
      toast(`${picked?.size}개 메모를 ${project ? `‘${project}’ 프로젝트로` : "프로젝트 밖으로"} 옮겼어요`);
      setPicked(null);
      reload();
    } catch (e) { setBulkErr((e as Error).message); }
  };
  const bulkTrash = async () => {
    const ids = [...(picked ?? [])];
    setBulkErr("");
    try {
      for (const id of ids) {
        await syncs.peek(id)?.flush().catch(() => {});
        await notesApi.remove(id);
        syncs.forget(id);
        dispatchEvent(new CustomEvent("refind:note-deleted", { detail: id }));
      }
      setPicked(null);
      toast(`${ids.length}개 메모를 휴지통으로 옮겼어요`, { label: "실행 취소", run: async () => {
        for (const id of ids) await notesApi.restore(id).catch(() => {});
        dispatchEvent(new CustomEvent("refind:note-restored", { detail: ids[0] }));
        toast("메모를 되살렸어요");
      } });
    } catch (e) { setBulkErr((e as Error).message); }
  };
  const [trashKey, setTrashKey] = useState(0);
  useEffect(() => {
    const again = () => { reload(); setTrashKey((k) => k + 1); };
    addEventListener("refind:note-deleted", again);
    addEventListener("refind:note-restored", again);
    return () => { removeEventListener("refind:note-deleted", again); removeEventListener("refind:note-restored", again); };
  }, [reload]);
  const now = useNow();
  const groups = useMemo(() => {
    if (!list || q) return null;
    if (!byProject) return groupByDay(list, now).map((g) => ({ ...g, project: undefined as string | null | undefined }));
    const by = new Map<string, NoteSummary[]>();
    const known = new Set(folders.map((f) => f.id));
    for (const n of list) { if (n.folderId && known.has(n.folderId)) continue; const k = n.project ?? ""; by.set(k, [...(by.get(k) ?? []), n]); }
    // projects with memos written lately come first; memos without a project last
    return [...by.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : 0))
      .map(([k, items]) => ({ label: k || "폴더 밖 메모", items, project: k || null }));
  }, [list, q, now, byProject, folders]);
  // memos that would look the same in the list (same title, or none) get a second line to tell them apart
  const seen = useMemo(() => {
    const c = new Map<string, number>();
    for (const n of list ?? []) { const k = n.title.trim().toLowerCase(); c.set(k, (c.get(k) ?? 0) + 1); }
    return c;
  }, [list]);
  const row = (n: NoteSummary) => picked ? (
    <li key={n.id}>
      <label className="flex min-h-7 cursor-pointer items-center gap-2 rounded pl-2 pr-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
        <input type="checkbox" checked={picked.has(n.id)} onChange={() => togglePick(n.id)} className="h-3.5 w-3.5 accent-primary" />
        <span className="truncate">{n.title.trim() || n.snippet?.text.trim() || "제목 없는 메모"}</span>
      </label>
    </li>
  ) : <SideNoteRow key={n.id} n={n} on={n.id === activeId} onPick={() => onPick(n.id)} now={now}
    canDrag={!!folders.length && !q} onDragFinished={() => setDropFolder(null)}
    twin={!n.title.trim() || (seen.get(n.title.trim().toLowerCase()) ?? 0) > 1}
    renaming={renaming === n.id} onRenamed={() => setRenaming(null)} onRename={() => setRenaming(n.id)}
    onMenu={(title, at) => setMenu({ id: n.id, title, at })} />;
  return (
    <div className="mt-0.5">
      {(input || (list && list.length > 8)) && (
        <label className="relative mb-1 block">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="메모 찾기" aria-label="사이드바 메모 찾기"
            onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setInput(""))}
            className="h-7 w-full rounded bg-background pl-7 pr-2 text-sm outline-none ring-1 ring-border placeholder:text-muted-foreground focus:ring-primary/50" />
        </label>
      )}
      {list && list.length > 1 && (
        <div className="flex items-center justify-end px-1">
          <button onClick={() => { setPicked(picked ? null : new Set()); setBulkErr(""); }} className="h-6 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground">
            {picked ? "고르기 끝" : "여러 개 고르기"}
          </button>
        </div>
      )}
      {picked && (
        <div role="toolbar" aria-label="고른 메모" className="sticky top-0 z-10 mb-1 space-y-1 rounded-md border border-border bg-background p-2 text-xs">
          <p className="font-medium">{picked.size}개 골랐어요</p>
          <div className="flex flex-wrap gap-1">
            <select aria-label="프로젝트로 옮기기" disabled={!picked.size} value="" onChange={(e) => void bulkProject(e.target.value === "-" ? null : e.target.value)}
              className="h-7 max-w-[10rem] rounded border border-border bg-background px-1">
              <option value="" disabled>프로젝트로 옮기기…</option>
              {projects.filter((x) => x.available).map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
              <option value="-">프로젝트 없음</option>
            </select>
            <button disabled={!picked.size} onClick={() => void bulkTrash()} className="h-7 rounded border border-border px-2 text-bad hover:bg-accent disabled:opacity-50">휴지통으로</button>
          </div>
          {bulkErr && <p className="text-bad">{bulkErr}</p>}
        </div>
      )}
      {err && <p role="alert" className="px-2 py-1 text-xs text-bad">메모를 불러오지 못했어요. <button onClick={reload} className="font-semibold underline underline-offset-2">다시 불러오기</button></p>}
      {list?.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">{q ? "맞는 메모가 없어요" : "아직 메모가 없어요"}</p>}
      {editor && <form className="rf-folder-edit" onSubmit={(e) => {e.preventDefault();void saveFolder();}}>
        <input autoFocus aria-label="폴더 이름" placeholder="폴더 이름" maxLength={NOTE_FOLDER_NAME_MAX} value={editor.name}
          onChange={(e) => setEditor({...editor,name:e.target.value})} onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
              if (e.key === "Enter") e.preventDefault();
              return;
            }
            if (e.key === "Escape") {e.stopPropagation();setEditor(null);setFolderError("");}
          }}/>
        <div>
          {editor.id && <button type="button" disabled={folderBusy} onClick={() => {
            const folder = folders.find((f) => f.id === editor.id);
            if (folder) void removeFolder(folder);
          }}>폴더 삭제</button>}
          <button type="button" onClick={() => {setEditor(null);setFolderError("");}}>취소</button>
          <button type="submit" disabled={folderBusy || !editor.name.trim()}>{editor.id ? "이름 저장" : "만들기"}</button>
        </div>
      </form>}
      {folderError && <p className="px-2 py-1 text-xs text-bad" role="alert">{folderError}</p>}
      {q && <ul>{list?.map(row)}</ul>}
      {!q && folders.map((folder) => {
        const members = (list ?? []).filter((n) => n.folderId === folder.id);
        const show = expanded[folder.id] ?? members.some((n) => n.id === activeId);
        return <div className="rf-note-folder" key={folder.id}>
          <div className={`rf-note-folder-head ${dropFolder === folder.id ? "rounded bg-accent ring-1 ring-primary" : ""}`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(NOTE_DRAG_TYPE)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropFolder(folder.id);
            }}
            onDragLeave={(event) => {
              const next = event.relatedTarget;
              if (!(next instanceof Node) || !event.currentTarget.contains(next))
                setDropFolder((old) => old === folder.id ? null : old);
            }}
            onDrop={(event) => void moveByDrop(event, folder)}>
            <button type="button" aria-expanded={show} title={folder.name} onClick={() => setExpanded((old) => ({...old,[folder.id]:!show}))}>
              <ChevronRight size={13} aria-hidden/><Folder size={15} aria-hidden/><span>{folder.name}</span><small>{members.length}</small>
            </button>
            {onNewInFolder && <button type="button" className="rf-icon" title="폴더에 새 메모" aria-label={folder.name+"에 새 메모"} disabled={creatingNote}
              onClick={() => {setExpanded((old) => ({...old,[folder.id]:true}));onNewInFolder(folder.id);}}><Plus size={15}/></button>}
            <button type="button" className="rf-icon" aria-label={folder.name+" 폴더 설정"} title="폴더 설정"
              onClick={() => {setFolderError("");setEditor({...folder});}}><MoreHorizontal size={15}/></button>
          </div>
          {show && (members.length ? <ul>{members.map(row)}</ul> : <p className="rf-folder-empty">폴더가 비어 있어요</p>)}
        </div>;
      })}
      {groups?.map((g, i) => (
        <details key={g.label} open={(byProject ? i < 1 : i < 3) || g.items.some((n) => n.id === activeId)} className={"group/g" + (byProject ? " rf-proj" : "")}>
          <summary className={byProject ? "rf-proj-head" : "flex h-6 cursor-pointer list-none items-center gap-1 px-2 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden"}>
            {byProject ? <i style={{ background: projectColor(g.project ?? null) }} aria-hidden /> : <ChevronRight className="h-3 w-3 transition-transform group-open/g:rotate-90" />}
            {g.label}
            <span className="ml-auto tabular-nums opacity-70">{g.items.length}</span>
          </summary>
          <ul>{g.items.map(row)}</ul>
        </details>
      ))}
      {menu && <NoteMenu id={menu.id} title={menu.title} at={menu.at} onClose={() => setMenu(null)} onOpen={onPick} onRename={() => setRenaming(menu.id)}
        folders={folders} folderId={list?.find((n) => n.id === menu.id)?.folderId}
        onMoveFolder={(id) => { if (id) setExpanded((old) => ({...old,[id]:true}));reload(); }} />}
      <Trash refresh={trashKey} onOpen={(id) => onPick(id)} />
    </div>
  );
}

/** deleted memos, kept 30 days: bring one back, or remove it for good */
function Trash({ refresh, onOpen }: { refresh: number; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<{ id: string; title: string; deletedAt: string; snippet: string }[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => notesApi.trash().then((r) => { setList(r.notes); setErr(""); }, (e) => setErr(e.message)), []);
  useEffect(() => { void load(); }, [load, refresh]);
  if (!list?.length && !err) return null;
  const restore = async (id: string) => {
    try { await notesApi.restore(id); dispatchEvent(new CustomEvent("refind:note-restored", { detail: id })); toast("메모를 되살렸어요", { label: "열기", run: () => onOpen(id) }); }
    catch (e) { setErr((e as Error).message); }
  };
  const purge = async (id: string, title: string) => {
    if (!confirm(`‘${noteTitle(title)}’ 메모를 완전히 지울까요? 휴지통에서도 사라지고 되돌릴 수 없어요.`)) return;
    try { await notesApi.purge(id); void load(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="group/t mt-2 border-t border-border pt-1">
      <summary className="flex h-6 cursor-pointer list-none items-center gap-1 px-2 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3 w-3 transition-transform group-open/t:rotate-90" />
        <Trash2 className="h-3 w-3" />휴지통
        <span className="ml-auto tabular-nums opacity-70">{list?.length ?? ""}</span>
      </summary>
      <p className="px-2 pb-1 text-[11px] text-muted-foreground">30일이 지나면 저절로 지워져요</p>
      {err && <p className="px-2 text-xs text-bad">{err}</p>}
      <ul>
        {list?.map((n) => (
          <li key={n.id} className="group/tr flex items-center gap-1 rounded pl-6 pr-1 text-sm text-muted-foreground hover:bg-accent">
            <span className="min-w-0 flex-1 truncate" title={`${noteTitle(n.title)} · ${new Date(n.deletedAt).toLocaleString("ko-KR")}에 지움`}>{noteTitle(n.title) === "제목 없는 메모" && n.snippet ? n.snippet : noteTitle(n.title)}</span>
            <button className="h-7 shrink-0 rounded px-1.5 text-xs hover:bg-background hover:text-foreground" onClick={() => void restore(n.id)} aria-label={`‘${noteTitle(n.title)}’ 되살리기`}>되살리기</button>
            <button className="h-7 shrink-0 rounded px-1.5 text-xs hover:bg-background hover:text-bad" onClick={() => void purge(n.id, n.title)} aria-label={`‘${noteTitle(n.title)}’ 완전히 지우기`}>완전히 지우기</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function SideNoteRow({ n, on, onPick, renaming, onRename, onRenamed, onMenu, twin, now, canDrag, onDragFinished }: {
  n: NoteSummary; on: boolean; onPick: () => void; renaming: boolean; onRename: () => void; onRenamed: () => void; twin: boolean; now: number;
  canDrag: boolean; onDragFinished: () => void;
  onMenu: (title: string, at: { x: number; y: number }) => void;
}) {
  const live = useLiveTitle(n.id, n.title).trim();
  const title = live || n.snippet?.text.trim() || "제목 없는 메모";
  const [draft, setDraft] = useState(live);
  const [err, setErr] = useState("");
  useEffect(() => { if (renaming) { setDraft(live); setErr(""); } }, [renaming]); // eslint-disable-line react-hooks/exhaustive-deps
  // the new title goes through the note's own save queue, like typing it in the editor
  const commit = async () => {
    const next = draft.replace(/\s+/g, " ").trim().slice(0, 200);
    if (next === live) return onRenamed();
    try {
      const s = syncs.get(n.id);
      await s.load();
      s.edit({ title: next });
      await s.flush();
      if (s.state.status === "conflict" || s.state.status === "error") throw new Error("이름을 저장하지 못했어요. 메모를 열어 확인해 주세요");
      onRenamed();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (renaming)
    return (
      <li className="px-1">
        <input autoFocus value={draft} maxLength={200} aria-label="메모 이름" placeholder="제목 없음"
          onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void commit(); } if (e.key === "Escape") { e.stopPropagation(); onRenamed(); } }}
          onBlur={() => void commit()}
          className="h-7 w-full rounded bg-background pl-5 pr-2 text-sm outline-none ring-1 ring-primary/60" />
        {err && <p className="px-2 text-xs text-bad">{err}</p>}
      </li>
    );
  const openMenu = (x: number, y: number) => onMenu(live, { x, y });
  return (
    <li className="group/row relative">
      <button onClick={onPick} aria-current={on ? "page" : undefined} title={title}
        draggable={canDrag} onDragStart={(event) => {
          event.dataTransfer.setData(NOTE_DRAG_TYPE, n.id);
          event.dataTransfer.effectAllowed = "move";
        }} onDragEnd={onDragFinished}
        onContextMenu={(e) => { e.preventDefault(); openMenu(e.clientX, e.clientY); }}
        onKeyDown={(e) => {
          if (e.key === "F2") { e.preventDefault(); onRename(); }
          else if (e.key === "Delete") { e.preventDefault(); void deleteNote(n.id, live).catch((x) => alert((x as Error).message)); }
          else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); openMenu(r.right - 8, r.bottom); }
        }}
        className={`flex w-full min-w-0 rounded pl-6 pr-7 text-left text-sm ${twin ? "flex-col justify-center py-1" : "h-7 items-center"} ${on ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
        <span className="w-full truncate">{title}</span>
        {twin && <span className="w-full truncate text-[11px] font-normal leading-4 opacity-75">{[n.project, ago(n.updatedAt, now), live ? n.snippet?.text.trim() : ""].filter(Boolean).join(" · ")}</span>}
      </button>
      <button aria-label={`‘${title}’ 메모 메뉴`} title="메뉴 (이름 바꾸기 · 복제 · 내보내기 · NAS에 저장 · 지우기)"
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom + 2); }}
        className="absolute right-0.5 top-0.5 grid h-6 w-6 place-items-center rounded text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-60">
        <MoreHorizontal className="h-4 w-4" />
      </button>
    </li>
  );
}

/** The memo page: the full list (search, project, grouped by date) or one memo being written. */
export default function Notes({
  noteId,
  setNoteId,
  onNew,
  creating,
  onOpenEvidence, onSearch, onFindSentence, onMap, panel, onPanel,
}: {
  panel?: boolean; onPanel?: () => void;
  onSearch: () => void;
  onFindSentence?: (text: string) => void;
  onMap?: (noteId: string) => void;
  noteId: string | null;
  setNoteId: (id: string | null) => void;
  onNew: () => void;
  creating: boolean;
  onOpenEvidence: (e: EvidenceRef) => void;
}) {
  const projects = useProjects();
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [project, setProject] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 250);
    return () => clearTimeout(t);
  }, [input]);
  const { list, err, reload } = useNoteList(q, project, 500);
  const now = useNow();
  const groups = useMemo(() => (list && !q ? groupByDay(list, now) : null), [list, q, now]);

  if (noteId)
    return (
      // while a new note is being made this one stays on screen: lock its fields so typing meant for the new note
      // cannot land in (and overwrite) this one
      <section aria-label="메모 편집" aria-busy={creating || undefined} className="flex h-full min-w-0 flex-col bg-background">
        <fieldset disabled={creating} className="contents">
        <Editor panel={panel} onPanel={onPanel}
          onOpenNote={setNoteId}
          onSearch={onSearch}
          key={noteId}
          id={noteId}
          projects={projects}
          onBack={() => setNoteId(null)}
          onDeleted={() => {
            setNoteId(null);
            reload();
          }}
          onOpenEvidence={onOpenEvidence}
          onFindSentence={onFindSentence}
          onMap={onMap}
        />
        </fieldset>
      </section>
    );

  const rows = (items: NoteSummary[]) => (
    <ul className="-mx-2 sm:-mx-3">
      {items.map((n) => (
        <NoteRow key={n.id} n={n} on={false} onPick={() => setNoteId(n.id)} q={q} />
      ))}
    </ul>
  );
  return (
    <div className="scroll-thin h-full overflow-auto">
      <div className="mx-auto max-w-[900px] px-4 pb-16 pt-8 sm:px-12 sm:pt-12">
        <p className="text-sm text-muted-foreground">메모</p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">모든 메모</h1>
          <span className="text-sm text-muted-foreground">{list ? `${list.length}개` : ""}</span>
          <button onClick={onNew} disabled={creating} className="rf-new !my-0 !mr-0 !ml-auto !h-9 px-4">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}새 메모
          </button>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <label className="relative block min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="제목·본문에서 찾기"
              aria-label="메모 찾기"
              className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-9 text-sm outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/20"
            />
            {input && (
              <button type="button" onClick={() => setInput("")} aria-label="찾기 지우기" className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-accent">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          {projects.length > 0 && (
            <select value={project ?? ""} onChange={(e) => setProject(e.target.value || null)} aria-label="프로젝트로 거르기" className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-muted-foreground">
              <option value="">모든 프로젝트</option>
              {projects.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {err && (
          <p className="mt-4 text-sm text-bad">
            {err}{" "}
            <button onClick={reload} className="underline underline-offset-2">다시 불러오기</button>
          </p>
        )}
        {!list && !err && <p role="status" className="mt-6 text-sm text-muted-foreground">불러오는 중…</p>}
        {list && !list.length && (
          <p className="py-12 text-center text-sm text-muted-foreground">{q ? `“${q}”에 맞는 메모가 없어요.` : "아직 메모가 없어요. ‘새 메모’로 시작해 보세요."}</p>
        )}
        {q && list && <div className="mt-4">{rows(list)}</div>}
        {groups?.map((g) => (
          <section key={g.label} className="mt-6">
            <h2 className="border-b border-border pb-1.5 text-sm font-semibold text-muted-foreground">{g.label} <span className="font-normal">{g.items.length}</span></h2>
            {rows(g.items)}
          </section>
        ))}
      </div>
    </div>
  );
}

function NoteRow({ n, onPick, q }: { n: NoteSummary; on?: boolean; onPick: () => void; q: string }) {
  const title = useLiveTitle(n.id, n.title).trim();
  const now = useNow();
  const name = title || n.snippet?.text.trim() || "제목 없는 메모";
  // the matching line while searching, else the first line under a real title
  const sub = q ? n.snippet?.text : title ? n.snippet?.text : "";
  return (
    <li>
      <button onClick={onPick} className="flex w-full min-w-0 items-center gap-3 rounded px-2 py-2 text-left hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary sm:px-3">
        <NotebookPen className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className={`shrink-0 truncate text-base ${title || n.snippet ? "" : "text-muted-foreground"} max-w-[60%]`}>{name}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{sub}</span>
        {n.project && <span className="hidden shrink-0 rounded-sm bg-muted px-1.5 text-xs leading-5 text-muted-foreground sm:inline">{n.project}</span>}
        <span className="shrink-0 text-xs text-muted-foreground">{ago(n.updatedAt, now)}</span>
      </button>
    </li>
  );
}

const STATUS: Record<SyncState["status"], string> = {
  loading: "불러오는 중",
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패",
  conflict: "저장 멈춤 · 충돌",
  missing: "지워진 메모",
};

/** Unsaved text a closed tab left for this memo: look at it, put it in, or throw it away. */
/** Lines of two texts: removed (−), added (+), unchanged runs folded. */
function DiffBlock({ diff, fallback }: { diff: ReturnType<typeof bodyDiff> | null; fallback: string }) {
  return (
    <pre className="scroll-thin max-h-64 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-xs leading-5">
      {diff ? diff.map((x, i) => x.kind === "skip"
        ? <div key={i} className="select-none text-center text-muted-foreground">⋯ 같은 줄 {x.count}개 ⋯</div>
        : <div key={i} className={x.kind === "del" ? "bg-bad/10 text-bad line-through decoration-bad/40" : x.kind === "add" ? "bg-ok/10 text-ok" : ""}>{x.kind === "del" ? "− " : x.kind === "add" ? "+ " : "  "}<span className="whitespace-pre-wrap break-all">{x.text || " "}</span></div>)
        : <span className="whitespace-pre-wrap break-all">{fallback}</span>}
    </pre>
  );
}

function LeftBehind({ o, now, onTake, onDrop }: { o: OtherDraft; now: NoteContent; onTake: () => Promise<void>; onDrop: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const diff = useMemo(() => (open ? bodyDiff(now.body, o.body) : null), [open, now.body, o.body]);
  return (
    <div role="region" aria-label="닫힌 탭에 남은 글" className="mt-3 rounded-lg border border-bad/30 bg-bad/5 px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-bad" />
        <p className="min-w-0 flex-1">
          닫힌 탭에 저장되지 않은 글이 남아 있어요 · {ago(o.at)}
          {o.stale && <span className="text-muted-foreground"> (그 뒤 메모가 다른 곳에서 바뀌었어요)</span>}
        </p>
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="h-8 rounded-md px-2 hover:bg-accent">{open ? "접기" : "비교해 보기"}</button>
        <button disabled={busy} onClick={async () => {
          setBusy(true);
          setErr("");
          try { await onTake(); toast("닫힌 탭의 글로 바꿨어요. 바꾸기 전 내용은 ‘이전 버전’에 있어요"); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }} className="h-8 rounded-md border border-border bg-background px-2 font-medium hover:bg-accent disabled:opacity-50">이 글로 바꾸기</button>
        <button onClick={onDrop} className="h-8 rounded-md px-2 text-muted-foreground hover:bg-accent hover:text-bad">버리기</button>
      </div>
      {err && <p className="mt-1 text-xs text-bad">{err}</p>}
      {open && (
        <div className="mt-2">
          <p className="mb-1 text-xs text-muted-foreground">
            지금 메모와 비교: <span className="text-bad">− 바꾸면 빠지는 줄</span> · <span className="text-ok">+ 남아 있던 글에만 있는 줄</span>
            {o.title !== now.title && <> · 제목 ‘{noteTitle(o.title)}’</>}
          </p>
          <DiffBlock diff={diff} fallback={o.body} />
        </div>
      )}
    </div>
  );
}

function SaveBadge({ st, onRetry }: { st: SyncState; onRetry: () => void }) {
  const tone = st.status === "error" || st.status === "conflict" || st.status === "missing" ? "text-bad" : "text-muted-foreground";
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs ${tone}`} role="status" aria-live="polite" data-save={st.status}>
      {st.status === "saved" && <Check className="h-3.5 w-3.5" />}
      {st.status === "saving" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {st.status === "error" && <CloudOff className="h-3.5 w-3.5" />}
      {STATUS[st.status]}
      {st.status === "error" && (
        <button onClick={onRetry} className="inline-flex h-7 items-center gap-1 rounded-md border border-bad/40 px-2 font-medium hover:bg-bad/10">
          <RotateCw className="h-3 w-3" />
          다시 시도
        </button>
      )}
    </span>
  );
}

function ShortcutEntries() {
  const shortcuts = [
    ["Ctrl B", "굵게"],
    ["Ctrl I", "기울임"],
    ["Ctrl Shift X", "취소선"],
    ["Ctrl Alt 2", "2단계 제목으로 전환"],
    ["/ (줄 맨 앞)", "서식 메뉴 · 이미지·표·링크·코드·자료 인용"],
    ["@", "다른 메모 연결 (공백 뒤 또는 줄 맨 앞)"],
    ["[] + Space", "줄 맨 앞에서 할 일 체크박스 만들기"],
    ["Tab / Shift Tab", "목록 들여쓰기 · 내어쓰기"],
    ["Tab / Shift Tab (표)", "다음 셀 · 이전 셀로 이동"],
    ["Enter (표)", "행 추가 · 빈 행에서 표 끝내기"],
    ["Alt ↑ ↓", "줄 위아래로 옮기기"],
    ["Alt Shift ↑ ↓", "줄 위아래로 복제"],
    ["Ctrl Enter (링크)", "커서가 있는 링크 열기"],
    ["Ctrl K", "자료·메모 및 명령 검색"],
    ["Ctrl Shift E", "근거 찾기 (커서 문장·고른 글)"],
    ["Ctrl S", "메모 즉시 저장"],
    ["Ctrl Z", "되돌리기"],
    ["Ctrl Y / ⌘ Shift Z", "되돌린 편집 다시 실행 (Windows·Linux / Mac)"],
    ["Ctrl B (본문 밖)", "사이드바 접기·펴기"],
  ];
  return shortcuts.map(([keys, action]) => (
    <div key={keys} className="contents">
      <dt><kbd className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">{keys}</kbd></dt>
      <dd className="text-muted-foreground">{action}</dd>
    </div>
  ));
}

function Editor({ id, onOpenNote, onSearch, projects, onBack, onDeleted, onOpenEvidence, onFindSentence, onMap, panel, onPanel }: { panel?: boolean; onPanel?: () => void; id: string; onOpenNote: (id: string) => void; onSearch: () => void; projects: ProjectInfo[]; onBack: () => void; onDeleted: () => void; onOpenEvidence: (e: EvidenceRef) => void; onFindSentence?: (text: string) => void; onMap?: (noteId: string) => void }) {
  const [st, sync] = useNoteSync(id);
  const now = useNow();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [exporting, setExporting] = useState<{ x: number; y: number } | null>(null);
  const [nasSaving, setNasSaving] = useState<{ x: number; y: number } | null>(null);
  const [history, setHistory] = useState(false);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [preview, setPreview] = useState(false);
  const [keys, setKeys] = useState(false);
  const bodyRef = useRef<BodyEditor>(null);
  const d = st.draft;
  const ready = !!d && st.status !== "missing";

  useEffect(() => {
    const go = () => {
      const el = bodyRef.current;
      if (!ready || !el || lineOf?.id !== id) return;
      const line = lineOf.line;
      lineOf = null;
      requestAnimationFrame(() => el.isConnected && selectParagraph(el, line));
    };
    go();
    addEventListener("refind:note-line", go);
    return () => removeEventListener("refind:note-line", go);
  }, [ready, id]);
  useEffect(() => {
    if (ready && focusTitleOf === id) {
      focusTitleOf = null;
      if (d?.body) {
        // a memo made from the desk with a quote goes on where the writer was; otherwise at the end
        const at = Math.min(sync?.cursor ?? d.body.length, d.body.length);
        bodyRef.current?.focus();
        bodyRef.current?.setSelectionRange(at, at);
      } else titleRef.current?.focus();
    }
  }, [ready, id]);

  const evidence = useMemo(() => (d ? findEvidence(d.body, location.origin) : []), [d?.body]); // eslint-disable-line react-hooks/exhaustive-deps

  if (st.status === "missing")
    return (
      <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
        <div>
          <p>이 메모는 지워졌거나 없어요.</p>
          <button onClick={onDeleted} className="mt-3 underline underline-offset-4">
            목록으로
          </button>
        </div>
      </div>
    );
  if (!d)
    return (
      <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
        {st.status === "error" ? (
          <div>
            <p className="text-bad">메모를 불러오지 못했어요. {st.error}</p>
            <button onClick={() => void sync?.load().catch(() => {})} className="mt-3 underline underline-offset-4">
              다시 불러오기
            </button>
          </div>
        ) : (
          <Loader2 className="h-5 w-5 animate-spin" />
        )}
      </div>
    );

  const projectChoices = projects.filter((p) => p.available || p.name === d.project);
  const remove = async () => {
    try {
      if (await deleteNote(id, d.title)) onDeleted();
    } catch (e) {
      alert((e as Error).message);
    }
  };


  return (
    <div data-scroll className="rf-note-scroll scroll-thin min-h-0 flex-1 overflow-auto">
      <div className="rf-memo-top">
          <button onClick={onBack} className="-ml-2 inline-flex h-9 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent md:hidden" aria-label="모든 메모">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <nav className="rf-crumb" aria-label="위치">
            <i style={{ background: projectColor(d.project) }} aria-hidden /><span>{d.project || "프로젝트 없음"}</span>
            <span aria-hidden className="opacity-50">›</span><b>{d.title.trim() || "제목 없음"}</b>
          </nav>
          <div className="ml-auto flex items-center gap-1">
          <SaveBadge st={st} onRetry={() => void sync?.retry()} />
          {preview && <button onClick={() => setPreview(false)} className="rf-chip-btn">편집으로</button>}
          <button type="button" aria-label="NAS에 저장" title="NAS에 저장" aria-haspopup="menu" aria-expanded={!!nasSaving}
            className="rf-chip-btn flex h-9 shrink-0 items-center gap-1.5" onClick={(event) => {
              const anchor = event.currentTarget.getBoundingClientRect();
              setNasSaving({ x: anchor.right - 256, y: anchor.bottom + 6 });
            }}><HardDrive size={16} aria-hidden="true" /><span className="hidden lg:inline">NAS에 저장</span></button>
          {onPanel && <button onClick={onPanel} aria-pressed={!!panel} aria-label="옆 패널 (원문 · 연결 · AI 기록)" title="옆 패널 (원문 · 연결 · AI 기록)"
            className={"grid h-9 w-9 place-items-center rounded-lg hover:bg-accent " + (panel ? "bg-accent text-foreground" : "text-muted-foreground")}><PanelRight className="h-[18px] w-[18px]" /></button>}
          <button onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMore(more ? null : { x: Math.max(8, r.right - 248), y: r.bottom + 6 }); }} aria-expanded={!!more} aria-haspopup="menu" aria-label="이 메모 메뉴" title="이 메모 메뉴"
            className="grid h-9 w-9 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
            <MoreHorizontal className="h-5 w-5" />
          </button>
          {more && <>
            <button className="fixed inset-0 z-30 cursor-default" aria-label="메모 메뉴 닫기" tabIndex={-1} onClick={() => setMore(null)} />
            <div role="menu" aria-label="메모 메뉴" className="rf-menu" style={{ left: more.x, top: more.y }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setMore(null); } }}>
              <button role="menuitem" autoFocus onClick={() => { setMore(null); setHistory(true); }}><History size={16} />이전 버전</button>
              <button role="menuitem" onClick={() => { const m = more; setMore(null); setExporting(m); }}><Download size={16} />내보내기</button>
              {!preview && <button role="menuitem" onClick={() => { setMore(null); dispatchEvent(new CustomEvent("refind:support-find", { detail: id })); }}><Search size={16} />이 문장 근거 찾기</button>}
              <button role="menuitem" onClick={() => { setMore(null); setPreview(false); dispatchEvent(new CustomEvent("refind:support-check", { detail: id })); }}><ListChecks size={16} />근거 검사</button>
              <button role="menuitem" onClick={() => { setMore(null); setPreview(!preview); }}><FileSearch size={16} />{preview ? "편집으로 돌아가기" : "읽기 화면으로 보기"}</button>
              {onMap && <button role="menuitem" onClick={() => { setMore(null); onMap(id); }}><Link2 size={16} />주변 자료 탐색</button>}
              <button role="menuitem" onClick={() => { setMore(null); setKeys(true); }}><span className="w-4 text-center text-xs font-bold">⌘</span>단축키</button>
              <hr />
              <button role="menuitem" className="danger" onClick={() => { setMore(null); void remove(); }}><Trash2 size={16} />휴지통으로</button>
            </div>
          </>}
          {exporting && <NoteMenu id={id} title={d.title} at={exporting} sections={["export"]} onClose={() => setExporting(null)} />}
          {nasSaving && <NoteMenu key={id} id={id} title={d.title} at={nasSaving} sections={["nas"]} onClose={() => setNasSaving(null)} />}
          {history && <NoteHistory id={id} onClose={() => { setHistory(false); bodyRef.current?.focus({ preventScroll: true }); }} />}
          {keys && <>
            <button className="fixed inset-0 z-30 cursor-default" aria-label="단축키 닫기" tabIndex={-1} onClick={() => setKeys(false)} />
            <dl role="dialog" aria-label="단축키" className="rf-keys" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setKeys(false); } }}>
              <ShortcutEntries />
            </dl>
          </>}
          </div>
        </div>
      <div className="mx-auto max-w-3xl px-5 pb-20 pt-8 sm:px-10 sm:pt-14">
        {st.status === "error" && st.error && (
          <p className="mt-2 text-xs text-bad">
            {st.error}. 쓴 내용은 이 탭에 남아 있고{st.retryIn ? ` ${Math.round(st.retryIn / 1000)}초 뒤 ` : " "}다시 저장해요.
          </p>
        )}
        {st.status === "conflict" && st.conflict && <Conflict st={st} onMine={() => void sync?.keepMine()} onTheirs={() => sync?.takeTheirs()} onRestore={(c) => sync?.edit(c)} />}
        {st.restored && st.status !== "conflict" && <p className="mt-2 text-xs text-muted-foreground">이 탭에 남아 있던, 저장되지 않은 수정을 되살렸어요.</p>}
        {st.others.map((o) => <LeftBehind key={o.key} o={o} now={d} onTake={() => sync!.takeOther(o.key)} onDrop={() => sync!.dropOther(o.key)} />)}

        {/* a long title wraps instead of running off under the source pane (one line of text; Enter goes to the body) */}
        <textarea
          ref={titleRef}
          rows={1}
          value={d.title}
          maxLength={200}
          onChange={(e) => sync?.edit({ title: e.target.value.replace(/\s*\n\s*/g, " ") })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              bodyRef.current?.focus();
            }
          }}
          placeholder="제목 없음"
          aria-label="제목"
          className="block w-full resize-none overflow-hidden bg-transparent text-[26px] font-bold leading-tight tracking-tight outline-none [field-sizing:content] [overflow-wrap:anywhere] placeholder:text-muted-foreground/40 sm:text-[30px]"
        />
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {(projectChoices.length > 0 || d.project) && (
            <span className="inline-flex items-center gap-1">
              <span>프로젝트</span>
            <select
            value={d.project ?? ""}
            onChange={(e) => sync?.edit({ project: e.target.value || null })}
            aria-label="프로젝트 (선택)"
            disabled={!projectChoices.length && !d.project}
            title={!projectChoices.length ? "등록한 프로젝트가 없어요" : undefined}
            className="-ml-1 h-7 max-w-[12rem] rounded bg-transparent px-1 text-sm text-foreground hover:bg-accent disabled:opacity-60"
          >
            <option value="">프로젝트 없음</option>
            {projectChoices.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
            </span>
          )}
          {st.note && <span title={new Date(st.note.updatedAt).toLocaleString("ko-KR")}>수정 {ago(st.note.updatedAt, now)}</span>}
          {evidence.length > 0 && <span>근거 {evidence.length}개</span>}
        </div>
        {sync && <NoteBody onOpenNote={onOpenNote} body={d.body} sync={sync} input={bodyRef} onSearch={onSearch} onOpenEvidence={onOpenEvidence} preview={preview} />}
        {!st.note?.mcp && st.note && (
          <p className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            키·토큰으로 보이는 내용이 있어 Claude(MCP)는 이 메모를 찾거나 읽지 않아요.
          </p>
        )}

        <div className="mt-8 space-y-5 border-t border-border pt-5">
          {!panel && evidence.length > 0 && <EvidencePanel items={evidence} onOpen={onOpenEvidence} onFind={onFindSentence} onMap={onMap && (() => onMap(id))}
            onRelink={(oldHref, now) => { const body = sync?.state.draft?.body; if (sync && body !== undefined) { sync.edit({ body: relinkEvidence(body, oldHref, now) }); void sync.flush(); } }} />}
          <details className="group">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
              <ChevronRight size={14} className="group-open:rotate-90" aria-hidden="true" />
              <Keyboard size={16} aria-hidden="true" />
              단축키
            </summary>
            <dl className="mt-3 grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2 pl-5 text-sm" aria-label="메모 단축키">
              <ShortcutEntries />
            </dl>
          </details>
        </div>
      </div>
    </div>
  );
}

function Conflict({ st, onMine, onTheirs, onRestore }: { st: SyncState; onMine: () => void; onTheirs: () => void; onRestore: (c: NoteContent) => void }) {
  const c = st.conflict!;
  const [open, setOpen] = useState(false);
  const mine = st.draft;
  const diff = useMemo(() => (open && mine ? bodyDiff(mine.body, c.body) : null), [open, mine, c.body]);
  return (
    <div role="alert" className="mt-3 rounded-lg border border-hl/70 bg-hl/10 p-3 text-sm">
      <p className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {st.restored ? "이 탭에 저장되지 않은 수정이 남아 있었는데, 그사이 다른 곳에서 메모가 바뀌었어요." : "다른 탭이나 기기에서 이 메모가 먼저 바뀌었어요."} 화면의 글은 아직 저장하지 않았어요. 어느 쪽을 남길지 골라 주세요.
        </span>
      </p>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="mt-2 h-8 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent">
        {open ? "비교 접기" : `다른 곳의 내용과 비교 · ${ago(c.updatedAt)}`}
      </button>
      {open && (
        <div className="mt-1 text-xs">
          <p className="mb-1 text-muted-foreground">
            <span className="text-bad">− 화면에만 있는 줄</span> · <span className="text-ok">+ 다른 곳에만 있는 줄</span>
            {mine && c.title !== mine.title && <> · 다른 곳의 제목 ‘{noteTitle(c.title)}’</>}
          </p>
          <DiffBlock diff={diff} fallback={c.body} />
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={onMine} className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">
          화면의 내용으로 저장
        </button>
        <button onClick={() => {
          // no browser dialog: the screen's text can be brought back for a moment instead
          const keep = mine ? { ...mine } : null;
          onTheirs();
          toast("다른 곳의 내용으로 바꿨어요", keep ? { label: "실행 취소", run: () => onRestore(keep) } : undefined);
        }} className="h-8 rounded-md border border-border bg-background px-3 text-xs">
          다른 곳의 내용으로 바꾸기
        </button>
      </div>
    </div>
  );
}

type EvidenceState = { kind: "same" } | { kind: "moved"; now: EvidenceRef & { page: number | null; line: number }; where: string } | { kind: "gone" } | { kind: "unknown"; why: string };
/** each citation checked against the original as it is today; moved ones can be re-pointed in one click */
function useEvidenceStates(items: ReturnType<typeof findEvidence>) {
  const [states, setStates] = useState<Record<string, EvidenceState>>({});
  const key = items.map((e) => e.href).join("\n");
  useEffect(() => {
    let live = true;
    const texts = new Map<string, Promise<{ text: string | null; revision: string }>>();
    for (const e of items) {
      if (!texts.has(e.itemId)) texts.set(e.itemId, locateApi.text(e.itemId));
      texts.get(e.itemId)!.then(({ text, revision }) => {
        const c = checkEvidence(text, revision, e);
        const st: EvidenceState = c.status === "same" || (c.status === "found" && c.samePlace) ? { kind: "same" }
          : c.status === "found" ? { kind: "moved", now: { itemId: e.itemId, start: c.hit.start, end: c.hit.end, revision, quote: c.hit.quote, page: c.hit.page ?? null, line: c.hit.line }, where: c.hit.page ? `${c.hit.page}쪽` : `${c.hit.line}줄` }
          : c.status === "gone" ? { kind: "gone" } : { kind: "unknown", why: "원문 글자를 읽을 수 없어요" };
        if (live) setStates((s) => ({ ...s, [e.href]: st }));
      }, () => live && setStates((s) => ({ ...s, [e.href]: { kind: "unknown", why: "원문을 열 수 없어요" } })));
    }
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return states;
}

function EvidencePanel({ items, onOpen, onRelink, onFind, onMap }: { items: ReturnType<typeof findEvidence>; onOpen: (e: EvidenceRef) => void; onRelink: (oldHref: string, now: EvidenceRef & { page: number | null; line: number }) => void; onFind?: (text: string) => void; onMap?: () => void }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const states = useEvidenceStates(items);
  const broken = items.filter((e) => states[e.href]?.kind === "moved" || states[e.href]?.kind === "gone").length;
  return (
    <section aria-label="근거" className="min-w-0">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Link2 className="h-4 w-4 text-muted-foreground" />
        근거 <span className="font-normal text-muted-foreground">{items.length}</span>
        {broken > 0 && <span className="ml-auto rounded bg-hl/30 px-1.5 py-0.5 text-xs font-medium">확인 필요 {broken}</span>}
        {onMap && <button type="button" onClick={onMap} title="이 메모에서 시작해 인용한 원문과 이어진 자료를 3D 지도에서 보기" className={`${broken > 0 ? "" : "ml-auto"} rounded px-1.5 py-0.5 text-xs font-normal text-muted-foreground hover:bg-accent hover:text-foreground`}>주변 자료 탐색</button>}
      </h2>
      {!items.length && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          검색 결과나 문장 찾기에서 원문을 열고 위치를 고른 뒤 ‘메모에 붙이기’를 누르면, 인용문과 원문 링크가 본문 끝에 붙고 여기에 모여요.
        </p>
      )}
      <ul className="mt-2 space-y-2">
        {items.map((e) => (
          <li key={e.href} className="rounded-lg border border-border bg-card">
            <button onClick={() => onOpen(e)} className="group block w-full rounded-t-lg p-3 pb-2 text-left hover:bg-accent/50">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <FileSearch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{e.label}</span>
                <span className="shrink-0 text-xs font-normal text-muted-foreground group-hover:text-foreground">원문 열기</span>
              </div>
              {e.quote && <p className="mt-1.5 line-clamp-2 border-l-2 border-hl pl-2 text-sm leading-5 text-muted-foreground">{e.quote.replace(/\s+/g, " ")}</p>}
            </button>
            {(() => {
              const st = states[e.href];
              if (!st || st.kind === "same") return null;
              return (
                <div role="status" className="mx-3 mb-2 flex flex-wrap items-center gap-2 rounded-md bg-hl/15 px-2.5 py-1.5 text-xs">
                  {st.kind === "moved" && <><span className="flex-1">원문이 바뀌어 인용한 문장이 {st.where}로 옮겨졌어요</span>
                    <button type="button" className="rounded border border-border bg-background px-2 py-1 font-medium hover:bg-accent" onClick={() => onRelink(e.href, st.now)}>링크 고치기</button></>}
                  {st.kind === "gone" && <><span className="flex-1">인용한 문장이 지금 원문에 없어요</span>
                    {onFind && e.quote && <button type="button" className="rounded border border-border bg-background px-2 py-1 font-medium hover:bg-accent" onClick={() => onFind(e.quote!.replace(/\s+/g, " ").slice(0, 120))}>문장으로 다시 찾기</button>}</>}
                  {st.kind === "unknown" && <span>{st.why}</span>}
                </div>
              );
            })()}
            <div className="flex items-center justify-between gap-2 px-3 pb-2">
              <span className="font-mono text-xs text-muted-foreground">본문 {e.line}줄</span>
              <button type="button" aria-expanded={expanded === e.href} className="-mr-2 min-h-8 rounded px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => setExpanded(current => current === e.href ? null : e.href)}>
                {expanded === e.href ? "문맥 접기" : "문맥 보기"}
              </button>
            </div>
            {expanded === e.href && <div className="px-3 pb-3"><CitationContext citation={e}/></div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** the memo's quotes and what they point to, for the panel beside the memo */
export function NoteLinks({ id, onOpenEvidence, onFindSentence, onMap, onOpenItem, onOpenNote }: { id: string; onOpenEvidence: (e: EvidenceRef) => void; onFindSentence?: (text: string) => void; onMap?: (noteId: string) => void; onOpenItem: (id: string) => void; onOpenNote: (id: string) => void }) {
  const [st, sync] = useNoteSync(id);
  const body = st.draft?.body;
  const evidence = useMemo(() => (body !== undefined ? findEvidence(body, location.origin) : []), [body]);
  if (body === undefined) return <p role="status" className="rf-quiet p-5">불러오는 중…</p>;
  return <div className="space-y-5 p-5">
    <NoteGraph noteId={id} cited={evidence.map((e) => e.itemId)} onOpenItem={onOpenItem} onOpenNote={onOpenNote} />
    {!evidence.length && <p className="rf-quiet">아직 인용한 원문이 없어요. 본문에서 / 를 눌러 "자료 인용"을 골라 보세요.</p>}
    {evidence.length > 0 && <EvidencePanel items={evidence} onOpen={onOpenEvidence} onFind={onFindSentence} onMap={onMap && (() => onMap(id))}
      onRelink={(oldHref, now) => { const b = sync?.state.draft?.body; if (sync && b !== undefined) { sync.edit({ body: relinkEvidence(b, oldHref, now) }); void sync.flush(); } }} />}
  </div>;
}

/** what Claude read of this memo (MCP), for the panel beside the memo */
export function NoteReads({ id }: { id: string }) {
  const [st] = useNoteSync(id);
  return <div className="p-5"><ReadsPanel id={id} title={noteTitle(st.draft?.title ?? "")} /></div>;
}

function ReadsPanel({ id, title }: { id: string; title: string }) {
  const [reads, setReads] = useState<NoteRead[] | null>(null);
  const [view, setView] = useState<LinesView | null>(null);
  useEffect(() => {
    let stop = false;
    const tick = () =>
      notesApi.reads(id).then(
        (r) => !stop && setReads(r),
        () => !stop && setReads((x) => x ?? []),
      );
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [id]);
  return (
    <section aria-label="Claude가 읽은 기록" className="min-w-0">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <History className="h-4 w-4 text-muted-foreground" />
        Claude가 읽은 줄 <span className="font-normal text-muted-foreground">{reads?.length ?? ""}</span>
      </h2>
      {reads && !reads.length && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Claude Code가 refind-docs MCP로 이 메모를 읽으면 언제, 어느 줄을 읽었는지가 여기에 나타나요. 질문과 검색어는 기록하지 않아요.
        </p>
      )}
      {!!reads?.length && (
        <ul className="mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {reads.slice(0, 20).map((e) => (
            <LogRow key={e.id} e={e} onOpen={() => setView({ docId: id, from: e.from, to: e.to, title: `메모 · ${title}`, entry: e })} />
          ))}
        </ul>
      )}
      {view && <Lines v={view} onClose={() => setView(null)} />}
    </section>
  );
}

/** Home: write a note right away, or reopen a recent one. */
/** Notes matching the header search, shown above the other results. */
export function NoteHits({ q, onOpen, onCount }: { q: string; onOpen: (id: string) => void; onCount?: (n: number) => void }) {
  const { list, err, reload } = useNoteList(q, null, 5);
  const n = list?.length ?? 0;
  useEffect(() => onCount?.(n), [n, onCount]);
  if (err && !list?.length) return <LoadFailed what="메모 검색 결과를" err={err} onRetry={reload}/>;
  if (!list?.length) return null;
  return (
    <section aria-label="메모 검색 결과" className="mt-8">
      <h2 className="border-b border-border pb-2 text-sm font-semibold text-muted-foreground">메모 {list.length}</h2>
      <ul className="-mx-2 sm:-mx-3">
        {list.map((n) => (
          <li key={n.id}>
            <button onClick={() => onOpen(n.id)} className="flex w-full min-w-0 items-center gap-3 rounded px-2 py-2 text-left hover:bg-accent sm:px-3">
              <NotebookPen className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base">{n.title.trim() || n.snippet?.text.trim() || noteTitle(n.title)}</span>
                {n.title.trim() && n.snippet && <span className="block truncate text-sm text-muted-foreground">{n.snippet.text}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
