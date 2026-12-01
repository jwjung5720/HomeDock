import { ExternalLink, FileText, Loader2, Maximize2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ItemDetail } from "../../shared/types.ts";
import { api, todosApi } from "../api.ts";
import { fmtDate, KIND, Source } from "./ui.tsx";

/** A light preview: look, then close (Esc, ✕, or a click outside). "자세히" opens the full viewer. */
export default function QuickLook({ id, why, onClose, onFull }: { id: string; why?: string; onClose: () => void; onFull: (id: string) => void }) {
  const [d, setD] = useState<ItemDetail | null>(null);
  const [err, setErr] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setD(null);
    api.item(id, "").then(
      (x) => {
        setD(x);
        void todosApi.opened(x.id, x.title).catch(() => {}); // history only: a failed write must not break opening
      },
      (e) => setErr(e.message),
    );
  }, [id]);
  useEffect(() => {
    closeRef.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    addEventListener("keydown", k, true);
    return () => removeEventListener("keydown", k, true);
  }, [onClose]);

  const ok = d?.where.state === "ok";
  const text = d?.text?.replace(/\s+\n/g, "\n").trim().slice(0, 900);
  const Icon = d ? KIND[d.kind].Icon : FileText;
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/30 p-0 sm:place-items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={d?.title || "미리보기"} className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:max-w-xl sm:rounded-2xl">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{d?.title || "불러오는 중…"}</div>
            {d && (
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <Source item={d} />
                <span className="shrink-0">· {fmtDate(d.createdAt)}</span>
              </div>
            )}
          </div>
          <button ref={closeRef} onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="닫기 (Esc)" title="닫기 (Esc)">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-auto">
          {err && <p className="p-6 text-sm text-bad">{err}</p>}
          {!d && !err && (
            <div className="grid h-40 place-items-center text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          )}
          {d && (
            <div className="space-y-3 p-4">
              {why && <p className="text-xs text-muted-foreground">{why}</p>}
              {d.thumb && ok && <img src={d.thumb} alt="" className="max-h-72 w-full rounded-lg border border-border bg-muted object-contain" />}
              {text ? (
                <p className="max-h-60 overflow-hidden whitespace-pre-line text-sm leading-6 text-foreground/85 [mask-image:linear-gradient(to_bottom,black_80%,transparent)]">{text}</p>
              ) : (
                !d.thumb && <p className="text-sm text-muted-foreground">미리 볼 글자가 없어요</p>
              )}
              {d.summary && <p className="rounded-md bg-muted/60 p-3 text-sm">{d.summary}</p>}
            </div>
          )}
        </div>
        {d && (
          <div className="flex gap-2 border-t border-border p-3">
            <button onClick={() => onFull(d.id)} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md border border-border text-sm hover:bg-accent">
              <Maximize2 className="h-4 w-4" />
              자세히
            </button>
            {d.original && ok && (
              <a href={d.original} target="_blank" rel="noreferrer" className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary text-sm font-medium text-primary-foreground">
                <ExternalLink className="h-4 w-4" />
                {d.kind === "link" ? "웹에서 열기" : "원본 열기"}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
