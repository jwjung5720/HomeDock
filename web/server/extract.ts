// Text extraction for NAS files, done by ReFind so the original never leaves the NAS.
// Files are only ever opened for reading.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

export type FileKind = "pdf" | "image" | "text" | "other";

const EXT: Record<string, FileKind> = {
  pdf: "pdf",
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", bmp: "image", tif: "image", tiff: "image",
  txt: "text", md: "text", markdown: "text", csv: "text", log: "text",
};
export const kindOfName = (name: string): FileKind => EXT[name.split(".").pop()!.toLowerCase()] || "other";

// Same separator Karakeep uses for PDF pages, so shared/match.ts can tell the page.
export const pageBreak = (i: number) => `\n----------------Page (${i}) Break----------------\n`;

/** Characters a person could search for: page separators alone (a PDF with no text layer) count as 0. */
export const readableLength = (text: string | null | undefined): number => (text || "").replace(/-{6,}Page \(\d+\) Break-{6,}/g, "").trim().length;

/** UTF-8 first, then EUC-KR (common for older Korean Windows text files). */
export function decodeText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {}
  try {
    return new TextDecoder("euc-kr", { fatal: true }).decode(bytes);
  } catch {}
  return null;
}

export async function pdfText(path: string): Promise<string> {
  // pdftotext (poppler) prints a form feed between pages
  const { stdout } = await run("pdftotext", ["-enc", "UTF-8", "-q", path, "-"], { maxBuffer: 64 * 1024 * 1024 });
  const pages = stdout.split("\f");
  if (pages.length && !pages[pages.length - 1].trim()) pages.pop();
  return pages.map((p, i) => p.trim() + pageBreak(i)).join("");
}

let worker: Promise<any> | null = null;
async function ocr(path: string, cacheDir: string): Promise<string> {
  // tesseract.js is the same OCR engine Karakeep uses; language data is downloaded once into cacheDir
  if (!worker) {
    const { createWorker } = await import("tesseract.js");
    worker = createWorker("kor+eng", 1, { cachePath: cacheDir });
  }
  const w = await worker;
  const { data } = await w.recognize(path);
  return String(data.text || "").trim();
}
export async function stopOcr() {
  if (worker) await (await worker).terminate();
  worker = null;
}

/**
 * A scanned PDF (no text layer): each page rendered to an image and read by OCR, at most `maxPages` pages,
 * with the same page separators as pdfText. Slow (seconds per page), so only run when asked.
 */
export async function pdfOcr(path: string, cacheDir: string, maxPages = 40, onPage?: (done: number, total: number) => void): Promise<string> {
  const { mkdtemp, readdir, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { stdout } = await run("pdfinfo", [path]).catch(() => ({ stdout: "" }));
  const total = Math.min(maxPages, Number(/Pages:\s+(\d+)/.exec(stdout)?.[1] || maxPages));
  const dir = await mkdtemp(join(tmpdir(), "refind-ocr-"));
  try {
    let out = "";
    for (let i = 1; i <= total; i++) {
      await run("pdftoppm", ["-png", "-r", "150", "-f", String(i), "-l", String(i), "-singlefile", path, join(dir, "p")]);
      const file = (await readdir(dir)).find((f) => f.endsWith(".png"));
      out += (file ? await ocr(join(dir, file), cacheDir) : "") + pageBreak(i - 1);
      if (file) await rm(join(dir, file));
      onPage?.(i, total);
    }
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function extract(path: string, kind: FileKind, cacheDir: string): Promise<string | null> {
  if (kind === "text") return decodeText(new Uint8Array(await readFile(path)));
  if (kind === "pdf") return pdfText(path);
  if (kind === "image") return ocr(path, cacheDir);
  return null;
}

/** First page of a PDF as a small JPEG, written to ReFind's own data folder (never next to the original). */
export async function pdfThumb(path: string, outBase: string): Promise<void> {
  await run("pdftoppm", ["-jpeg", "-f", "1", "-l", "1", "-scale-to", "480", "-singlefile", path, outBase]);
}

/** Split long text into pieces Karakeep fully indexes (it only searches ~100 KB per item). */
export function chunkText(text: string, size = 30_000): { text: string; start: number; pageStart: number }[] {
  const out: { text: string; start: number; pageStart: number }[] = [];
  let start = 0;
  let page = 1;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const nl = text.lastIndexOf("\n", end);
      if (nl > start + size / 2) end = nl + 1;
    }
    const piece = text.slice(start, end);
    out.push({ text: piece, start, pageStart: page });
    page += (piece.match(/-{6,}Page \(\d+\) Break-{6,}/g) || []).length;
    start = end;
  }
  return out;
}
