// Web API for project Markdown and the MCP read log. Read-only: registering folders is done with `npm run project`.
//   GET /api/projects                    registered projects (names only) or the empty state
//   GET /api/projects/:name/docs         document cards (first description, headings, open to-dos)
//   GET /api/docs/:docId/lines?from&to   current lines of a document (same limits as MCP)
//   GET /api/mcp/log?limit&project       MCP reads, each with the document's current revision
//   GET /api/docs/search?q               project documents whose path or lines hold every word (for Ctrl K)
//   (note ids "n…" work in /api/docs/:docId/lines and appear in /api/mcp/log, see notesapi.ts for the rest)
import type { IncomingMessage, ServerResponse } from "node:http";
import { isNoteId } from "../shared/notes.ts";
import { PROJECT_NAME_RE, type LinesResponse, type LogEntry, type LogView, type ProjectDocs, type ProjectsResponse } from "../shared/projects.ts";
import type { AccessLog } from "./mcplog.ts";
import type { NoteStore } from "./notes.ts";
import { ProjectError, type DocIndex } from "./projects.ts";

const json = (res: ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};
/** strict whole number from a query string ("12", not "12abc" or "1e3") */
const num = (s: string | null) => (s !== null && /^\d{1,9}$/.test(s) ? Number(s) : NaN);

export const notePath = (title: string) => `메모 · ${title}`;

/** Each logged read next to the document's current revision (files and notes). */
export async function logViews(entries: LogEntry[], index: DocIndex, notes: NoteStore | null): Promise<LogView[]> {
  const ids = [...new Set(entries.map((e) => e.docId))];
  const files = await index.revisions(ids.filter((id) => !isNoteId(id)));
  const ns = notes ? notes.revisions(ids.filter(isNoteId)) : new Map();
  return entries.map((e): LogView => {
    if (isNoteId(e.docId)) {
      const n = ns.get(e.docId);
      return { ...e, kind: "note", path: n ? notePath(n.title) : null, currentRevision: n?.revision ?? null };
    }
    return { ...e, path: files.get(e.docId)?.path ?? null, currentRevision: files.get(e.docId)?.revision ?? null };
  });
}

export function projectRoutes(index: DocIndex, log: AccessLog, notes: NoteStore | null = null) {
  async function route(req: IncomingMessage, res: ServerResponse, u: URL): Promise<unknown> {
    const p = u.pathname;
    if (req.method !== "GET") return undefined;
    if (p === "/api/projects") {
      try {
        const ps = await index.projects();
        const out: ProjectsResponse = { configured: ps.length > 0, projects: ps.map((x) => x.info), error: null };
        return out;
      } catch (e) {
        return { configured: false, projects: [], error: (e as Error).message } satisfies ProjectsResponse;
      }
    }
    let m = p.match(/^\/api\/projects\/([^/]+)\/docs$/);
    if (m) {
      let name: string;
      try {
        name = decodeURIComponent(m[1]);
      } catch {
        throw new ProjectError(400, "프로젝트 이름이 잘못됐어요");
      }
      if (!PROJECT_NAME_RE.test(name)) throw new ProjectError(400, "프로젝트 이름이 잘못됐어요");
      const r = await index.cards(name);
      return { project: name, ...r } satisfies ProjectDocs;
    }
    m = p.match(/^\/api\/docs\/([^/]+)\/lines$/);
    if (m && isNoteId(m[1])) {
      if (!notes) throw new ProjectError(404, "없는 메모예요");
      const r = notes.lines(m[1], num(u.searchParams.get("from")), num(u.searchParams.get("to")));
      if (r.status !== "ok") throw new ProjectError(500, "unexpected");
      const { status: _s, kind: _k, title, project, ...rest } = r;
      return { ...rest, project: project ?? "", path: notePath(title) } satisfies LinesResponse;
    }
    if (m) {
      const r = await index.lines(m[1], num(u.searchParams.get("from")), num(u.searchParams.get("to")));
      if (r.status !== "ok") throw new ProjectError(500, "unexpected");
      const { status: _s, ...rest } = r;
      return rest satisfies LinesResponse;
    }
    if (p === "/api/docs/search") {
      const q = (u.searchParams.get("q") || "").slice(0, 200);
      const hits = q.trim() ? await index.search(q, { limit: 5 }) : [];
      return { docs: hits.map((h) => ({ docId: h.docId, project: h.project, path: h.path, title: h.title, match: h.matches[0] ?? null, from: h.suggestedRange.from, to: h.suggestedRange.to })) };
    }
    if (p === "/api/mcp/log") {
      const limit = num(u.searchParams.get("limit"));
      const project = u.searchParams.get("project") || undefined;
      if (project !== undefined && !PROJECT_NAME_RE.test(project)) throw new ProjectError(400, "프로젝트 이름이 잘못됐어요");
      const entries = log.list({ limit: Number.isNaN(limit) ? 100 : limit, project });
      return logViews(entries, index, notes);
    }
    return undefined;
  }

  /** true when the request was one of these routes (answered here, errors included) */
  return async (req: IncomingMessage, res: ServerResponse, u: URL): Promise<boolean> => {
    if (!/^\/api\/(projects|docs|mcp)(\/|$)/.test(u.pathname)) return false;
    try {
      const body = await route(req, res, u);
      if (body === undefined) json(res, 404, { error: "없는 주소" });
      else json(res, 200, body);
    } catch (e) {
      if (e instanceof ProjectError) json(res, e.status, { error: e.message });
      else {
        console.error("projects", e);
        json(res, 500, { error: "서버 오류" });
      }
    }
    return true;
  };
}
