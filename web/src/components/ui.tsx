import { File, FileText, Globe, HardDrive, Image as ImageIcon, Monitor, NotebookText } from "lucide-react";
import { useEffect, useState } from "react";
import type { Seg } from "../../shared/match.ts";
import type { Item, Kind } from "../../shared/types.ts";

export const KIND: Record<Kind, { label: string; Icon: typeof FileText }> = {
  image: { label: "이미지", Icon: ImageIcon },
  pdf: { label: "PDF", Icon: FileText },
  text: { label: "메모·텍스트", Icon: NotebookText },
  link: { label: "웹 페이지", Icon: Globe },
  file: { label: "파일", Icon: File },
};

const WHERE_ICON = { nas: HardDrive, web: Globe, stored: Monitor };
export const STATE_LABEL = { ok: "", offline: "연결 끊김", missing: "사라짐" } as const;
export function Source({ item, className = "" }: { item: Item; className?: string }) {
  const Icon = WHERE_ICON[item.where.type];
  const st = STATE_LABEL[item.where.state];
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 ${className}`} title={item.where.detail}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{item.where.label}</span>
      {st && <span className="shrink-0 rounded bg-bad/10 px-1 text-[10px] font-medium text-bad">{st}</span>}
    </span>
  );
}

/** Follows a CSS media query, so a layout decision is made once instead of rendering both and hiding one. */
export function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const change = () => setOn(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [query]);
  return on;
}

/** Where in the document: "PDF 12쪽", "34줄", "34–36줄". */
export const placeLabel = (p: { page?: number | null; line?: number | null; lineEnd?: number | null }) =>
  p.page ? `PDF ${p.page}쪽` : p.line ? (p.lineEnd && p.lineEnd !== p.line ? `${p.line}–${p.lineEnd}줄` : `${p.line}줄`) : "";

export const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
};

export function Segs({ segs }: { segs: Seg[] }) {
  return (
    <>
      {segs.map((s, i) => (s.hit ? <mark key={i}>{s.t}</mark> : <span key={i}>{s.t}</span>))}
    </>
  );
}

export function Thumb({ item, className = "" }: { item: Item; className?: string }) {
  const { Icon } = KIND[item.kind];
  if (item.thumb)
    return (
      <div className={`overflow-hidden bg-muted ${className}`}>
        <img src={item.thumb} alt="" loading="lazy" className="h-full w-full object-cover object-top" />
      </div>
    );
  return (
    <div className={`grid place-items-center bg-muted text-muted-foreground ${className}`}>
      <Icon className="h-6 w-6" />
    </div>
  );
}
