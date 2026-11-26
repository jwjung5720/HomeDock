// Thin client for the Karakeep REST API (unmodified Karakeep v0.34.1).
import { cleanText, findPassage, stripHtml } from "../shared/match.ts";
import type { Item, ItemDetail, Kind } from "../shared/types.ts";

export interface KK {
  base: string; // e.g. http://127.0.0.1:3000
  key: string;
}

export class KarakeepError extends Error {
  status: number;
  constructor(status: number, msg: string) {
    super(msg);
    this.status = status;
  }
}

export async function kk(
  c: KK,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const res = await fetch(c.base + "/api/v1" + path, {
    ...init,
    headers: { Authorization: `Bearer ${c.key}`, ...(init.headers || {}) },
  });
  if (!res.ok)
    throw new KarakeepError(
      res.status,
      `Karakeep ${init.method || "GET"} ${path} → ${res.status} ${(await res.text()).slice(0, 200)}`,
    );
  return res;
}
export const kkJson = async <T = any>(c: KK, path: string, init?: RequestInit) =>
  (await (await kk(c, path, init)).json()) as T;

export function kindOf(b: any): Kind {
  const c = b.content || {};
  if (c.type === "link") return "link";
  if (c.type === "text") return "text";
  return c.assetType === "pdf" ? "pdf" : "image";
}

/** Text Karakeep extracted for this bookmark, with where it came from. */
export function textOf(b: any): { text: string | null; source: ItemDetail["textSource"] } {
  const c = b.content || {};
  if (c.type === "text") return { text: c.text ?? null, source: "note" };
  if (c.type === "link")
    return { text: c.htmlContent ? stripHtml(c.htmlContent) : null, source: "page" };
  if (c.type === "asset")
    return { text: c.content ?? null, source: c.assetType === "pdf" ? "pdf" : "ocr" };
  return { text: null, source: null };
}

const assetUrl = (id: string | null | undefined) => (id ? `/api/assets/${id}` : null);

export function toItem(b: any, query = "", processing = false): Item {
  const c = b.content || {};
  const kind = kindOf(b);
  const assets: { id: string; assetType: string }[] = b.assets || [];
  const shot = assets.find((a) => a.assetType === "assetScreenshot")?.id;
  let thumb: string | null = null;
  let original: string | null = null;
  if (kind === "image") thumb = original = assetUrl(c.assetId);
  if (kind === "pdf") {
    thumb = assetUrl(shot);
    original = assetUrl(c.assetId);
  }
  if (kind === "link") {
    thumb = assetUrl(c.imageAssetId) || assetUrl(c.screenshotAssetId);
    original = c.url;
  }
  let site: string | null = null;
  if (c.url) {
    try {
      site = new URL(c.url).hostname.replace(/^www\./, "");
    } catch {}
  }
  const title =
    b.title || c.title || c.fileName || (kind === "text" ? firstLine(c.text) : site) || "제목 없음";
  return {
    id: b.id,
    kind,
    title,
    fileName: c.fileName ?? null,
    url: kind === "link" ? c.url : null,
    site,
    createdAt: b.createdAt,
    tags: (b.tags || []).map((t: any) => ({ name: t.name, by: t.attachedBy })),
    summary: b.summary ?? null,
    thumb,
    original,
    passage: query ? findPassage(textOf(b).text, query) ?? findPassage(title, query) : null,
    processing,
    where:
      kind === "link"
        ? { type: "web", label: site || "웹", detail: c.url || "", state: "ok" }
        : { type: "stored", label: "이 PC에서 넣음", detail: "ReFind 저장소에 보관된 사본", state: "ok" },
  };
}

export function toDetail(b: any, query = "", processing = false): ItemDetail {
  const { text, source } = textOf(b);
  return {
    ...toItem(b, query, processing),
    text: text ? cleanText(text).slice(0, 200_000) : null,
    textSource: source,
  };
}

function firstLine(t?: string) {
  const l = (t || "").split("\n").find((x) => x.trim());
  return l ? l.replace(/^#+\s*/, "").slice(0, 80) : null;
}
