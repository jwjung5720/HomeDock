// Model Context Protocol over stdio, tools only: JSON-RPC 2.0, one message per line.
// Uses Node built-ins and implements only the methods for the two local tools.
// Two tools: search_docs (find documents and line numbers) and read_lines (read a checked range).
// Documents are project Markdown files ("d…" ids) and notes written in ReFind ("n…" ids, kind "note").
import { isNoteId } from "../shared/notes.ts";
import { MAX_SPAN, REVISION_RE } from "../shared/projects.ts";
import type { AccessLog } from "./mcplog.ts";
import type { NoteStore } from "./notes.ts";
import { ProjectError, type DocIndex } from "./projects.ts";

export const SERVER_INFO = { name: "refind-docs", title: "ReFind project Markdown and notes", version: "0.2.0" };
/** Newest first. A client asking for one of these gets it back; anything else gets the first. */
export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Read-only access to the Markdown documents of projects the user registered in ReFind, and to the notes the user wrote in ReFind. " +
  "Call search_docs first, then read_lines with the docId and revision it returned, asking only for the lines you need " +
  `(at most ${MAX_SPAN} per call). If read_lines answers status "stale", the file or note changed since your search: ` +
  "search again and use the new revision and line numbers. Each read (time, document id, revision, line range) is shown to the user in ReFind.";

export const TOOLS = [
  {
    name: "search_docs",
    title: "Search project Markdown and notes",
    description:
      "Search the Markdown documents of the registered ReFind projects and the notes written in ReFind by words (case-insensitive substring match on paths or note titles and lines, all words optional, documents with more words rank first). " +
      "Returns docId, revision, path, title, line count, up to 5 matching lines with line numbers, and a suggested range for read_lines. " +
      'Notes come with kind "note", their title and project (or null) instead of a path; their lines are the note body (the title is not a line).',
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 200, description: "Words to look for, separated by spaces." },
        project: { type: "string", description: "Limit to one registered project name (notes assigned to that project are included)." },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 8, description: "Most documents to return." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "read_lines",
    title: "Read lines of a document",
    description:
      `Read lines from..to (1-based, inclusive, at most ${MAX_SPAN} lines) of a document found with search_docs. ` +
      "Pass the revision from search_docs: if the file or note changed since, the answer is status \"stale\" with no lines, and you should search again. " +
      "Lines are returned exactly as in the file or note body (terminators removed); very long lines are cut and flagged.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string", pattern: "^[dn][0-9a-f]{20}$", description: "docId from search_docs." },
        revision: { type: "string", pattern: "^[0-9a-f]{16}$", description: "revision from search_docs." },
        from: { type: "integer", minimum: 1 },
        to: { type: "integer", minimum: 1 },
      },
      required: ["docId", "revision", "from", "to"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
] as const;

type Json = Record<string, any>;
interface Request {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Json;
}
const rpcError = (id: Request["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const result = (id: Request["id"], r: Json) => ({ jsonrpc: "2.0", id, result: r });
const text = (x: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(x, null, 1) }], ...(isError ? { isError: true } : {}) });

class ArgError extends Error {}
function checkArgs(args: unknown, allowed: string[]): Json {
  if (args === undefined) return {};
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new ArgError("arguments must be an object");
  for (const k of Object.keys(args)) if (!allowed.includes(k)) throw new ArgError(`unknown argument: ${k}`);
  return args as Json;
}

