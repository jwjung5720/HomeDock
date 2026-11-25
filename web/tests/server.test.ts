import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isWebUrl, Jobs, routeFile } from "../server/ingest.ts";
import { toItem } from "../server/karakeep.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);

describe("routeFile", () => {
  it("routes by file bytes, not by the claimed type", () => {
    expect(routeFile("a.png", "image/png", png)).toEqual({ kind: "image", mime: "image/png" });
    expect(routeFile("x.bin", "application/octet-stream", enc("%PDF-1.7"))).toEqual({ kind: "pdf", mime: "application/pdf" });
    expect(routeFile("fake.png", "image/png", enc("hello")).kind).toBeNull();
  });
  it("accepts UTF-8 md/txt and rejects other encodings and formats", () => {
    expect(routeFile("메모.md", "", enc("# 제목")).kind).toBe("text");
    expect(routeFile("euckr.txt", "text/plain", new Uint8Array([0xb0, 0xa1])).kind).toBeNull();
    expect(routeFile("a.docx", "application/vnd.openxmlformats", enc("PK")).kind).toBeNull();
  });
});

describe("isWebUrl", () => {
  it("allows http(s) only, without credentials", () => {
    expect(isWebUrl("https://ko.wikipedia.org/wiki/새활용")).toBe(true);
    expect(isWebUrl("file:///etc/passwd")).toBe(false);
    expect(isWebUrl("https://u:p@example.com")).toBe(false);
    expect(isWebUrl("그냥 글자")).toBe(false);
  });
});

describe("toItem", () => {
  it("builds a PDF item with screenshot thumb, original and matched page", () => {
    const it = toItem(
      {
        id: "b1", title: null, createdAt: "2026-11-19T03:40:54.000Z", tags: [], summary: null,
        content: { type: "asset", assetType: "pdf", assetId: "a1", fileName: "브랜드전략_3주차.pdf", content: "1쪽\n----------------Page (0) Break----------------\n수선 서비스" },
        assets: [{ id: "a1", assetType: "bookmarkAsset" }, { id: "s1", assetType: "assetScreenshot" }],
      },
      "수선",
    );
    expect(it).toMatchObject({ kind: "pdf", title: "브랜드전략_3주차.pdf", thumb: "/api/assets/s1", original: "/api/assets/a1" });
    expect(it.passage!.page).toBe(2);
  });
  it("uses the web address for links and the first line for notes", () => {
    const l = toItem({ id: "b2", createdAt: "", content: { type: "link", url: "https://www.example.com/a", title: "예시" } });
    expect(l).toMatchObject({ kind: "link", original: "https://www.example.com/a", site: "example.com", title: "예시" });
    const n = toItem({ id: "b3", createdAt: "", content: { type: "text", text: "\n# 회고\n본문" } });
    expect(n.title).toBe("회고");
  });
});

describe("Jobs follow-up", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("re-indexes an image once OCR text appears (Karakeep indexes before OCR)", async () => {
    const calls: string[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const m = init.method || "GET";
      calls.push(`${m} ${url.replace("http://kk/api/v1", "")}`);
      const body = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
      if (url.endsWith("/assets")) return body({ assetId: "a1" });
      if (m === "POST" && url.endsWith("/bookmarks")) return body({ id: "b1" });
      if (m === "PATCH") return body({});
      polls++;
      return body({ id: "b1", title: null, content: { type: "asset", assetType: "image", fileName: "shot.png", content: polls > 1 ? "컵 홀더" : null } });
    });
    const jobs = new Jobs({ base: "http://kk", key: "k" }, join(mkdtempSync(join(tmpdir(), "rf-")), "jobs.json"), 5);
    const j = await jobs.addFile("shot.png", "image/png", png);
    await vi.waitFor(() => expect(j.state).toBe("done"), { timeout: 2000 });
    expect(j.step).toContain("글자 4자");
    expect(calls).toContain("PATCH /bookmarks/b1");
  });
  it("marks a failed crawl as failed but keeps the saved address", async () => {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) =>
      new Response(JSON.stringify(init.method === "POST" ? { id: "b9" } : { id: "b9", content: { type: "link", url: "https://x.y", crawlStatus: "failure" } })),
    );
    const jobs = new Jobs({ base: "http://kk", key: "k" }, join(mkdtempSync(join(tmpdir(), "rf-")), "jobs.json"), 5);
    const j = await jobs.addUrl("https://x.y");
    await vi.waitFor(() => expect(j.state).toBe("failed"), { timeout: 2000 });
    expect(j.step).toContain("주소는 저장됨");
  });
});
