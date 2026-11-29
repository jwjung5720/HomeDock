// A stand-in Karakeep for the experiment: holds only what ReFind uploads during a session (the test NAS files),
// in memory. Enough of the API for ReFind: users/me, bookmarks list/create/read/edit/delete, and search.
// Search: every word must appear in the title or text; ranked by title hits, then how often the words occur.
import { createServer } from "node:http";

export function fakeKarakeep() {
  const marks = new Map();
  let n = 0;
  const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const read = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch { ok({}); } }); });
  const page = (list, u) => {
    const limit = Math.min(Number(u.searchParams.get("limit") || 100), 100);
    const from = Number(u.searchParams.get("cursor") || 0);
    const out = list.slice(from, from + limit);
    return { bookmarks: out, nextCursor: from + limit < list.length ? String(from + limit) : null };
  };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url || "/", "http://x");
    const p = u.pathname.replace(/^\/api\/v1/, "");
    if (p === "/users/me") return json(res, 200, { id: "lab", name: "lab" });
    if (p === "/bookmarks" && req.method === "GET") return json(res, 200, page([...marks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), u));
    if (p === "/bookmarks" && req.method === "POST") {
      const x = await read(req);
      const at = new Date().toISOString();
      const b = { id: "lab" + ++n, title: x.title || "", createdAt: at, modifiedAt: at, note: x.note || null, tags: [], assets: [], content: { type: "text", text: x.text || "" } };
      marks.set(b.id, b);
      return json(res, 201, b);
    }
    if (p === "/bookmarks/search") {
      const terms = (u.searchParams.get("q") || "").toLowerCase().split(/\s+/).filter(Boolean);
      const hits = [];
      for (const b of marks.values()) {
        const t = b.title.toLowerCase(), x = b.content.text.toLowerCase();
        if (!terms.length || !terms.every((w) => t.includes(w) || x.includes(w))) continue;
        let s = 0;
        for (const w of terms) { if (t.includes(w)) s += 50; s += Math.min(20, x.split(w).length - 1); }
        hits.push([s, b]);
      }
      hits.sort((a, b) => b[0] - a[0]);
      return json(res, 200, page(hits.map((h) => h[1]), u));
    }
    const m = p.match(/^\/bookmarks\/([\w-]+)$/);
    if (m) {
      const b = marks.get(m[1]);
      if (!b) return json(res, 404, { error: "not found" });
      if (req.method === "GET") return json(res, 200, b);
      if (req.method === "PATCH") {
        const x = await read(req);
        if (x.title !== undefined) b.title = x.title;
        if (x.text !== undefined) b.content.text = x.text;
        if (x.note !== undefined) b.note = x.note;
        b.modifiedAt = new Date().toISOString();
        return json(res, 200, b);
      }
      if (req.method === "DELETE") { marks.delete(m[1]); res.writeHead(204); return res.end(); }
    }
    json(res, 404, { error: "not in the lab Karakeep" });
  });
  return {
    marks,
    listen: () => new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server.address().port))),
    close: () => new Promise((ok) => server.close(ok)),
  };
}
