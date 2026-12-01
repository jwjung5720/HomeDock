import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, HardDrive, Loader2, X } from "lucide-react";
import type { Job } from "../../shared/types.ts";
import { KIND } from "./ui.tsx";

/** Processing status, bottom-right, foldable and closable (Google Drive upload panel). */
export default function JobsPopup({
  jobs,
  nas,
  mode,
  setMode,
  onOpen,
}: {
  jobs: Job[];
  nas: { done: number; total: number; current: string | null } | null;
  mode: "open" | "min" | "closed";
  onOpen?: (id:string)=>void;
  setMode: (m: "open" | "min" | "closed") => void;
}) {
  const nasBusy = !!nas && nas.total > 0;
  if (mode === "closed" || (!jobs.length && !nasBusy)) return null;
  const busy = jobs.filter((j) => j.state === "running").length + (nasBusy ? 1 : 0);
  const failed = jobs.filter((j) => j.state === "failed").length;
  const min = mode === "min";
  return (
    <div className="fixed bottom-3 right-3 z-30 w-[calc(100vw-65px)] overflow-hidden rounded-xl border border-border bg-card shadow-2xl sm:bottom-4 sm:right-4 sm:w-[360px]" role="status">
      <div className={`flex h-12 items-center gap-2 bg-muted/60 pl-4 pr-2 ${min ? "" : "border-b border-border"}`}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <CircleCheck className="h-4 w-4 text-ok" />}
        <span className="flex-1 text-sm font-medium">
          {busy ? `처리 중 ${busy}개` : "모두 처리했어요"}
          <span className="ml-1.5 font-normal text-muted-foreground">
            · 완료 {jobs.length - busy - failed}개{failed ? ` · 실패 ${failed}개` : ""}
          </span>
        </span>
        <button onClick={() => setMode(min ? "open" : "min")} className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent" aria-label={min ? "펼치기" : "접기"}>
          {min ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
        <button onClick={() => setMode("closed")} className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent" aria-label="닫기">
          <X className="h-4 w-4" />
        </button>
      </div>
      {!min && (
        <div className="scroll-thin max-h-72 divide-y divide-border overflow-auto">
          {nasBusy && (
            <div className="flex items-center gap-3 px-4 py-3">
              <HardDrive className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">NAS 글자 읽기 {nas!.done}/{nas!.total}</div>
                <div className="truncate text-xs text-muted-foreground">{nas!.current || "준비 중"} · 원본은 읽기만 해요</div>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full rounded-full bg-foreground/70" style={{ width: `${(nas!.done / nas!.total) * 100}%` }} />
                </div>
              </div>
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          )}
          {jobs.map((j) => {
            const { Icon } = KIND[j.kind];
            return (
              <div key={j.id} className="flex items-center gap-3 px-4 py-3">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{j.name}</div>
                  <div className={`truncate text-xs ${j.state === "failed" ? "text-bad" : "text-muted-foreground"}`}>{j.bookmarkId && j.state==="running" ? "저장됨 · 색인 중 · " : ""}{j.step}</div>
                </div>
                {j.bookmarkId && onOpen && <button className="rf-chip-btn" onClick={()=>onOpen(j.bookmarkId!)}>열기</button>}
                {j.state === "running" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                {j.state === "done" && <CircleCheck className="h-4 w-4 text-ok" />}
                {j.state === "failed" && <CircleAlert className="h-4 w-4 text-bad" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
