import { Calendar, ScanText } from "lucide-react";
import type { Item } from "../../shared/types.ts";
import { fmtDate, KIND, Segs, Source, Thumb } from "./ui.tsx";

export default function ResultCard({ item, n, onOpen }: { item: Item; n?: number; onOpen: () => void }) {
  const p = item.passage;
  return (
    <button
      onClick={onOpen}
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
