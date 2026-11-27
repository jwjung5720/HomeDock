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
      className="group flex flex-col overflow-hidden rounded-lg border border-border bg-card text-left transition hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
    >
      <div className="relative">
        <Thumb item={item} className={`${item.thumb ? "h-44" : "h-24"} w-full border-b border-border`} />
        {n != null && (
          <span className="absolute left-2 top-2 grid h-6 min-w-6 place-items-center rounded-md bg-background px-1.5 text-xs font-semibold shadow">
            {n}
          </span>
        )}
        {item.processing && (
          <span className="absolute right-2 top-2 rounded bg-background/90 px-1.5 py-0.5 text-xs font-medium shadow">처리 중</span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug">{item.title}</h3>
        {p && (
          <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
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

/** A result can point to a different location than its keyword preview. */
export function quoteForPlace(passage: Item["passage"] | undefined, page?: number | null, line?: number | null, quote?: string) {
  return quote && (line != null || (page != null && page !== passage?.page)) ? quote : null;
}

/**
 * One search result, read top to bottom: title (two lines for long Korean titles) → the matching words → where it is.
 * `tell` is shown only when another result has a title that looks the same.
 */
export function ResultRow({ item, n, page, line, quote, tell, selected, onOpen }: { item: Item; n?: number; page?: number | null; line?: number | null; quote?: string; tell?: string; selected?: boolean; onOpen: () => void }) {
  const p = item.passage;
  const excerpt = quoteForPlace(p, page, line, quote);
  const { Icon, label } = KIND[item.kind];
  const at = placeLabel({ page: page ?? p?.page, line });
  return (
    <button
      onClick={onOpen}
      data-open-id={item.id}
      aria-pressed={selected}
      className={`flex w-full gap-3 rounded px-2 py-3 text-left transition hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:px-3 ${selected ? "bg-accent shadow-[inset_2px_0_0_hsl(var(--primary))]" : ""}`}
    >
      <div className="min-w-0 flex-1">
        <h3 className="line-clamp-2 break-keep text-base font-semibold leading-snug [overflow-wrap:anywhere]">
          {n != null && <span className="mr-2 text-sm font-medium tabular-nums text-muted-foreground">{n}</span>}
          {item.title}
        </h3>
        {tell && (
          <p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-foreground/75" title={item.where.detail}>
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{tell}</span>
          </p>
        )}
        {excerpt || p ? (
          <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
            {excerpt || (p && <Segs segs={p.segs} />)}
          </p>
        ) : item.processing ? (
          <p className="mt-1.5 text-sm text-muted-foreground">아직 글자를 읽는 중이에요</p>
        ) : null}
        <p className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex shrink-0 items-center gap-1">
            <Icon className="h-3.5 w-3.5" />
            {label}
          </span>
          <span aria-hidden>·</span>
          <Source item={item} className="max-w-[60%]" />
          {at && (
            <span className="shrink-0 font-medium text-foreground/80">{at}</span>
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

/** Table view of everything saved (Notion database "table"): one quiet line per item. */
export function ItemTable({ items, onOpen }: { items: Item[]; onOpen: (it: Item) => void }) {
  return (
    <div role="table" aria-label="자료 목록" className="text-sm">
      <div role="row" className="hidden grid-cols-[minmax(0,1fr)_120px_minmax(0,220px)_96px] gap-4 border-b border-border px-2 pb-2 text-xs font-medium text-muted-foreground sm:grid">
        <span role="columnheader">이름</span>
        <span role="columnheader">종류</span>
        <span role="columnheader">있는 곳</span>
        <span role="columnheader">날짜</span>
      </div>
      {items.map((it) => {
        const { Icon, label } = KIND[it.kind];
        return (
          <button
            key={it.id}
            role="row"
            data-open-id={it.id}
            onClick={() => onOpen(it)}
            className="grid w-full grid-cols-[minmax(0,1fr)] items-center gap-x-4 gap-y-0.5 border-b border-border px-2 py-2 text-left hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:grid-cols-[minmax(0,1fr)_120px_minmax(0,220px)_96px]"
          >
            <span role="cell" className="flex min-w-0 items-center gap-2.5">
              {it.thumb ? (
                <img src={it.thumb} alt="" loading="lazy" className="h-6 w-6 shrink-0 rounded-sm border border-border object-cover" />
              ) : (
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate text-base">{it.title}</span>
              {it.processing && <span className="shrink-0 rounded-sm bg-muted px-1.5 text-xs text-muted-foreground">읽는 중</span>}
            </span>
            <span role="cell" className="hidden truncate text-muted-foreground sm:block">{label}</span>
            <span role="cell" className="min-w-0 pl-[26px] text-xs text-muted-foreground sm:pl-0 sm:text-sm">
              <Source item={it} className="max-w-full" />
              <span className="sm:hidden"> · {fmtDate(it.createdAt)}</span>
            </span>
            <span role="cell" className="hidden text-muted-foreground sm:block">{fmtDate(it.createdAt)}</span>
          </button>
        );
      })}
    </div>
  );
}
