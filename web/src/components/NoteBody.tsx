import { taskShortcut } from "../../shared/taskShortcut.ts";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { notesApi } from "../api.ts";
import { captureMarkdown } from "../noteCapture.ts";
import type { NoteSync } from "../noteSync.ts";
import { type EvidenceRef } from "../../shared/evidence.ts";
import { noteTitle, type NoteSummary } from "../../shared/notes.ts";

const Markdown = lazy(() => import("./NoteMarkdown.tsx"));

const formats = [
  ["제목", "## "], ["목록", "- "], ["할 일", "- [ ] "], ["인용", "> "], ["코드", "```"],
] as const;
/** a line's Markdown mark: indent, then heading, quote, task, bullet or number */
const LINE_MARK = /^(\s*)(#{1,6} |> ?|[-*+] \[[ xX]\] |\[[ xX]\] |[-*+] |\d+[.)] )/;
const sameMark = (mark: string, prefix: string) =>
  mark === prefix || (/^(?:[-*+] )?\[[ xX]\] $/.test(mark) && prefix === "- [ ] ") || (/^[-*+] $/.test(mark) && prefix === "- ") || (mark.trim() === ">" && prefix === "> ");
const btn = "min-h-9 rounded-md px-2.5 text-sm hover:bg-accent focus-visible:outline-primary";

export default function NoteBody({ body, sync, input, onSearch, onOpenNote, onOpenEvidence }: {
  body: string; sync: NoteSync; input: RefObject<HTMLTextAreaElement | null>;
  onOpenNote: (id: string) => void; onSearch: () => void; onOpenEvidence: (ref: EvidenceRef) => void;
}) {
  const [preview, setPreview] = useState(false);
  const [menu, setMenu] = useState<"format" | "notes" | null>(null);
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(0);
  const formatMenu = useRef<HTMLDivElement>(null);
  // "/" at the start of a line: the formats, narrowed by what follows ("/할"), picked with ↑ ↓ and Enter
  // while the caret stays in the text (as in Notion); "@": the memo list, the same keys in its search box
  const [slash, setSlash] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  const shownFormats = slash === null ? formats : formats.filter(([label]) => label.includes(slash));
  const noteTrigger = useRef<number | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const lines = preview ? body.split("\n") : [];
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || preview) return;
    el.style.height = "0px";
    el.style.height = Math.max(320, el.scrollHeight) + "px";
    if (sync.cursor !== null) el.setSelectionRange(sync.cursor, sync.cursor);
    const box = el.closest("[data-scroll]");
    try { if (box) box.scrollTop = Number(sessionStorage.getItem("refind-note-scroll:" + sync.id)) || 0; } catch {}
    const saveScroll = () => {
      try { sessionStorage.setItem("refind-note-scroll:" + sync.id, String(box?.scrollTop ?? 0)); } catch {}
    };
    box?.addEventListener("scroll", saveScroll);
    return () => box?.removeEventListener("scroll", saveScroll);
  }, [sync, input, preview]);
  // after a quote is added from the source beside the note, go back to the sentence being written
  useEffect(() => {
    const back = (e: Event) => {
      const el = input.current;
      if ((e as CustomEvent<string>).detail !== sync.id || !el || preview) return;
      requestAnimationFrame(() => {
        if (!el.isConnected) return;
        const at = Math.min(sync.cursor ?? el.value.length, el.value.length);
        el.focus({ preventScroll: true });
        el.setSelectionRange(at, at);
      });
    };
    addEventListener("refind:back-to-note", back);
    return () => removeEventListener("refind:back-to-note", back);
  }, [sync, input, preview]);
  useEffect(() => {
    if (menu !== "notes") return;
    const ac = new AbortController();
    const timer = setTimeout(() => {
      notesApi.list(query, {limit: 12, signal: ac.signal}).then(r => {
        if (!ac.signal.aborted) setNotes(r.notes.filter(n => n.id !== sync.id));
      }).catch(e => { if (!ac.signal.aborted) setError(e.message); });
    }, 120);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [menu, query, sync.id]);

  function replace(text: string, start: number, end: number, caret = start + text.length) {
    const current = sync.state.draft?.body;
    if (current === undefined) return;
    // through the browser's own editing, so Ctrl+Z undoes a format or a moved line like typing
    // (the input event it fires saves the text through onChange)
    const box = input.current;
    if (box?.isConnected && !box.hidden && box.value === current) {
      box.focus();
      box.setSelectionRange(start, end);
      if (document.execCommand("insertText", false, text) && box.value === current.slice(0, start) + text + current.slice(end)) {
        sync.rememberCursor(caret);
        box.setSelectionRange(caret, caret);
        setMenu(null);
        return;
      }
    }
    sync.edit({body: current.slice(0, start) + text + current.slice(end)});
    sync.rememberCursor(caret);
    const el = input.current;
    if (el) requestAnimationFrame(() => {
      if (!el.isConnected) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
    setMenu(null);
  }
  function format(prefix: string) {
    const el = input.current;
    if (!el) return;
    const start = body.slice(0, el.selectionStart).lastIndexOf("\n") + 1;
    const end = el.selectionEnd;
    const selected = body.slice(start, end);
    const text = /^\/[^\s/]*$/.test(selected) ? "" : selected;
    if (prefix === "```") {
      const fence = "`".repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), m => m[0].length + 1)));
      replace(fence + "\n" + text + "\n" + fence, start, end, start + fence.length + 1 + text.length);
    } else {
      // a line that already has a mark gets this one instead (a task stays one task, not "- [ ] - [ ]");
      // choosing the mark it already has takes it off, like a toggle
      const lines = text.split("\n");
      const marks = lines.map(line => line.match(LINE_MARK));
      const off = marks.some(Boolean) && marks.every((m, i) => m ? sameMark(m[2], prefix) : !lines[i].trim());
      replace(lines.map((line, i) => {
        const m = marks[i];
        if (!m) return off ? line : prefix + line;
        return m[1] + (off ? "" : prefix) + line.slice(m[0].length);
      }).join("\n"), start, end);
    }
  }
  function linkNote(n: NoteSummary) {
    const at = input.current?.selectionEnd ?? body.length;
    replace("[" + noteTitle(n.title).replace(/[\[\]\\]/g, " ") + "](#view=notes&note=" + encodeURIComponent(n.id) + ")", noteTrigger.current === at - 1 && body[at - 1] === "@" ? at - 1 : at, at);
  }
  function moveLines(direction: -1 | 1) {
    const el = input.current;
    if (!el) return;
    const start = body.slice(0, el.selectionStart).lastIndexOf("\n") + 1;
    const last = Math.max(el.selectionStart, el.selectionEnd - 1);
    const nextBreak = body.indexOf("\n", last);
    const end = nextBreak < 0 ? body.length : nextBreak;
    const block = body.slice(start, end);
    if (direction < 0 && start > 0) {
      const previous = body.slice(0, start - 1).lastIndexOf("\n") + 1;
      replace(block + "\n" + body.slice(previous, start - 1), previous, end, previous + block.length);
    } else if (direction > 0 && end < body.length) {
      const after = body.indexOf("\n", end + 1);
      const stop = after < 0 ? body.length : after;
      replace(body.slice(end + 1, stop) + "\n" + block, start, stop, stop);
    }
  }
  async function pasteImages(files: File[], at: number) {
    setUploading(n => n + 1);
    setError("");
    try {
      let expected = body;
      for (const file of files) {
        const md = await captureMarkdown(file);
        const current = sync.state.draft?.body;
        if (current === undefined || sync.state.status === "missing") return;
        const pos = current === expected ? at : Math.min(sync.cursor ?? current.length, current.length);
        expected = current.slice(0, pos) + md + current.slice(pos);
        at = pos + md.length;
        sync.rememberCursor(at);
        sync.edit({body: expected});
        const el = input.current;
        if (el && document.activeElement === el) requestAnimationFrame(() => el.setSelectionRange(at, at));
      }
    } catch (e) { setError((e as Error).message); }
    finally { setUploading(n => n - 1); }
  }
  function toggleTask(line: number) {
    const lines = body.split("\n");
    lines[line] = lines[line].replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/, (_, a, checked, b) => a + (checked === " " ? "x" : " ") + b);
    sync.edit({body: lines.join("\n")});
  }
  return <div className="mt-5">
    <div className="flex flex-wrap items-center gap-1 border-y border-border py-1.5">
      {!preview && <>
        <button className={btn} aria-expanded={menu === "format"} onClick={() => { setSlash(null); setMenu(menu === "format" ? null : "format"); }}>서식 ▾</button>
        <button className={btn} onClick={onSearch}>자료 인용</button>
        <button className={btn} onClick={() => filePicker.current?.click()}>이미지</button>
        <input hidden type="file" accept="image/*" multiple ref={filePicker} onChange={e => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) void pasteImages(files, input.current?.selectionEnd ?? body.length);
          e.target.value = "";
        }}/>
        <button className={btn} aria-expanded={menu === "notes"} onClick={() => {noteTrigger.current = null; setQuery(""); setNotes([]); setPick(0); setMenu(menu === "notes" ? null : "notes");}}>메모 연결</button>
      </>}
      <details className="relative ml-auto">
        <summary className={btn + " inline-flex cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden"} title="단축키">단축키</summary>
        <dl className="absolute right-0 z-20 mt-1 grid w-72 grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-lg border border-border bg-background p-3 text-sm shadow-lg">
          {([["/", "줄 맨 앞에서: 서식 고르기"], ["@", "다른 메모 연결"], ["Ctrl K", "자료·메모 찾기, 명령"], ["Alt ↑ ↓", "줄 위아래로 옮기기"], ["Ctrl Alt 2", "제목으로"], ["Ctrl Z", "되돌리기 (서식도)"], ["Ctrl B", "옆 패널 접기·펴기"], ["F2 · Delete", "메모 목록에서 이름 바꾸기 · 휴지통"]] as const).map(([k, v]) => (
            <div key={k} className="contents"><dt><kbd className="whitespace-nowrap rounded border border-border bg-muted px-1.5 py-0.5 text-xs">{k}</kbd></dt><dd className="break-keep text-muted-foreground">{v}</dd></div>
          ))}
        </dl>
      </details>
      <button className={btn} aria-pressed={preview} onClick={() => {setMenu(null); setPreview(!preview);}}>{preview ? "편집" : "미리보기"}</button>
    </div>
    {menu === "format" && <div ref={formatMenu} role={slash !== null ? "listbox" : undefined} aria-label="서식" className="flex flex-wrap items-center gap-1 border-b border-border py-1">{shownFormats.map(([label, prefix], i) =>
      <button key={label} role={slash !== null ? "option" : undefined} aria-selected={slash !== null ? i === pick : undefined} className={btn + (slash !== null && i === pick ? " bg-accent" : "")} onMouseDown={e => e.preventDefault()} onClick={() => format(prefix)}>{label}</button>)}
      {slash === null && <><button className={btn} onClick={() => moveLines(-1)}>줄 위로</button>
      <button className={btn} onClick={() => moveLines(1)}>줄 아래로</button></>}
      {slash !== null && (shownFormats.length ? <span className="px-1 text-xs text-muted-foreground">↑↓ 고르고 Enter · Esc 닫기</span> : <span className="px-1 text-xs text-muted-foreground">맞는 서식이 없어요</span>)}</div>}
    {menu === "notes" && <div className="rounded-md border border-border p-2">
      <input autoFocus aria-label="연결할 메모 검색" placeholder="메모 제목이나 내용 검색 · ↑↓ 고르고 Enter" className="w-full bg-transparent p-2" value={query} onChange={e => { setQuery(e.target.value); setPick(0); }} onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { setMenu(null); input.current?.focus(); }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setPick(p => Math.max(0, Math.min(notes.length - 1, p + (e.key === "ArrowDown" ? 1 : -1)))); }
        else if (e.key === "Enter") { e.preventDefault(); if (notes[pick]) linkNote(notes[pick]); }
      }}/>
      {notes.map((n, i) => <button key={n.id} aria-selected={i === pick} className={btn + " block" + (i === pick ? " bg-accent" : "")} onClick={() => linkNote(n)}>{noteTitle(n.title)}</button>)}
      {!notes.length && <p className="p-2 text-xs text-muted-foreground">표시할 메모가 없어요.</p>}
    </div>}
    {uploading > 0 && <p role="status">캡처를 저장하고 있어요…</p>}
    {error && <p role="alert" className="text-sm text-bad">{error}</p>}
    <textarea hidden={preview} ref={input} value={body} onSelect={e => sync.rememberCursor(e.currentTarget.selectionEnd)} onBlur={e => sync.rememberCursor(e.currentTarget.selectionEnd)}
      onChange={e => {
        // "[] " or "[ ] " typed at the start of a line becomes a task (- [ ] ), as in Notion
        const el = e.target;
        const task = (e.nativeEvent as InputEvent).inputType === "insertText" ? taskShortcut(el.value, el.selectionEnd) : null;
        if (task) { sync.edit({body: task.value}); sync.rememberCursor(task.caret); requestAnimationFrame(() => el.setSelectionRange(task.caret, task.caret)); return; }
        sync.edit({body:e.target.value}); const before = e.target.value.slice(0,e.target.selectionEnd); if (/(?:^|\s)@$/.test(before)) {
          noteTrigger.current = before.length - 1; setQuery(""); setNotes([]); setPick(0); setMenu("notes");
        } else { const m = before.match(/(?:^|\n)\/([^\s/]*)$/); setSlash(m ? m[1] : null); setPick(0); setMenu(m ? "format" : null); } }}
      onPaste={e => {const images = Array.from(e.clipboardData.files).filter(f => f.type.startsWith("image/")); if (images.length) {e.preventDefault(); void pasteImages(images,e.currentTarget.selectionEnd);}}}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") setMenu(null);
        if (menu === "format" && slash !== null && shownFormats.length) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault(); setPick(p => (p + (e.key === "ArrowDown" ? 1 : shownFormats.length - 1)) % shownFormats.length); return;
          }
          if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); format(shownFormats[Math.min(pick, shownFormats.length - 1)][1]); return; }
        }
        if (e.key === "ArrowDown" && menu === "format") {
          e.preventDefault(); formatMenu.current?.querySelector("button")?.focus(); return;
        }
        if (e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault(); moveLines(e.key === "ArrowUp" ? -1 : 1); return;
        }
        const el = e.currentTarget;
        if (e.key === "Enter" && !e.shiftKey && el.selectionStart === el.selectionEnd) {
          const before = body.slice(0, el.selectionStart);
          const line = before.slice(before.lastIndexOf("\n") + 1);
          const marker = line.match(/^(\s*)([-*+] )(\[[ xX]\] )?(.*)$/);
          const fences = before.match(/^\s*(?:`{3,}|~{3,})/gm);
          if (marker && !((fences?.length ?? 0) % 2)) {
            e.preventDefault();
            if (marker[4].trim()) replace("\n" + marker[1] + marker[2] + (marker[3] ? "[ ] " : ""), el.selectionEnd, el.selectionEnd);
            else replace("", el.selectionEnd - line.length, el.selectionEnd);
          }
        }
        if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === "Digit2") {e.preventDefault(); format("## ");}
      }}
      placeholder="내용을 적으세요. / 서식 · @ 메모 연결" aria-label="본문 (Markdown)" spellCheck={false}
      className={(preview ? "hidden" : "block") + " mt-5 min-h-80 w-full resize-none overflow-hidden bg-transparent text-base leading-8 outline-none placeholder:text-muted-foreground/70"}/>
    {preview && <article className="rf-note-preview">
      <Suspense fallback={<p role="status">미리보기 여는 중…</p>}><Markdown onOpenNote={onOpenNote} onOpenEvidence={onOpenEvidence} components={{
        img: ({src,alt}) => typeof src === "string" && /^\/api\/assets\/[\w-]+$/.test(src) ? <img src={src} alt={alt || "캡처"} /> : <span>{alt || "외부 이미지"}</span>,
        li: ({node,children,className}) => {
          const line = (node?.position?.start.line ?? 0) - 1;
          const task = lines[line]?.match(/^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s*(.*)/);
          if (className?.includes("task-list-item") && task) {
            const checked = task[1].toLowerCase() === "x";
            return <li className="task-list-item"><input type="checkbox" className="mr-2" checked={checked}
              aria-label={task[2] || "할 일"} onChange={() => toggleTask(line)} />{children}</li>;
          }
          return <li>{children}</li>;
        }, input: () => null
      }}>{body}</Markdown></Suspense>
      {!body && <p className="text-muted-foreground">메모가 비어 있어요.</p>}
    </article>}
  </div>;
}
