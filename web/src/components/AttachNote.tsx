import { Loader2, NotebookPen, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { evidenceMarkdown } from "../../shared/evidence.ts";
import { noteTitle, type NoteSummary } from "../../shared/notes.ts";
import { notesApi } from "../api.ts";
import { syncs } from "../notesClient.ts";

/** remembered across viewers: the note evidence was last added to comes first */
let lastNote: string | null = null;
export const rememberNote = (id: string) => (lastNote = id);

/**
 * Add the chosen place to a note: the quote and an in-app link back to it (same address as the sentence search).
 * The text goes through the note's own save queue, so it can't overwrite edits that are still being saved.
 */
export default function AttachNote({ itemId, title, revision, hit, activeNoteId, onOpenNote, desk }: { itemId: string; title: string; revision: string; hit: { start: number; end: number; quote: string; page?: number | null; line?: number }; activeNoteId?: string | null; onOpenNote?: (id: string) => void;
  /** the desk draft beside the source: quoting saves it as a memo (once) with the quote at its caret; gives the memo id */
  desk?: (md: string) => Promise<string> }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<NoteSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; title: string } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setDone(null);
    setErr("");
  }, [itemId, hit.start, hit.end, revision]);
  useEffect(() => {
    if (!open) return;
    notesApi.list("", { limit: 6 }).then(
      (r) => {
        const ns = r.notes;
        const i = lastNote ? ns.findIndex((n) => n.id === lastNote) : -1;
        setList(i > 0 ? [ns[i], ...ns.slice(0, i), ...ns.slice(i + 1)] : ns);
      },
      (e) => setErr(e.message),
    );
  }, [open]);

  const md = evidenceMarkdown({ itemId, title, revision, hit: { start: hit.start, end: hit.end, quote: hit.quote, page: hit.page ?? null, line: hit.line ?? 1 } });
  const attach = async (id: string | null) => {
    setBusy(true);
    setErr("");
    try {
      let target = id;
      if (!target) {
        const n = await notesApi.create({ title: `${title} 메모`.slice(0, 200) });
        syncs.get(n.id).seed(n);
        target = n.id;
      }
      const s = syncs.get(target);
      await s.append(md, activeNoteId === target);
      if (s.state.status === "conflict" || s.state.status === "error" || s.state.status === "missing") throw new Error(s.state.status === "missing" ? "메모가 지워졌어요" : "붙였지만 아직 저장하지 못했어요. 메모를 열어 확인해 주세요");
      lastNote = target;
      setDone({ id: target, title: noteTitle(s.state.draft?.title ?? "") });
      if (activeNoteId === target) dispatchEvent(new CustomEvent("refind:back-to-note", { detail: target }));
      setOpen(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toDesk = async () => {
    if (!desk) return;
    setBusy(true);
    setErr("");
    try {
      const id = await desk(md);
      lastNote = id;
      setDone({ id, title: noteTitle(syncs.peek(id)?.state.draft?.title ?? "") });
    } catch (e) {
      setErr(`메모로 저장하지 못했어요: ${(e as Error).message}. 쓰던 글은 그대로 있어요`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2">
      {!done && desk && !activeNoteId ? (
        <div className="flex flex-wrap items-center gap-2">
          <button disabled={busy} onClick={() => void toDesk()} title="작성 데스크의 글을 메모로 저장하고, 쓰던 자리에 이 문장을 인용해요"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <NotebookPen className="h-3.5 w-3.5" />}작성 중인 메모에 인용
          </button>
          <button disabled={busy} onClick={() => setOpen((o) => !o)} aria-expanded={open} className="h-9 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">다른 메모에</button>
        </div>
      ) : done ? (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-ok">
          ‘{done.title}’에 붙였어요
          {onOpenNote && done.id !== activeNoteId && (
            <button onClick={() => onOpenNote(done.id)} className="font-medium text-foreground underline underline-offset-2">
              메모 열기
            </button>
          )}
        </p>
      ) : (
        <button disabled={busy} onClick={() => activeNoteId ? void attach(activeNoteId) : setOpen((o) => !o)} aria-expanded={activeNoteId ? undefined : open} className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium disabled:opacity-60 ${activeNoteId ? "bg-primary text-primary-foreground hover:opacity-90" : "border border-border bg-background hover:bg-accent"}`}>
          <NotebookPen className="h-3.5 w-3.5" />
          {activeNoteId ? "이 메모에 인용" : "메모에 붙이기"}
        </button>
      )}
      {open && (
        <div className="mt-2 rounded-lg border border-border bg-background p-1.5 shadow-sm" role="menu" aria-label="붙일 메모">
          {!list && !err && <p className="px-2 py-1.5 text-xs text-muted-foreground">불러오는 중…</p>}
          {list?.map((n) => (
            <button key={n.id} role="menuitem" disabled={busy} onClick={() => attach(n.id)} className="block w-full truncate rounded px-2 py-2 text-left text-sm hover:bg-accent disabled:opacity-50">
              {noteTitle(syncs.peek(n.id)?.state.draft?.title ?? n.title)}
            </button>
          ))}
          <button role="menuitem" disabled={busy} onClick={() => attach(null)} className="flex w-full items-center gap-1.5 rounded px-2 py-2 text-left text-sm font-medium hover:bg-accent disabled:opacity-50">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}새 메모로 붙이기
          </button>
        </div>
      )}
      {err && <p className="mt-1 text-xs text-bad">{err}</p>}
    </div>
  );
}
