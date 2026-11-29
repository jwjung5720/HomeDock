// "이 자료를 인용한 메모": for the source on screen, the memos that cite it and, for each citation, the writer's
// paragraph that rests on it. Before handing in work, checking an old or changed source starts here.
// ReFind only knows that the paragraph cites this source; whether the sentence still holds is the writer's call.
import { ChevronRight, NotebookPen } from "lucide-react";
import { useEffect, useState } from "react";
import type { CitingParagraph } from "../../shared/citing.ts";
import { noteTitle } from "../../shared/notes.ts";
import { notesApi } from "../api.ts";
import { ago, syncs } from "../notesClient.ts";

type Row = { id: string; title: string; updatedAt: string; cites: CitingParagraph[] };

export default function CitedIn({ itemId, onOpenAt }: { itemId: string; onOpenAt: (noteId: string, line: number) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => notesApi.citing(itemId).then((r) => live && setRows(r.notes), () => live && setRows([]));
    void load();
    // a quote added or removed in any memo (here or in another view) shows up without reopening the source
    const off = syncs.onSaved(() => {
      clearTimeout(timer);
      timer = setTimeout(load, 400);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      off();
    };
  }, [itemId]);
  const count = rows?.reduce((n, r) => n + r.cites.length, 0) ?? 0;
  if (!rows || !count) return null;
  return (
    <section aria-label="이 자료를 인용한 메모" className="shrink-0 border-b border-border bg-background text-sm">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-accent sm:px-4">
        <ChevronRight className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />
        <NotebookPen className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="font-medium">이 자료를 인용한 문단</span>
        <span className="text-muted-foreground">메모 {rows.length}개 · {count}곳</span>
      </button>
      {open && (
        <ul className="scroll-thin max-h-[40vh] space-y-3 overflow-auto px-3 pb-3 sm:px-4">
          {rows.map((r) => (
            <li key={r.id}>
              <p className="mb-1 flex items-baseline gap-2 text-xs text-muted-foreground">
                <b className="min-w-0 truncate font-semibold text-foreground">{noteTitle(r.title)}</b>
                <span className="shrink-0">{ago(r.updatedAt)} 고침</span>
              </p>
              <ul className="space-y-1.5">
                {r.cites.map((c, i) => (
                  <li key={i}>
                    <button onClick={() => onOpenAt(r.id, c.line)} title={`메모의 ${c.line}줄을 열어요`}
                      className="block w-full rounded-md border border-border px-2.5 py-2 text-left hover:border-primary/50 hover:bg-accent">
                      {c.context ? <span className="line-clamp-3 leading-relaxed">{c.context}</span> : <span className="text-muted-foreground">(인용만 있고 앞 문단이 없어요)</span>}
                      {c.quote && <span className="mt-1 line-clamp-2 border-l-2 border-hl pl-2 text-xs text-muted-foreground">{c.quote}</span>}
                      <span className="mt-1 block text-[11px] text-muted-foreground">{c.label} · 메모 {c.line}줄</span>
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
