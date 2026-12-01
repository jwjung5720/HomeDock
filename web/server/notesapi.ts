// Web API for notes written in ReFind. Only rows of the notes table are written; nothing else is.
//   GET    /api/notes?q&project&limit      recent notes, or notes whose title/body hold every word of q
//   POST   /api/notes                      new note {title?, body?, project?}
//   GET    /api/notes/:id                  one note
//   PUT    /api/notes/:id                  {title, body, project, baseVersion} → note, or 409 {current} if it changed since
//   DELETE /api/notes/:id                  to the trash (30 days); ?forever=1 on a note in the trash removes it for good
//   POST   /api/notes/:id/restore          back from the trash
//   GET    /api/notes/citing?item=ID       memos citing that source, with the writer's paragraph for each citation
//   GET    /api/notes/trash                notes in the trash
//   GET    /api/notes/:id/reads            MCP reads of this note, each with its state and whether the read body is kept
//   GET    /api/notes/:id/snapshot?rev&from&to   lines of the body Claude read at that revision
//   GET    /api/notes/:id/versions         earlier versions kept to go back to (no text), newest first
//   POST   /api/notes/:id/versions         keep the note as it is now as a version (before another tab's text replaces it)
//   GET    /api/notes/:id/versions/:vid    one of them with its title and body
//   POST   /api/notes/:id/versions/:vid/restore  {baseVersion} → {note, undo} (what it replaced is kept as version `undo`), 409 {current}
//   GET    /api/notes/:id/nas              NAS roots it can be saved to, and where it already is
//   POST   /api/notes/:id/nas              {root, format: "txt"|"md"} → saved into "<root>/ReFind 메모/" (the only NAS write)
// Writes need a JSON body and are refused from other sites (Sec-Fetch-Site), so a web page can't post here.
import type { IncomingMessage, ServerResponse } from "node:http";
import { isNoteId, NOTE_BODY_MAX_BYTES, type Note, type NoteConflict, type NoteList, type NoteRead } from "../shared/notes.ts";
import { PROJECT_NAME_RE } from "../shared/projects.ts";
import type { AccessLog } from "./mcplog.ts";
import { checkContent, type NoteStore } from "./notes.ts";
import { logViews } from "./projectsapi.ts";
import { ProjectError, type DocIndex } from "./projects.ts";
import { NasSaveError, type NasSaver } from "./nasSave.ts";

const json = (res: ServerResponse, code: number, body: unknown) => {
  if (code === 204) {
    res.writeHead(204, { "cache-control": "no-store" });
    return res.end();
  }
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};
const num = (s: string | null) => (s !== null && /^\d{1,9}$/.test(s) ? Number(s) : NaN);

async function readJson(req: IncomingMessage): Promise<any> {
  const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new ProjectError(415, "JSON으로 보내 주세요");
  const parts: Buffer[] = [];
  let n = 0;
  // a body of 1 MB of text, escaped as JSON, plus the title
  for await (const ch of req) {
    n += ch.length;
    if (n > NOTE_BODY_MAX_BYTES * 2 + 16_384) throw new ProjectError(413, "본문이 1 MB를 넘어요. 나눠서 써 주세요");
    parts.push(ch);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
  } catch {
    throw new ProjectError(400, "요청 형식이 잘못됐어요");
  }
}

/** Refuse writes another site's page could send through the browser. */
function sameSite(req: IncomingMessage) {
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") throw new ProjectError(403, "다른 사이트에서 보낸 요청은 받지 않아요");
}

