import { File, FileText, Globe, HardDrive, Image as ImageIcon, Monitor, NotebookText } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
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
      {st && <span className="shrink-0 rounded bg-bad/10 px-1 text-xs font-medium text-bad">{st}</span>}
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

export type ThemePref = "system" | "light" | "dim" | "dark";
const THEME_KEY = "refind-theme";
/** Dark unless the person picked another brightness (the redesign starts dark; "system" follows the device). */
export const readTheme = (): ThemePref => {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dim" || v === "dark" || v === "system" ? v : "dark";
  } catch {
    return "dark";
  }
};
/** The attribute always names the choice; "system" lets the media query in index.css decide light or dark. */
export const applyTheme = (pref: ThemePref) => {
  document.documentElement.dataset.theme = pref;
  try { localStorage.setItem(THEME_KEY, pref); } catch {}
};
/** Whether the page is dark right now: the chosen theme, else the system setting. */
export function useDark() {
  return useSyncExternalStore(
    (notify) => {
      const media = matchMedia("(prefers-color-scheme: dark)");
      const watch = new MutationObserver(notify);
      watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      media.addEventListener("change", notify);
      return () => {
        watch.disconnect();
        media.removeEventListener("change", notify);
      };
    },
    () => {
      const chosen = document.documentElement.dataset.theme;
      return chosen && chosen !== "system" ? chosen === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    },
  );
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

/** a request's error in words a person can act on: the server's own sentence, or what kind of failure it was */
export const errorWords = (msg: string) =>
  /failed to fetch|networkerror|load failed/i.test(msg) ? "서버에 연결하지 못했어요." : /^오류 5\d\d$/.test(msg) ? `서버에서 문제가 생겼어요 (${msg}).` : msg;

/** A list that could not be loaded: what failed, why, and a way to try again. */
export function LoadFailed({ what, err, onRetry, className = "" }: { what: string; err: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-bad/40 bg-bad/5 px-4 py-3 text-sm text-bad ${className}`}>
      <span><b className="font-semibold">{what} 불러오지 못했어요.</b> {errorWords(err)}</span>
      {onRetry && <button type="button" onClick={onRetry} className="rounded-md border border-current px-2 py-0.5 text-xs font-semibold hover:bg-bad/10">다시 시도</button>}
    </div>
  );
}
