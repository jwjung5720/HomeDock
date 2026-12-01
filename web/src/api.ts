import type { Note, NoteConflict, NoteContent, NoteFolder, NoteList, NoteRead, NoteVersionInfo, SnapshotLines } from "../shared/notes.ts";
import type { CitingParagraph } from "../shared/citing.ts";
import type { CheckItem, CheckResult, SupportResult } from "../shared/support.ts";
import type { LinesResponse, LogView, ProjectDocs, ProjectsResponse } from "../shared/projects.ts";
import type { AiSummary, DayItem, MapData, MarkChange, Related, SimilarEvidence, AskResult, FolderView, LocateResponse, SavedMark, Health, Item, ItemDetail, Job, LibraryEntry, NasStatus, OpenedItem, Suggestion, Todo } from "../shared/types.ts";

async function j<T>(r: Response): Promise<T> {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((data as any).error || `오류 ${r.status}`), { status: r.status });
  return data as T;
}

export const api = {
  health: () => fetch("/api/health").then((r) => j<Health>(r)),
  items: (q: string, signal?:AbortSignal) => fetch("/api/items?q=" + encodeURIComponent(q), {signal}).then((r) => j<Item[]>(r)),
  /** the whole library (metadata only) for the 자료함 screen; fresh skips the server's short cache */
  libraryAll: (fresh = false, signal?: AbortSignal) => fetch(`/api/library/all${fresh ? "?fresh=1" : ""}`, { signal }).then((r) => j<{ items: LibraryEntry[] }>(r)),
  tagItem: (id: string, change: { add?: string[]; remove?: string[] }) => send("POST", `/api/items/${encodeURIComponent(id)}/tags`, change).then((r) => j<Item>(r)),
  removeItem: (id: string) => send("DELETE", `/api/items/${encodeURIComponent(id)}`).then(ok),
  library: (options: { q: string; kind: string; tag: string; sort: string; cursor: string }, signal?: AbortSignal) =>
    fetch(`/api/library?${new URLSearchParams(options)}`, { signal }).then((r) => j<{ items: Item[]; next: string | null }>(r)),
  updateText: (id: string, text: string, revision: string) =>
    fetch(`/api/text/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, revision }) }).then((r) => j<{ ok: true; revision: string }>(r)),
  item: (id: string, q: string) =>
    fetch(`/api/items/${id}?q=${encodeURIComponent(q)}`).then((r) => j<ItemDetail>(r)),
  jobs: () => fetch("/api/jobs").then((r) => j<Job[]>(r)),
  addFile: (f: File, requestId?:string, comment?:string) =>
    fetch("/api/ingest/file", {
      method: "POST",
      headers: { "content-type": f.type || "application/octet-stream", "x-file-name": encodeURIComponent(f.name), ...(requestId?{"x-capture-id":requestId}:{}), ...(comment?{"x-capture-comment":encodeURIComponent(comment)}:{}) },
      body: f,
    }).then((r) => j<Job>(r)),
  addUrl: (url: string, requestId?:string, comment?:string) =>
    fetch("/api/ingest/url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url, requestId, comment }),
    }).then((r) => j<Job>(r)),
};

/** the server put dated lines of a memo on the calendar: say so once and refresh the to-do lists */
const calendarNote = (r: Response) => {
  const n = Number(r.headers.get("x-refind-calendar") || 0);
  if (n > 0) { dispatchEvent(new CustomEvent("refind:calendar-added", { detail: n })); dispatchEvent(new Event("refind:todos-changed")); }
};
const send = (method: string, url: string, body?: unknown) =>
  fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); // JSON type even without a body: the server refuses other POSTs (see server/guard.ts)
export const captureText = (text:string,title:string,requestId:string,comment:string) => send("POST","/api/ingest/text",{text,title,requestId,comment}).then(j<Job>);
const ok = async (r: Response) => {
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as any).error || `오류 ${r.status}`);
};

export const todosApi = {
  range: (from: string, to: string) => fetch(`/api/todos?from=${from}&to=${to}`).then((r) => j<Todo[]>(r)),
  upcoming: (after: string) => fetch(`/api/todos/upcoming?after=${after}`).then((r) => j<Todo[]>(r)),
  add: (t: { title: string; date: string; time?: string | null; itemId?: string; itemTitle?: string }) => send("POST", "/api/todos", t).then((r) => j<Todo>(r)),
  update: (id: number, p: Partial<Pick<Todo, "title" | "date" | "time" | "done">>) => send("PATCH", `/api/todos/${id}`, p).then((r) => j<Todo>(r)),
  remove: (id: number) => send("DELETE", `/api/todos/${id}`).then(ok),
  before: (id: number) => fetch(`/api/todos/${id}/before`).then((r) => j<OpenedItem[]>(r)),
  suggestions: () => fetch("/api/suggestions").then((r) => j<Suggestion[]>(r)),
  resolve: (id: number, accept: boolean) => send("POST", `/api/suggestions/${id}/${accept ? "accept" : "dismiss"}`).then(ok),
  recent: () => fetch("/api/opens").then((r) => j<OpenedItem[]>(r)),
  opened: (itemId: string, itemTitle: string) => send("POST", "/api/opens", { itemId, itemTitle }).then(ok)
    .then(() => { dispatchEvent(new Event("refind:item-opened")); }).catch(() => {}),
};

export const nasApi = {
  upload: (root: string, dir: string, file: File) =>
    fetch("/api/nas/upload?" + new URLSearchParams({ root, dir }), {
      method: "POST", headers: { "x-file-name": encodeURIComponent(file.name) }, body: file,
    }).then((r) => j<{ ok: true }>(r)),
  search: (q: string, signal?: AbortSignal) => fetch("/api/nas/search?q=" + encodeURIComponent(q), { signal }).then((r) => j<{ items: Item[]; more: boolean }>(r)),
  status: () => fetch("/api/nas/status").then((r) => j<NasStatus>(r)),
  scan: () => send("POST", "/api/nas/scan").then((r) => j<NasStatus>(r)),
  folder: (root: string, dir: string) =>
    fetch(`/api/folders?root=${encodeURIComponent(root)}&dir=${encodeURIComponent(dir)}`).then((r) => j<FolderView & { tree: string[]; writable?: boolean }>(r)),
};

export const askApi = (q: string, generate = false) => (
  generate
    ? fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q }) })
    : fetch("/api/ask?q=" + encodeURIComponent(q))
).then((r) => j<AskResult>(r));

export const supportApi = {
  find: (sentence: string, signal?: AbortSignal) => fetch("/api/support/find", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sentence }), signal }).then((r) => j<SupportResult>(r)),
  check: (items: CheckItem[], signal?: AbortSignal) => fetch("/api/support/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items }), signal }).then((r) => j<CheckResult>(r)),
};

export const locateApi = {
  find: (q: string, cursor: string | null = null, signal?: AbortSignal) =>
    fetch("/api/locate?q=" + encodeURIComponent(q) + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { signal }).then((r) => j<LocateResponse>(r)),
  text: (id: string, signal?: AbortSignal) => fetch(`/api/text/${id}`, { signal }).then((r) => j<{ text: string | null; revision: string }>(r)),
  save: (m: { itemId: string; start: number; end: number; quote: string; prefix: string; suffix: string }) => send("POST", "/api/marks", m).then((r) => j<{ id: number }>(r)),
  marks: (itemId: string) => fetch("/api/marks?itemId=" + encodeURIComponent(itemId)).then((r) => j<SavedMark[]>(r)),
  changes: () => fetch("/api/marks/changes").then((r) => j<MarkChange[]>(r)),
  accept: (id: number, at: { start: number; end: number; revision: string }) => send("POST", `/api/marks/${id}/accept`, at).then((r) => j<SavedMark>(r)),
  forget: (id: number) => send("DELETE", `/api/marks/${id}`).then((r) => j<{ ok: true }>(r)),
};

export const projectsApi = {
  list: () => fetch("/api/projects").then((r) => j<ProjectsResponse>(r)),
  docs: (name: string) => fetch(`/api/projects/${encodeURIComponent(name)}/docs`).then((r) => j<ProjectDocs>(r)),
  lines: (docId: string, from: number, to: number) => fetch(`/api/docs/${encodeURIComponent(docId)}/lines?from=${from}&to=${to}`).then((r) => j<LinesResponse>(r)),
  log: (project?: string) => fetch("/api/mcp/log?limit=100" + (project ? "&project=" + encodeURIComponent(project) : "")).then((r) => j<LogView[]>(r)),
  search: (q: string, signal?: AbortSignal) => fetch("/api/docs/search?q=" + encodeURIComponent(q), { signal }).then((r) => j<{ docs: ProjectHit[] }>(r)),
};
export type ProjectHit = { docId: string; project: string; path: string; title: string; match: { line: number; text: string } | null; from: number; to: number };

/** Thrown for answers that are not a saved note or a conflict (offline, 5xx, …): the save is retried. */
export class SaveError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const noteFoldersApi = {
  list: () => fetch("/api/notes/folders").then((r) => j<{folders:NoteFolder[]}>(r)),
  create: (name: string) => send("POST", "/api/notes/folders", {name}).then((r) => j<NoteFolder>(r)),
  rename: (id: string, name: string) => send("PUT", "/api/notes/folders/"+id, {name}).then((r) => j<NoteFolder>(r)),
  remove: (id: string) => send("DELETE", "/api/notes/folders/"+id).then(ok),
  move: (id: string, folderId: string | null) => send("PUT", "/api/notes/"+id+"/folder", {folderId}).then(ok),
};

export const notesApi = {
  list: (q = "", opts: { project?: string | null; limit?: number; signal?: AbortSignal } = {}) =>
    fetch(`/api/notes?q=${encodeURIComponent(q)}${opts.project ? "&project=" + encodeURIComponent(opts.project) : ""}${opts.limit ? "&limit=" + opts.limit : ""}`, { signal: opts.signal }).then((r) => j<NoteList>(r)),
  // lists of memos refresh on "refind:notes-changed" (a new memo is not a save, so they would not hear of it)
  create: (c: Partial<NoteContent> & {folderId?: string} = {}) => send("POST", "/api/notes", c).then((r) => (calendarNote(r), j<Note>(r))).then((n) => (dispatchEvent(new Event("refind:notes-changed")), n)),
  get: async (id: string): Promise<Note | null> => {
    const r = await fetch(`/api/notes/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (r.status === 404) return null;
    if (!r.ok) throw new SaveError(r.status, ((await r.json().catch(() => ({}))) as any).error || `오류 ${r.status}`);
    return r.json();
  },
  /** ok with the saved note, or the note as it is now when someone else saved first (null: deleted) */
  put: async (id: string, c: NoteContent, baseVersion: number, opts: { keepalive?: boolean } = {}): Promise<{ ok: true; note: Note } | { ok: false; current: Note | null }> => {
    let r: Response;
    try {
      r = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...c, baseVersion }),
        keepalive: opts.keepalive,
      });
    } catch {
      throw new SaveError(0, "서버에 연결하지 못했어요");
    }
    const data = (await r.json().catch(() => ({}))) as any;
    calendarNote(r);
    if (r.ok) return { ok: true, note: data as Note };
    if (r.status === 409) return { ok: false, current: (data as NoteConflict).current };
    if (r.status === 404) return { ok: false, current: null };
    throw new SaveError(r.status, data.error || `오류 ${r.status}`);
  },
  remove: (id: string) => send("DELETE", `/api/notes/${encodeURIComponent(id)}`).then(ok),
  restore: (id: string) => send("POST", `/api/notes/${encodeURIComponent(id)}/restore`, {}).then((r) => j<Note>(r)),
  purge: (id: string) => send("DELETE", `/api/notes/${encodeURIComponent(id)}?forever=1`).then(ok),
  citing: (item: string) => fetch(`/api/notes/citing?item=${encodeURIComponent(item)}`, { cache: "no-store" }).then((r) => j<{ notes: { id: string; title: string; updatedAt: string; cites: CitingParagraph[] }[] }>(r)),
  trash: () => fetch("/api/notes/trash", { cache: "no-store" }).then((r) => j<{ notes: { id: string; title: string; deletedAt: string; snippet: string }[] }>(r)),
  /** NAS roots this note can be saved to (404: no NAS configured) and where it already is */
  nasTargets: (id: string) => fetch(`/api/notes/${encodeURIComponent(id)}/nas`, { cache: "no-store" }).then((r) => (r.status === 404 ? { targets: [] } : j<{ targets: { name: string; saved: { ext: "txt" | "md"; path: string; savedAt: string }[] }[] }>(r))),
  saveToNas: (id: string, root: string, format: "txt" | "md") => send("POST", `/api/notes/${encodeURIComponent(id)}/nas`, { root, format }).then((r) => j<{ path: string; replaced: boolean }>(r)),
  versions: (id: string) => fetch(`/api/notes/${encodeURIComponent(id)}/versions`, { cache: "no-store" }).then((r) => j<{ versions: NoteVersionInfo[] }>(r)),
  version: (id: string, vid: number) => fetch(`/api/notes/${encodeURIComponent(id)}/versions/${vid}`, { cache: "no-store" }).then((r) => j<{ id: number; at: string; title: string; body: string }>(r)),
  keepVersion: (id: string) => send("POST", `/api/notes/${encodeURIComponent(id)}/versions`, {}).then(ok),
  restoreVersion: (id: string, vid: number, baseVersion: number) =>
    send("POST", `/api/notes/${encodeURIComponent(id)}/versions/${vid}/restore`, { baseVersion }).then((r) => j<{ note: Note; undo: number | null }>(r)),
  reads: (id: string) => fetch(`/api/notes/${encodeURIComponent(id)}/reads`).then((r) => j<NoteRead[]>(r)),
  snapshot: (id: string, rev: string, from: number, to: number) =>
    fetch(`/api/notes/${encodeURIComponent(id)}/snapshot?rev=${encodeURIComponent(rev)}&from=${from}&to=${to}`).then((r) => j<SnapshotLines>(r)),
};

