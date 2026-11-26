import { Calendar, FolderOpen, ScanText } from "lucide-react";
import type { Item } from "../../shared/types.ts";
import { fmtDate, KIND, placeLabel, Segs, Source, Thumb } from "./ui.tsx";

/** Browsing card ("최근 넣은 것"): the picture first, because nothing was searched. */
export default function ResultCard({ item, n, onOpen }: { item: Item; n?: number; onOpen: () => void }) {
  const p = item.passage;
  return (
    <button
      onClick={onOpen}
      data-open-id={item.id}
      className="group flex flex-col overflow-hidden rounded-lg border border-border bg-card text-left shadow-sm transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
    >
      <div className="relative">
        <Thumb item={item} className="h-44 w-full border-b border-border" />
        {n != null && (
          <span className="absolute left-2 top-2 grid h-6 min-w-6 place-items-center rounded-md bg-background px-1.5 text-xs font-semibold shadow">
            {n}
          </span>
        )}
        {item.processing && (
          <span className="absolute right-2 top-2 rounded bg-background/90 px-1.5 py-0.5 text-[11px] font-medium shadow">처리 중</span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <h3 className="line-clamp-2 text-[14px] font-semibold leading-snug">{item.title}</h3>
        {p && (
          <p className="line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">
            <Segs segs={p.segs} />
          </p>
        )}
        <dl className="mt-auto space-y-1 pt-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <ScanText className="h-3.5 w-3.5" />
            <span>{KIND[item.kind].label}</span>
            {p?.page && <span className="font-medium text-foreground/80">· {p.page}쪽</span>}
          </div>
          <div className="flex items-center gap-2">
            <Calendar className="h-3.5 w-3.5" />
            {fmtDate(item.createdAt)} {item.where.type === "nas" ? "수정" : "넣음"}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <Source item={item} />
          </div>
        </dl>
      </div>
    </button>
  );
}

/**
 * One search result, read top to bottom: title (two lines for long Korean titles) → the matching words → where it is.
 * `tell` is shown only when another result has a title that looks the same.
 */
export function ResultRow({ item, n, page, line, tell, onOpen }: { item: Item; n?: number; page?: number | null; line?: number | null; tell?: string; onOpen: () => void }) {
  const p = item.passage;
  const { Icon, label } = KIND[item.kind];
  const at = placeLabel({ page: page ?? p?.page, line });
  return (
    <button
      onClick={onOpen}
      data-open-id={item.id}
      className="flex w-full gap-3 rounded-lg border border-border bg-card p-3.5 text-left shadow-sm transition hover:border-primary/40 hover:bg-accent/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-4"
    >
      <div className="min-w-0 flex-1">
        <h3 className="line-clamp-2 break-keep text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">
          {n != null && <span className="mr-1.5 inline-grid h-5 min-w-5 place-items-center rounded bg-muted px-1 align-[1px] text-[11px] font-semibold text-muted-foreground">{n}</span>}
          {item.title}
        </h3>
        {tell && (
          <p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-foreground/75" title={item.where.detail}>
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{tell}</span>
          </p>
        )}
        {p ? (
          <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">
            <Segs segs={p.segs} />
          </p>
        ) : item.processing ? (
          <p className="mt-1.5 text-[13px] text-muted-foreground">아직 글자를 읽는 중이에요</p>
        ) : null}
        <p className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex shrink-0 items-center gap-1">
            <Icon className="h-3.5 w-3.5" />
            {label}
          </span>
          <span aria-hidden>·</span>
          <Source item={item} className="max-w-[60%]" />
          {at && (
            <span className="shrink-0 rounded bg-hl/25 px-1.5 py-0.5 font-medium text-foreground">{at}</span>
          )}
          <span className="shrink-0">{fmtDate(item.createdAt)} {item.where.type === "nas" ? "수정" : "넣음"}</span>
        </p>
      </div>
      {item.thumb && (item.kind === "image" || item.kind === "link") && (
        <Thumb item={item} className="h-16 w-16 shrink-0 rounded-md border border-border sm:h-20 sm:w-20" />
      )}
    </button>
  );
}
