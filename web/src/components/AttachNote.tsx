import { Loader2, NotebookPen, Plus } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { pickedRange } from "../../shared/quoteRange.ts";
import { hitAt } from "../../shared/locate.ts";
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
/** A dragged range as a place: its words, line and (in a PDF's text) page, worked out like any found place. */
function placeOf(text: string | null, hit: { start: number; quote: string; line?: number; page?: number | null }, r: { start: number; end: number }) {
  if (text) return hitAt(text, r.start, r.end);
  const from = r.start - hit.start;
  return { start: r.start, end: r.end, quote: hit.quote.slice(from, from + r.end - r.start), line: (hit.line ?? 1) + (hit.quote.slice(0, from).match(/\n/g)?.length ?? 0), page: hit.page ?? null };
}

export default function AttachNote({ itemId, title, revision, hit, activeNoteId, onOpenNote, desk, pickFrom, pickText, editorPick }: { itemId: string; title: string; revision: string; hit: { start: number; end: number; quote: string; page?: number | null; line?: number }; activeNoteId?: string | null; onOpenNote?: (id: string) => void;
  /** the desk draft beside the source: quoting saves it as a memo (once) with the quote at its caret; gives the memo id */
  desk?: (md: string) => Promise<string>;
  /** the shown quote: dragging over part of it quotes only that part */
  pickFrom?: RefObject<HTMLElement | null>;
  /** the original's text on screen and its raw text: dragging over any part of it quotes that part */
  pickText?: { box: RefObject<HTMLElement | null>; text: string };
  editorPick?: { text: string; range: { start: number; end: number } } }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<NoteSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; title: string } | null>(null);
  const [err, setErr] = useState("");
  // the dragged part, as offsets into the original's raw text
  const [picked, setPicked] = useState<{ start: number; end: number } | null>(null);
  useEffect(() => {
    setDone(null);
    setErr("");
    setPicked(null);
  }, [itemId, hit.start, hit.end, revision]);
  useEffect(() => {
    if (!pickFrom && !pickText) return;
    const onSel = () => {
      const sel = getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return setPicked(null);
      const r = sel.getRangeAt(0);
      const within = (box: HTMLElement | null | undefined) => !!box && box.contains(r.startContainer) && box.contains(r.endContainer);
      const near = (box: HTMLElement) => { const lead = document.createRange(); lead.setStart(box, 0); lead.setEnd(r.startContainer, r.startOffset); return lead.toString().length; };
      const quoteBox = pickFrom?.current, textBox = pickText?.box.current;
      if (quoteBox && within(quoteBox)) {
        const p = pickedRange(hit.quote, sel.toString(), near(quoteBox));
        return setPicked(p && { start: hit.start + p.from, end: hit.start + p.to });
      }
      if (pickText && textBox && within(textBox)) {
        const p = pickedRange(pickText.text, sel.toString(), near(textBox));
        return setPicked(p && { start: p.from, end: p.to });
      }
      setPicked(null);
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, [pickFrom, pickText, hit.quote, hit.start]);
  // the memo's title as it is now (it may be renamed after the quote was added)
  const [, redraw] = useState(0);
  useEffect(() => (done ? syncs.get(done.id).subscribe(() => redraw((n) => n + 1)) : undefined), [done]);
  const doneTitle = done ? noteTitle(syncs.peek(done.id)?.state.draft?.title ?? done.title) : "";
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

  const selection = picked ?? editorPick?.range;
  const use = selection ? placeOf(pickText?.text ?? editorPick?.text ?? null, hit, selection) : { start: hit.start, end: hit.end, quote: hit.quote, line: hit.line ?? 1, page: hit.page ?? null };
  const md = evidenceMarkdown({ itemId, title, revision, hit: use });
  const keep = (e: React.MouseEvent) => e.preventDefault(); // pressing a button keeps the dragged part selected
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
    if (!desk || busy) return;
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
          <button disabled={busy} onMouseDown={keep} onClick={() => void toDesk()} title="작성 데스크의 글을 메모로 저장하고, 쓰던 자리에 이 문장을 인용해요"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <NotebookPen className="h-3.5 w-3.5" />}작성 중인 메모에 인용
          </button>
          <button disabled={busy} onMouseDown={keep} onClick={() => setOpen((o) => !o)} aria-expanded={open} className="h-9 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">다른 메모에</button>
        </div>
      ) : done ? (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-ok">
          ‘{doneTitle}’에 붙였어요
          {onOpenNote && done.id !== activeNoteId && (
            <button onClick={() => onOpenNote(done.id)} className="font-medium text-foreground underline underline-offset-2">
              메모 열기
            </button>
          )}
        </p>
      ) : (
        <button disabled={busy} onMouseDown={keep} onClick={() => activeNoteId ? void attach(activeNoteId) : setOpen((o) => !o)} aria-expanded={activeNoteId ? undefined : open} className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium disabled:opacity-60 ${activeNoteId ? "bg-primary text-primary-foreground hover:opacity-90" : "border border-border bg-background hover:bg-accent"}`}>
          <NotebookPen className="h-3.5 w-3.5" />
          {activeNoteId ? "이 메모에 인용" : "메모에 붙이기"}
        </button>
      )}
      {open && (
        <div className="mt-2 rounded-lg border border-border bg-background p-1.5 shadow-sm" role="menu" aria-label="붙일 메모">
          {!list && !err && <p className="px-2 py-1.5 text-xs text-muted-foreground">불러오는 중…</p>}
          {list?.map((n) => (
            <button key={n.id} role="menuitem" disabled={busy} onMouseDown={keep} onClick={() => attach(n.id)} className="block w-full truncate rounded px-2 py-2 text-left text-sm hover:bg-accent disabled:opacity-50">
              {noteTitle(syncs.peek(n.id)?.state.draft?.title ?? n.title)}
            </button>
          ))}
          <button role="menuitem" disabled={busy} onMouseDown={keep} onClick={() => attach(null)} className="flex w-full items-center gap-1.5 rounded px-2 py-2 text-left text-sm font-medium hover:bg-accent disabled:opacity-50">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}새 메모로 붙이기
          </button>
        </div>
      )}
      {pickFrom && !done && (
        <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
          {selection ? `고른 부분만 인용해요 · ${use.quote.length}자` : hit.quote.length > 60 ? `일부만 인용하려면 ${pickText ? "원문에서" : "위 글에서"} 그 부분을 드래그하세요` : ""}
        </p>
      )}
      {err && <p className="mt-1 text-xs text-bad">{err}</p>}
    </div>
  );
}