/** `notes` is asked on every call: the notes file may appear (first note written) while the server runs. */
export function createMcp(index: DocIndex, log: AccessLog, notes: () => NoteStore | null = () => null) {
  async function searchDocs(args: Json) {
    const a = checkArgs(args, ["query", "project", "limit"]);
    if (typeof a.query !== "string" || !a.query.trim() || a.query.length > 200) throw new ArgError("query: 1-200 characters");
    if (a.project !== undefined && typeof a.project !== "string") throw new ArgError("project must be a string");
    if (a.limit !== undefined && (!Number.isSafeInteger(a.limit) || a.limit < 1 || a.limit > 20)) throw new ArgError("limit: whole number 1-20");
    const limit = a.limit ?? 8;
    const docs = await index.searchScored(a.query, { project: a.project });
    const noteHits = notes()?.search(a.query, { project: a.project }) ?? [];
    // one ranking for both; on a tie project files first (as before), then by path / title
    const results = [...docs.map((h) => ({ h, s: h.score, k: 0, name: h.path })), ...noteHits.map((h) => ({ h, s: h.score, k: 1, name: h.title }))]
      .sort((x, y) => y.s - x.s || x.k - y.k || x.name.localeCompare(y.name))
      .slice(0, limit)
      .map(({ h }) => {
        const { score: _s, ...rest } = h;
        return rest;
      });
    return text({
      results,
      next: results.length
        ? `Call read_lines with docId, revision, from and to (at most ${MAX_SPAN} lines) for the lines you need.`
        : "No document matched. Try other words.",
    });
  }

  async function readLines(args: Json) {
    const a = checkArgs(args, ["docId", "revision", "from", "to"]);
    for (const k of ["docId", "revision", "from", "to"]) if (a[k] === undefined) throw new ArgError(`missing argument: ${k}`);
    if (typeof a.revision !== "string" || !REVISION_RE.test(a.revision)) throw new ArgError("revision must be the 16-hex revision from search_docs");
    if (!Number.isSafeInteger(a.from) || !Number.isSafeInteger(a.to) || a.from < 1 || a.to < a.from) throw new ArgError("from and to: whole numbers, 1 <= from <= to");
    if (isNoteId(a.docId)) return readNote(a);
    const r = await index.lines(a.docId, a.from, a.to, a.revision);
    if (r.status === "stale") {
      // the requested range, capped like a real read would be
      log.add({ project: r.project, docId: r.docId, revision: r.requestedRevision, staleAgainst: r.currentRevision, from: a.from, to: Math.min(a.to, a.from + MAX_SPAN - 1), status: "stale" });
      return text(
        {
          status: "stale",
          docId: r.docId,
          path: r.path,
          requestedRevision: r.requestedRevision,
          currentRevision: r.currentRevision,
          message: "The document changed after your search, so these line numbers may point at different text now. No lines were returned. Run search_docs again and read with the new revision.",
        },
        true,
      );
    }
    log.add({ project: r.project, docId: r.docId, revision: r.revision, staleAgainst: null, from: r.from, to: r.to, status: "ok" });
    return text(r);
  }

  /** read_lines for a note: same answers and log entries as for a file; the read revision's body is kept with the note. */
  function readNote(a: Json) {
    const store = notes();
    if (!store) throw new ProjectError(404, "unknown docId: the note does not exist (any more). Search again.");
    const r = store.lines(a.docId, a.from, a.to, a.revision);
    if (r.status === "stale") {
      log.add({ project: r.project ?? "", docId: r.docId, revision: r.requestedRevision, staleAgainst: r.currentRevision, from: a.from, to: Math.min(a.to, a.from + MAX_SPAN - 1), status: "stale" });
      return text(
        {
          status: "stale",
          kind: "note",
          docId: r.docId,
          title: r.title,
          requestedRevision: r.requestedRevision,
          currentRevision: r.currentRevision,
          message: "The note was edited after your search, so these line numbers may point at different text now. No lines were returned. Run search_docs again and read with the new revision.",
        },
        true,
      );
    }
    log.add({ project: r.project ?? "", docId: r.docId, revision: r.revision, staleAgainst: null, from: r.from, to: r.to, status: "ok" });
    store.keepRead(r.docId, r.revision);
    return text(r);
  }

  /** Handle one parsed message. Returns the response, or null for notifications. */
  async function handle(msg: unknown): Promise<Json | null> {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return rpcError(null, -32600, "Invalid Request");
    const m = msg as Request;
    const isRequest = "id" in m && (typeof m.id === "string" || typeof m.id === "number");
    if (m.jsonrpc === "2.0" && !("method" in m) && ("result" in m || "error" in m)) return null; // a client's answer; this server sends no requests
    if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError(isRequest ? m.id : null, -32600, "Invalid Request");
    if (!isRequest) return null; // notifications (initialized, cancelled, …) need no answer
    const id = m.id;
    switch (m.method) {
      case "initialize": {
        const asked = m.params?.protocolVersion;
        const protocolVersion = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
        return result(id, { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case "ping":
        return result(id, {});
      case "tools/list":
        return result(id, { tools: TOOLS });
      case "tools/call": {
        const name = m.params?.name;
        const args = m.params?.arguments;
        if (name !== "search_docs" && name !== "read_lines") return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
        try {
          return result(id, name === "search_docs" ? await searchDocs(args) : await readLines(args));
        } catch (e) {
          if (e instanceof ArgError || e instanceof ProjectError) return result(id, text({ error: e.message }, true));
          return result(id, text({ error: "internal error" }, true));
        }
      }
      default:
        return rpcError(id, -32601, "Method not found"); // the exact standard text: some clients treat other wording as a broken server
    }
  }
  return { handle };
}

/** Wire the handler to newline-delimited JSON on streams. Messages larger than 1 MB are refused. */
export function serveStdio(handle: (m: unknown) => Promise<Json | null>, input: NodeJS.ReadableStream, output: NodeJS.WritableStream) {
  let buf = "";
  let pending = Promise.resolve();
  const write = (x: Json) => output.write(JSON.stringify(x) + "\n");
  const one = (line: string) => {
    if (!line.trim()) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      write(rpcError(null, -32700, "Parse error"));
      return;
    }
    // answer in order; one slow call doesn't reorder replies
    pending = pending.then(() => handle(msg).then((r) => void (r && write(r)), () => void write(rpcError(null, -32603, "Internal error"))));
  };
  input.setEncoding?.("utf8");
  input.on("data", (chunk: string) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      one(line);
    }
    if (buf.length > 1024 * 1024) {
      buf = "";
      write(rpcError(null, -32600, "Message too large"));
    }
  });
  return new Promise<void>((done) => input.on("end", () => void pending.then(done)));
}
