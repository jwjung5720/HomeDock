// Files and whole folders dropped on the page go into the library (the same upload as 자료 넣기).
import { api } from "./api.ts";

const ACCEPT = /\.(pdf|png|jpe?g|gif|webp|bmp|txt|md|markdown)$/i;
const MAX = 50 * 1024 * 1024;
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?: (ok: (f: File) => void, bad: (e: unknown) => void) => void; createReader?: () => { readEntries: (ok: (es: Entry[]) => void, bad: (e: unknown) => void) => void } };

async function walk(e: Entry, out: File[], depth = 0): Promise<void> {
  if (e.isFile && e.file) { out.push(await new Promise<File>((ok, bad) => e.file!(ok, bad))); return; }
  if (!e.isDirectory || !e.createReader || depth > 8 || e.name.startsWith(".")) return;
  const reader = e.createReader();
  for (;;) { // readEntries hands out a folder in batches
    const batch = await new Promise<Entry[]>((ok, bad) => reader.readEntries(ok, bad));
    if (!batch.length) break;
    for (const c of batch) await walk(c, out, depth + 1);
  }
}

/** every file in what was dropped, folders opened up */
export async function droppedFiles(dt: DataTransfer): Promise<File[]> {
  const entries = Array.from(dt.items ?? []).map((i) => (i.kind === "file" ? (i as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() : null));
  if (!entries.some(Boolean)) return Array.from(dt.files);
  const out: File[] = [];
  for (const e of entries) if (e) await walk(e, out);
  return out;
}

export const hasFiles = (dt: DataTransfer | null) => !!dt && Array.from(dt.types).includes("Files");

/** uploads what can be kept; returns how many went in and what was left out */
export async function addDropped(files: File[]): Promise<{ added: number; skipped: number; failed: number }> {
  let added = 0, skipped = 0, failed = 0;
  for (const f of files) {
    if (!ACCEPT.test(f.name) || f.size > MAX || f.name.startsWith(".")) { skipped++; continue; }
    try { const job = await api.addFile(f, id()); if (job.state === "failed") failed++; else added++; } catch { failed++; }
  }
  if (added) dispatchEvent(new Event("refind:jobs-started"));
  return { added, skipped, failed };
}