export function noteRoutes(notes: NoteStore, log: AccessLog, index: DocIndex, saver?: NasSaver, onSaved?: (n: Note) => number) {
  /** after a memo is written: its dated lines go to the calendar; the client is told how many were added */
  const saved = (res: ServerResponse, n: Note) => { try { const k = onSaved?.(n) ?? 0; if (k) res.setHeader("x-refind-calendar", String(k)); } catch { /* the memo is saved either way */ } };
  /** A note may name a project only if that project is registered now. */
  async function checkProject(p: string | null | undefined) {
    if (p === null || p === undefined) return;
    const cfg = await index.config();
    if (!cfg.projects.some((x) => x.name === p)) throw new ProjectError(400, "등록하지 않은 프로젝트예요");
  }

  async function route(req: IncomingMessage, res: ServerResponse, u: URL): Promise<boolean> {
    const p = u.pathname;
    const method = req.method || "GET";
    if (p === "/api/notes/folders" && method === "GET") {
      json(res, 200, {folders:notes.folders()});
      return true;
    }
    if (p === "/api/notes/folders" && method === "POST") {
      sameSite(req);
      json(res, 201, notes.createFolder((await readJson(req))?.name));
      return true;
    }
    const folder = p.match(/^\/api\/notes\/folders\/(f[0-9a-f]{20})$/);
    if (folder && (method === "PUT" || method === "DELETE")) {
      sameSite(req);
      if (method === "PUT") json(res, 200, notes.renameFolder(folder[1],(await readJson(req))?.name));
      else { notes.deleteFolder(folder[1]); json(res, 200, {ok:true}); }
      return true;
    }
    const move = p.match(/^\/api\/notes\/(n[0-9a-f]{20})\/folder$/);
    if (move && method === "PUT") {
      sameSite(req);
      const input = await readJson(req);
      if (!input || !Object.hasOwn(input, "folderId")) throw new ProjectError(400, "메모를 옮길 폴더를 골라 주세요");
      notes.moveToFolder(move[1], input.folderId);
      json(res, 200, {ok:true});
      return true;
    }
    if (p === "/api/notes") {
      if (method === "GET") {
        const project = u.searchParams.get("project") || null;
        if (project !== null && !PROJECT_NAME_RE.test(project)) throw new ProjectError(400, "프로젝트 이름이 잘못됐어요");
        const limit = num(u.searchParams.get("limit"));
        const q = (u.searchParams.get("q") || "").slice(0, 200);
        json(res, 200, { notes: notes.list({ q, project, limit: Number.isNaN(limit) ? 100 : limit }) } satisfies NoteList);
        return true;
      }
      if (method === "POST") {
        sameSite(req);
        const x = await readJson(req);
        const c = checkContent(x, true);
        await checkProject(c.project);
        const made = notes.create(c,new Date(),x?.folderId);
        saved(res, made);
        json(res, 201, made);
        return true;
      }
      json(res, 405, { error: "지원하지 않는 요청이에요" });
      return true;
    }
    if (p === "/api/notes/citing" && method === "GET") {
      const item = u.searchParams.get("item") || "";
      if (!item || item.length > 100) throw new ProjectError(400, "자료를 골라 주세요");
      json(res, 200, { notes: notes.citing(item) });
      return true;
    }
    if (p === "/api/notes/trash" && method === "GET") {
      json(res, 200, { notes: notes.trash() });
      return true;
    }
    const v = p.match(/^\/api\/notes\/([^/]+)\/versions(?:\/(\d{1,12})(\/restore)?)?$/);
    if (v) {
      if (!isNoteId(v[1])) throw new ProjectError(404, "없는 메모예요");
      const vid = v[2] ? Number(v[2]) : null;
      if (vid === null && method === "POST") {
        sameSite(req);
        await readJson(req);
        if (!notes.keepNow(v[1])) throw new ProjectError(404, "없는 메모예요");
        json(res, 204, null);
        return true;
      }
      if (vid === null && method === "GET") {
        const list = notes.versions(v[1]);
        if (!list) throw new ProjectError(404, "없는 메모예요");
        json(res, 200, { versions: list });
        return true;
      }
      if (vid !== null && !v[3] && method === "GET") {
        const one = notes.version(v[1], vid);
        if (!one) throw new ProjectError(404, notes.get(v[1]) ? "없는 버전이에요" : "없는 메모예요");
        json(res, 200, one);
        return true;
      }
      if (vid !== null && v[3] && method === "POST") {
        sameSite(req);
        const x = await readJson(req);
        const r = notes.restoreVersion(v[1], vid, x.baseVersion);
        if (r.ok) { saved(res, r.note); json(res, 200, { note: r.note, undo: r.undo }); }
        else if (!r.current) throw new ProjectError(404, "없는 메모예요");
        else if (r.missing) throw new ProjectError(404, "없는 버전이에요");
        else json(res, 409, { error: "다른 곳에서 이 메모가 먼저 바뀌었어요", current: r.current } satisfies NoteConflict);
        return true;
      }
      json(res, 405, { error: "지원하지 않는 요청이에요" });
      return true;
    }
    const m = p.match(/^\/api\/notes\/([^/]+)(?:\/(reads|snapshot|nas|restore))?$/);
    if (!m) {
      json(res, 404, { error: "없는 주소" });
      return true;
    }
    // only ids of notes made here; Karakeep ids, NAS ids and project document ids never match
    if (!isNoteId(m[1])) throw new ProjectError(404, "없는 메모예요");
    const id = m[1];
    if (m[2] === "reads" && method === "GET") {
      if (!notes.get(id)) throw new ProjectError(404, "없는 메모예요");
      const views = await logViews(log.list({ docId: id, limit: 100 }), index, notes);
      json(res, 200, views.map((v): NoteRead => ({ ...v, snapshot: v.status === "ok" && notes.hasRead(id, v.revision) })));
      return true;
    }
    if (m[2] === "restore" && method === "POST") {
      sameSite(req);
      if (!notes.restore(id)) throw new ProjectError(404, "휴지통에 없는 메모예요");
      const back = notes.get(id);
      if (back) saved(res, back); // and puts them back when it returns
      json(res, 200, back);
      return true;
    }
    if (m[2] === "nas") {
      const note = notes.get(id);
      if (!note) throw new ProjectError(404, "없는 메모예요");
      if (!saver) throw new ProjectError(404, "NAS가 연결돼 있지 않아요");
      if (method === "GET") {
        json(res, 200, { targets: await saver.targets(id) });
        return true;
      }
      if (method === "POST") {
        sameSite(req);
        const x = await readJson(req);
        if (typeof x.root !== "string" || (x.format !== "txt" && x.format !== "md")) throw new ProjectError(400, "NAS와 파일 형식을 골라 주세요");
        try {
          json(res, 200, await saver.save(note, x.root, x.format));
        } catch (e) {
          if (e instanceof NasSaveError) throw new ProjectError(e.status, e.message);
          throw e;
        }
        return true;
      }
      json(res, 405, { error: "지원하지 않는 요청이에요" });
      return true;
    }
    if (m[2] === "snapshot" && method === "GET") {
      json(res, 200, notes.readLines(id, u.searchParams.get("rev"), num(u.searchParams.get("from")), num(u.searchParams.get("to"))));
      return true;
    }
    if (m[2]) {
      json(res, 405, { error: "지원하지 않는 요청이에요" });
      return true;
    }
    if (method === "GET") {
      const n = notes.get(id);
      if (!n) throw new ProjectError(404, "없는 메모예요");
      json(res, 200, n);
      return true;
    }
    if (method === "PUT") {
      sameSite(req);
      const x = await readJson(req);
      const c = checkContent(x);
      const cur = notes.get(id);
      if (!cur) throw new ProjectError(404, "없는 메모예요");
      // keeping the project a note already has is fine even if it was unregistered since
      if (c.project !== cur.project) await checkProject(c.project);
      const r = notes.update(id, { title: c.title!, body: c.body!, project: c.project ?? null }, x.baseVersion);
      if (r.ok) { saved(res, r.note); json(res, 200, r.note); }
      else json(res, r.current ? 409 : 404, { error: r.current ? "다른 곳에서 이 메모가 먼저 바뀌었어요" : "없는 메모예요", current: r.current } satisfies NoteConflict);
      return true;
    }
    if (method === "DELETE") {
      sameSite(req);
      if (u.searchParams.get("forever") === "1") {
        if (!notes.purge(id)) throw new ProjectError(404, "휴지통에 없는 메모예요");
        saver?.forget(id); // copies already saved on the NAS stay there
      } else {
        const cur = notes.get(id);
        if (!cur || !notes.remove(id)) throw new ProjectError(404, "없는 메모예요");
        saved(res, { ...cur, body: "" }); // a memo in the trash takes its open to-dos off the calendar
      }
      json(res, 204, null);
      return true;
    }
    json(res, 405, { error: "지원하지 않는 요청이에요" });
    return true;
  }

  /** true when the request was one of these routes (answered here, errors included) */
  return async (req: IncomingMessage, res: ServerResponse, u: URL): Promise<boolean> => {
    if (!/^\/api\/notes(\/|$)/.test(u.pathname)) return false;
    try {
      return await route(req, res, u);
    } catch (e) {
      if (e instanceof ProjectError) json(res, e.status, { error: e.message });
      else {
        // never print the request: it may hold note text
        console.error("notes", (e as Error)?.name || "error");
        json(res, 500, { error: "서버 오류" });
      }
      return true;
    }
  };
}
