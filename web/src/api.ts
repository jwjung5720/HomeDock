import type { LinesResponse, LogView, ProjectDocs, ProjectsResponse } from "../shared/projects.ts";
import type { DayItem, MapData, MarkChange, Related, SimilarEvidence, AskResult, FolderView, LocateResponse, SavedMark, Health, Item, ItemDetail, Job, NasStatus, OpenedItem, Suggestion, Todo } from "../shared/types.ts";

async function j<T>(r: Response): Promise<T> {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as any).error || `오류 ${r.status}`);
  return data as T;
}

export const api = {
  health: () => fetch("/api/health").then((r) => j<Health>(r)),
  items: (q: string) => fetch("/api/items?q=" + encodeURIComponent(q)).then((r) => j<Item[]>(r)),
  item: (id: string, q: string) =>
    fetch(`/api/items/${id}?q=${encodeURIComponent(q)}`).then((r) => j<ItemDetail>(r)),
  jobs: () => fetch("/api/jobs").then((r) => j<Job[]>(r)),
  addFile: (f: File) =>
    fetch("/api/ingest/file", {
      method: "POST",
      headers: { "content-type": f.type || "application/octet-stream", "x-file-name": encodeURIComponent(f.name) },
      body: f,
    }).then((r) => j<Job>(r)),
  addUrl: (url: string) =>
    fetch("/api/ingest/url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    }).then((r) => j<Job>(r)),
};

const send = (method: string, url: string, body?: unknown) =>
  fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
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
  opened: (itemId: string, itemTitle: string) => send("POST", "/api/opens", { itemId, itemTitle }).then(ok, () => {}),
};

export const nasApi = {
  status: () => fetch("/api/nas/status").then((r) => j<NasStatus>(r)),
  scan: () => send("POST", "/api/nas/scan").then((r) => j<NasStatus>(r)),
  folder: (root: string, dir: string) =>
    fetch(`/api/folders?root=${encodeURIComponent(root)}&dir=${encodeURIComponent(dir)}`).then((r) => j<FolderView & { tree: string[] }>(r)),
};

export const askApi = (q: string) => fetch("/api/ask?q=" + encodeURIComponent(q)).then((r) => j<AskResult>(r));

export const locateApi = {
  find: (q: string, cursor: string | null = null, signal?: AbortSignal) =>
    fetch("/api/locate?q=" + encodeURIComponent(q) + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { signal }).then((r) => j<LocateResponse>(r)),
  text: (id: string) => fetch(`/api/text/${id}`).then((r) => j<{ text: string | null; revision: string }>(r)),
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
};

export const mapApi = () => fetch("/api/map").then((r) => j<MapData>(r));

export const daysApi = (from: string, to: string) => fetch(`/api/days?from=${from}&to=${to}`).then((r) => j<Record<string, DayItem[]>>(r));
export const similarApi = {
  related: (id: string) => fetch(`/api/related/${id}`).then((r) => j<Related[]>(r)),
  evidence: (a: string, b: string) => fetch(`/api/similar?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`).then((r) => j<SimilarEvidence>(r)),
};