export const mapApi = () => fetch("/api/map").then((r) => j<MapData>(r));

export type DayActivity = { notes: { id: string; title: string; snippet: string; created: boolean; updatedAt: string }[]; opened: { itemId: string; itemTitle: string; lastOpened: string; times: number }[] };
export const dayActivityApi = (day: string) => fetch(`/api/day-activity?day=${day}`).then((r) => j<DayActivity>(r));
export const daysApi = (from: string, to: string) => fetch(`/api/days?from=${from}&to=${to}`).then((r) => j<Record<string, DayItem[]>>(r));
export const similarApi = {
  related: (id: string) => fetch(`/api/related/${id}`).then((r) => j<Related[]>(r)),
  evidence: (a: string, b: string) => fetch(`/api/similar?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`).then((r) => j<SimilarEvidence>(r)),
};

/** "AI 요약": GET reads a cached one (ai:false → no AI on the server), POST makes it once */
export type SummaryReply = { ai: boolean; summary: AiSummary | null; reason?: "no-text" | "no-ai" | "empty" };
export const summaryApi = {
  get: (id: string, signal?: AbortSignal) => fetch(`/api/summary/${id}`, { signal }).then((r) => j<SummaryReply>(r)),
  make: (id: string) => send("POST", `/api/summary/${id}`).then((r) => j<SummaryReply>(r)),
};

