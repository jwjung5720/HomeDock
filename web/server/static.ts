// Serves the built app (dist/). Hashed files under /assets/ never change, so browsers keep them for a year;
// index.html is checked again every time so a new build shows up. Text files go out compressed
// (brotli or gzip), compressed once per file version and kept in memory.
import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", // the PDF reader's worker
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".svg", ".json", ".webmanifest", ".txt"]);

export type Encoding = "br" | "gzip" | null;

/** The best encoding the browser accepts (q=0 means "not this one"). */
export function pickEncoding(accept: string | undefined): Encoding {
  const ok = new Set(
    String(accept || "")
      .split(",")
      .map((part) => part.trim().split(";"))
      .filter(([, ...params]) => !params.some((x) => /^\s*q\s*=\s*0(\.0*)?\s*$/.test(x)))
      .map(([name]) => name.trim().toLowerCase()),
  );
  return ok.has("br") ? "br" : ok.has("gzip") ? "gzip" : null;
}

export function cacheControl(urlPath: string): string {
  return urlPath.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
}

/** robots.txt for a personal app: nothing here is meant for search engines. */
export const ROBOTS = "User-agent: *\nDisallow: /\n";

const packed = new Map<string, Buffer>(); // `${file}|${mtime}|${encoding}` → bytes

export function serveStatic(req: IncomingMessage, res: ServerResponse, dist: string, urlPath: string) {
  if (urlPath === "/robots.txt") {
    res.writeHead(200, { "content-type": TYPES[".txt"], "cache-control": "public, max-age=86400" });
    return res.end(ROBOTS);
  }
  const wanted = normalize(join(dist, urlPath === "/" ? "index.html" : urlPath));
  const isFile = (wanted === dist || wanted.startsWith(dist + sep)) && existsSync(wanted) && statSync(wanted).isFile();
  // a missing hashed asset is an old build's file: 404, not the app page (which would be cached as JS)
  if (!isFile && urlPath.startsWith("/assets/")) {
    res.writeHead(404, { "content-type": TYPES[".txt"], "cache-control": "no-store" });
    return res.end("없는 파일");
  }
  const file = isFile ? wanted : join(dist, "index.html");
  const ext = extname(file);
  const st = statSync(file);
  const headers: Record<string, string> = {
    "content-type": TYPES[ext] || "application/octet-stream",
    "cache-control": cacheControl(isFile ? urlPath : "/"),
  };
  const enc = COMPRESSIBLE.has(ext) ? pickEncoding(req.headers["accept-encoding"] as string | undefined) : null;
  if (COMPRESSIBLE.has(ext)) headers.vary = "Accept-Encoding";
  const key = `${file}|${st.mtimeMs}|${enc}`;
  let body = packed.get(key);
  if (!body) {
    const raw = readFileSync(file);
    body = enc === "br"
      ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
      : enc === "gzip" ? gzipSync(raw, { level: 9 }) : raw;
    if (packed.size > 200) packed.clear();
    packed.set(key, body);
  }
  if (enc) headers["content-encoding"] = enc;
  headers["content-length"] = String(body.length);
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : body);
}
