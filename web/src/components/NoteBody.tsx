import { taskShortcut } from "../../shared/taskShortcut.ts";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { EditorState, Prec, Transaction, Annotation } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { bodyEditor, type BodyEditor } from "../bodyEditor.ts";
import { diffChange, editorTheme, linkAt, livePreview } from "../livePreview.ts";
import { classifyNoteLink } from "../../shared/noteLink.ts";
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
/** a change that came from outside the editor (another tab, a quote from the source pane, a restore) */
const external = Annotation.define<boolean>();
const btn = "min-h-9 rounded-md px-2.5 text-sm hover:bg-accent focus-visible:outline-primary";

export default function NoteBody({ body, sync, input, onSearch, onOpenNote, onOpenEvidence }: {
  body: string; sync: NoteSync; input: RefObject<BodyEditor | null>;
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
  // what the editor's keys and its typing need from this render (the editor itself is made once per memo)
  const live = useRef<{ onInput: (v: EditorView) => void; onKey: (e: KeyboardEvent) => boolean; onPaste: (e: ClipboardEvent) => boolean; onLink: (h: string, e: MouseEvent) => void }>(
    { onInput: () => {}, onKey: () => false, onPaste: () => false, onLink: () => {} });
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: sync.state.draft?.body ?? body,
        selection: sync.cursor !== null ? { anchor: Math.min(sync.cursor, (sync.state.draft?.body ?? body).length) } : undefined,
        extensions: [
          Prec.highest(EditorView.domEventHandlers({
            keydown: (e) => live.current.onKey(e),
            paste: (e) => live.current.onPaste(e),
          })),
          history(),
          // Enter continues a list (an empty item ends it, without the blank line a "loose" list would get)
          keymap.of([{ key: "Enter", run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) }, { key: "Backspace", run: deleteMarkupBackward }, ...defaultKeymap, ...historyKeymap]),
          markdown({ base: markdownLanguage, addKeymap: false }),
          EditorView.lineWrapping,
          placeholder("내용을 적으세요. / 서식 · @ 메모 연결 · [] 할 일"),
          EditorView.contentAttributes.of({ "aria-label": "본문 (Markdown)", spellcheck: "false", "aria-multiline": "true" }),
          livePreview((href, e) => live.current.onLink(href, e)),
          editorTheme,
          EditorView.updateListener.of((u) => {
            const isExternal = u.transactions.some((t) => t.annotation(external));
            if (u.docChanged && !isExternal) {
              sync.edit({ body: u.state.doc.toString() });
              if (u.transactions.some((t) => t.isUserEvent("input.type") || t.isUserEvent("input.paste") || t.isUserEvent("delete"))) live.current.onInput(u.view);
            }
            if (!isExternal && (u.selectionSet || u.docChanged || (u.focusChanged && !u.view.hasFocus))) sync.rememberCursor(u.state.selection.main.head);
          }),
        ],
      }),
    });
    const el = bodyEditor(view);
    input.current = el;
    const box = host.current.closest("[data-scroll]");
    try { if (box) box.scrollTop = Number(sessionStorage.getItem("refind-note-scroll:" + sync.id)) || 0; } catch {}
    const saveScroll = () => {
      try { sessionStorage.setItem("refind-note-scroll:" + sync.id, String(box?.scrollTop ?? 0)); } catch {}
    };
    box?.addEventListener("scroll", saveScroll);
    return () => {
      box?.removeEventListener("scroll", saveScroll);
      if (input.current === el) input.current = null;
      view.destroy();
    };
  }, [sync]); // eslint-disable-line react-hooks/exhaustive-deps
  // the text changed elsewhere (a quote from the source beside the note, another tab, a restore): take it in
  useEffect(() => {
    const view = input.current?.view;
    if (!view) return;
    const now = view.state.doc.toString();
    if (now === body) return;
    const target = sync.cursor !== null ? Math.min(sync.cursor, body.length) : null;
    const selection = target !== null && target !== view.state.selection.main.head ? { anchor: target } : undefined;
    view.dispatch({ changes: diffChange(now, body), selection, annotations: [external.of(true), Transaction.addToHistory.of(false)] });
  }, [body, input, sync]);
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
    const view = input.current?.view;
    setMenu(null);
    if (!view) return;
    // one editor change, so Ctrl+Z undoes a format or a moved line like typing
    view.dispatch({ changes: { from: start, to: end, insert: text }, selection: { anchor: caret }, userEvent: "input.format", scrollIntoView: true });
    view.focus();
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
      const trailing = end < body.length && body[end] !== "\n" ? "\n" : "";
      replace(fence + "\n" + text + "\n" + fence + trailing, start, end, start + fence.length + 1 + text.length);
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
  /** bold or italic around the selection (or an empty pair to type into); the same again takes it off */
  function wrap(mark: string) {
    const el = input.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const v = el.value;
    const inner = v.slice(a, b);
    if (v.slice(a - mark.length, a) === mark && v.slice(b, b + mark.length) === mark && (mark === "**" || v.slice(a - 2, a) !== "**")) {
      el.view.dispatch({ changes: [{ from: a - mark.length, to: a }, { from: b, to: b + mark.length }], selection: { anchor: a - mark.length, head: b - mark.length }, userEvent: "input.format" });
    } else el.view.dispatch({ changes: { from: a, to: b, insert: mark + inner + mark }, selection: { anchor: a + mark.length, head: b + mark.length }, userEvent: "input.format" });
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
      let expected = input.current?.view.state.doc.toString() ?? body;
      for (const file of files) {
        const md = await captureMarkdown(file);
        const current = sync.state.draft?.body;
        if (current === undefined || sync.state.status === "missing") return;
        const view = input.current?.view;
        if (view && view.dom.isConnected) {
          const docStr = view.state.doc.toString();
          const pos = docStr === expected ? Math.min(at, docStr.length) : Math.min(view.state.selection.main.head, docStr.length);
          view.dispatch({ changes: { from: pos, to: pos, insert: md }, selection: { anchor: pos + md.length }, userEvent: "input.paste", scrollIntoView: true });
          expected = view.state.doc.toString();
          at = pos + md.length;
        } else {
          const pos = current === expected ? at : Math.min(sync.cursor ?? current.length, current.length);
          expected = current.slice(0, pos) + md + current.slice(pos);
          at = pos + md.length;
          sync.rememberCursor(at);
          sync.edit({body: expected});
        }
      }
    } catch (e) { setError((e as Error).message); }
    finally { setUploading(n => n - 1); }
  }
  function toggleTask(line: number) {
    const lines = body.split("\n");
    lines[line] = lines[line].replace(/^(\s*(?:>+\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/, (_, a, checked, b) => a + (checked === " " ? "x" : " ") + b);
    sync.edit({body: lines.join("\n")});
  }
  live.current = {
    onInput(view) {
      const value = view.state.doc.toString();
      const caret = view.state.selection.main.head;
      // "[] " or "[ ] " typed at the start of a line becomes a task (- [ ] ), as in Notion
      const task = taskShortcut(value, caret);
      if (task) { view.dispatch({ changes: diffChange(value, task.value), selection: { anchor: task.caret }, userEvent: "input.task" }); return; }
      const before = value.slice(0, caret);
      if (/(?:^|\s)@$/.test(before)) {
        noteTrigger.current = before.length - 1; setQuery(""); setNotes([]); setPick(0); setMenu("notes");
      } else {
        const m = before.match(/(?:^|\n)\/([^\s/]*)$/);
        setSlash(m ? m[1] : null); setPick(0); setMenu(m ? "format" : null);
      }
    },
    onKey(e) {
      if (e.isComposing) return false;
      if (e.key === "Escape") setMenu(null);
      if (menu === "format" && slash !== null && shownFormats.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault(); setPick(p => (p + (e.key === "ArrowDown" ? 1 : shownFormats.length - 1)) % shownFormats.length); return true;
        }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); format(shownFormats[Math.min(pick, shownFormats.length - 1)][1]); return true; }
      }
      if (e.key === "ArrowDown" && menu === "format" && !e.altKey) {
        e.preventDefault(); formatMenu.current?.querySelector("button")?.focus(); return true;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        const view = input.current?.view;
        const href = view ? linkAt(view, view.state.selection.main.head) : null;
        if (href) {
          e.preventDefault();
          live.current.onLink(href, { ctrlKey: false, metaKey: false } as MouseEvent);
          return true;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === "Digit2") { e.preventDefault(); format("## "); return true; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "b" || e.key === "i")) { e.preventDefault(); wrap(e.key === "b" ? "**" : "*"); return true; }
      return false;
    },
    onPaste(e) {
      const images = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith("image/"));
      if (!images.length) return false;
      e.preventDefault();
      void pasteImages(images, input.current?.selectionEnd ?? body.length);
      return true;
    },
    onLink(href, e) {
      const target = classifyNoteLink(href);
      if (!target) return;
      if (target.kind === "external") window.open(target.href, "_blank", "noopener");
      else if (e.ctrlKey || e.metaKey) window.open(target.href, "_blank", "noopener");
      else if (target.kind === "evidence") onOpenEvidence(target.ref);
      else onOpenNote(target.id);
    },
  };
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
          {([["/", "줄 맨 앞에서: 서식 고르기"], ["@", "다른 메모 연결"], ["Ctrl K", "자료·메모 찾기, 명령"], ["Alt ↑ ↓", "줄 위아래로 옮기기"], ["Ctrl Alt 2", "제목으로"], ["Ctrl B · Ctrl I", "굵게 · 기울임"], ["Ctrl Z", "되돌리기 (서식도)"], ["Ctrl B (본문 밖)", "옆 패널 접기·펴기"], ["F2 · Delete", "메모 목록에서 이름 바꾸기 · 휴지통"]] as const).map(([k, v]) => (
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
    <div ref={host} hidden={preview} className="mt-5 min-h-80 w-full text-base leading-8" />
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
