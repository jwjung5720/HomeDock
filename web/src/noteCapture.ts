import { api } from "./api.ts";

export async function captureMarkdown(file: File): Promise<string> {
  const job = await api.addFile(file);
  if (!job.bookmarkId) throw new Error(job.step);
  const item = await api.item(job.bookmarkId, "");
  if (!item.original || !/^\/api\/assets\/[\w-]+$/.test(item.original)) {
    throw new Error("저장된 이미지의 원본 주소를 확인할 수 없어요.");
  }
  const label = file.name.replace(/[\[\]\\\r\n]/g, " ") || "캡처";
  return "\n![" + label + "](" + item.original + ")\n";
}
