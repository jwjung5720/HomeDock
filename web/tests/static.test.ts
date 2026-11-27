import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cacheControl, pickEncoding, serveStatic } from "../server/static.ts";

describe("pickEncoding", () => {
  it("prefers brotli, then gzip, and honours q=0", () => {
    expect(pickEncoding("gzip, deflate, br, zstd")).toBe("br");
    expect(pickEncoding("gzip")).toBe("gzip");
    expect(pickEncoding("br;q=0, gzip;q=0.5")).toBe("gzip");
    expect(pickEncoding(undefined)).toBeNull();
  });
  it("caches hashed assets for a year and revalidates the page", () => {
    expect(cacheControl("/assets/index-abc.js")).toContain("immutable");
    expect(cacheControl("/")).toBe("no-cache");
  });
});

describe("serveStatic", () => {
  let server: Server, url: string;
  const js = "console.log('refind');".repeat(200);
  beforeAll(async () => {
    const dist = mkdtempSync(join(tmpdir(), "refind-dist-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>ReFind</title>");
    writeFileSync(join(dist, "assets", "index-abc.js"), js);
    server = createServer((req, res) => serveStatic(req, res, dist, new URL(req.url!, "http://x").pathname));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  afterAll(() => server.close());
  const get = (p: string, enc?: string) => new Promise<{ status: number; headers: Record<string, any>; body: Buffer }>((resolve) => {
    import("node:http").then(({ get }) => get(url + p, { headers: enc ? { "accept-encoding": enc } : {} }, (res) => {
      const parts: Buffer[] = []; res.on("data", (c) => parts.push(c)); res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
    }));
  });
  it("sends assets compressed with a long cache", async () => {
    const br = await get("/assets/index-abc.js", "gzip, br");
    expect(br.headers["content-encoding"]).toBe("br");
    expect(br.headers["cache-control"]).toContain("immutable");
    expect(brotliDecompressSync(br.body).toString()).toBe(js);
    const gz = await get("/assets/index-abc.js", "gzip");
    expect(gunzipSync(gz.body).toString()).toBe(js);
    expect((await get("/assets/index-abc.js")).body.toString()).toBe(js);
  });
  it("falls back to the page for app routes, but not for missing assets", async () => {
    const page = await get("/notes/whatever");
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("no-cache");
    expect(page.body.toString()).toContain("ReFind");
    expect((await get("/assets/old-build.js")).status).toBe(404);
    expect((await get("/../../etc/passwd")).body.toString()).toContain("ReFind");
  });
  it("tells search engines to stay out", async () => {
    expect((await get("/robots.txt")).body.toString()).toContain("Disallow: /");
  });
});