import type { EvidenceRef } from "../shared/evidence.ts";
import type { ContextResponse, DuplicateCandidate, EvidenceBoard, EvidenceCard, HiddenSource, NamedWorkspace, RevisionInfo, WatchDiff, WatchState, WorkspaceState } from "../shared/workflow.ts";

type WatchReply = WatchState & {revisions:RevisionInfo[]};
const workflowPath = (group:string,id:string) => `/api/${group}/${encodeURIComponent(id)}`;
export const workflowApi = {
  sessions: () => fetch("/api/workspaces").then(j<NamedWorkspace[]>),
  save: (name:string,workspace:WorkspaceState) => send("POST","/api/workspaces",{name,workspace}).then(j<NamedWorkspace>),
  rename: (id:string,name:string) => send("PATCH",workflowPath("workspaces",id),{name}).then(ok),
  removeSession: (id:string) => send("DELETE",workflowPath("workspaces",id)).then(ok),
  boards: () => fetch("/api/evidence-boards").then(j<EvidenceBoard[]>),
  newBoard: (name:string) => send("POST","/api/evidence-boards",{name}).then(j<EvidenceBoard>),
  cards: (id:string) => fetch(workflowPath("evidence-boards",id)+"/cards").then(j<EvidenceCard[]>),
  addCard: (id:string, data:EvidenceRef & {page?:number|null; comment?:string}) =>
    send("POST",workflowPath("evidence-boards",id)+"/cards",data).then(j<EvidenceCard>),
  editCard: (id:string, data:{direction?:-1|1;comment?:string}) => send("PATCH",workflowPath("evidence-cards",id),data).then(ok),
  removeCard: (id:string) => send("DELETE",workflowPath("evidence-cards",id)).then(ok),
  context: (noteId:string,selection:string,signal:AbortSignal,exclude?:string|null) => fetch("/api/work-context",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({noteId,selection,exclude}),signal,
  }).then(j<ContextResponse>),
  hidden: () => fetch("/api/resurface-hidden").then(j<HiddenSource[]>),
  hide: (id:string,forever:boolean) => send("PUT",workflowPath("resurface-hidden",id),{forever}).then(ok),
  unhide: (id:string) => send("DELETE",workflowPath("resurface-hidden",id)).then(ok),
  duplicates: (id:string) => fetch(workflowPath("duplicates",id)).then(j<DuplicateCandidate[]>),
  reviewDuplicate: (id:string,other:string,verdict:DuplicateCandidate["verdict"]) => send("PUT",workflowPath("duplicates",id),{other,verdict}).then(ok),
  watch: (id:string) => fetch(workflowPath("source-watch",id)).then(j<WatchReply>),
  enableWatch: (id:string,enabled:boolean) => send("PUT",workflowPath("source-watch",id),{enabled}).then(j<WatchReply>),
  checkWatch: (id:string) => send("POST",workflowPath("source-watch",id)+"/check").then(j<WatchReply>),
  diff: (id:string,before:string,after:string) => fetch(workflowPath("source-watch",id)+"/diff?"+new URLSearchParams({before,after})).then(j<WatchDiff>),
};
