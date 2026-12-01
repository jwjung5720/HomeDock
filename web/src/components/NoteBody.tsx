import { taskShortcut } from "../../shared/taskShortcut.ts";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { EditorState, Prec, Transaction, Annotation } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history } from "@codemirror/commands";
import { indentListItem, newTableRow, safeHistoryKeymap } from "../markdownEditing.ts";
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { bodyEditor, type BodyEditor } from "../bodyEditor.ts";
import { applyInlineMark, exitTableFocus, inlineCommand, inlineMarks, insertMarkdownTemplate, markdownTemplates, moveTableCell, slashQuery, type MarkdownTemplate } from "../markdownEditing.ts";
import { diffChange, editorTheme, linkAt, livePreview } from "../livePreview.ts";
import { citeMargin, redrawCiteMargin } from "../citeMargin.ts";
import { claimsOf, plainLine, sentenceAt, type SupportCandidate } from "../../shared/support.ts";
import { sourceName } from "../../shared/citeMargin.ts";
import { evidenceMarkdown } from "../../shared/evidence.ts";
import { supportChecks } from "../supportChecks.ts";
import { CheckPanel, FindPanel, type CheckState, type FindState } from "./Support.tsx";
import { classifyNoteLink } from "../../shared/noteLink.ts";
import { notesApi, supportApi } from "../api.ts";
import { captureMarkdown } from "../noteCapture.ts";
import type { NoteSync } from "../noteSync.ts";
import { type EvidenceRef } from "../../shared/evidence.ts";
import { noteTitle, type NoteSummary } from "../../shared/notes.ts";

const Markdown = lazy(() => import("./NoteMarkdown.tsx"));

const formats = [
  ["제목", "## "], ["목록", "- "], ["할 일", "- [ ] "], ["인용", "> "],
] as const;
/** a line's Markdown mark: indent, then heading, quote, task, bullet or number */
const LINE_MARK = /^(\s*)(#{1,6} |> ?|[-*+] \[[ xX]\] |\[[ xX]\] |[-*+] |\d+[.)] )/;
const sameMark = (mark: string, prefix: string) =>
  mark === prefix || (/^(?:[-*+] )?\[[ xX]\] $/.test(mark) && prefix === "- [ ] ") || (/^[-*+] $/.test(mark) && prefix === "- ") || (mark.trim() === ">" && prefix === "> ");
/** a change that came from outside the editor (another tab, a quote from the source pane, a restore) */
const external = Annotation.define<boolean>();

export default function NoteBody({ body, sync, input, onSearch, onOpenNote, onOpenEvidence, preview = false }: {
  body: string; sync: NoteSync; input: RefObject<BodyEditor | null>;
  onOpenNote: (id: string) => void; onSearch: () => void; onOpenEvidence: (ref: EvidenceRef) => void;
  /** reading view (the memo's ⋯ menu switches it) */
  preview?: boolean;
}) {
  // where the "/" and "@" menus open: just under the caret (viewport coordinates)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const place = (view: EditorView, pos: number) => {
    const c = view.coordsAtPos(pos);
    setAt(c ? { x: Math.max(8, Math.min(c.left, innerWidth - 348)), y: Math.min(c.bottom + 6, innerHeight - 380) } : null);
  };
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
  /** what "/" offers: putting in a quote, a memo link or a picture, then the line formats */
  const actions: { label: string; hint: string; run: () => void }[] = [
    { label: "자료 인용", hint: "자료를 찾아 원문 구절 넣기", run: () => { dropSlash(); onSearch(); } },
    { label: "메모 연결", hint: "다른 메모로 가는 링크", run: () => { dropSlash(); openNotes(); } },
    { label: "이미지", hint: "사진·캡처 넣기", run: () => { dropSlash(); filePicker.current?.click(); } },
    ...formats.map(([label, prefix]) => ({ label, hint: prefix.trim(), run: () => format(prefix) })),
    ...(Object.keys(markdownTemplates) as MarkdownTemplate[]).map((label) => ({
      label, hint: label === "표" ? "Tab으로 셀 이동" : label === "링크" ? "주소 붙여넣기" : "코드 입력",
      run: () => {
        const view = input.current?.view;
        const command = view && slashQuery(view);
        if (view && command) insertMarkdownTemplate(view, label, command.from, view.state.selection.main.head);
      },
    })),
  ];
  const shownFormats = slash === null ? actions : actions.filter(({ label }) => label.includes(slash));
  const noteTrigger = useRef<number | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const lines = preview ? body.split("\n") : [];
  // what the editor's keys and its typing need from this render (the editor itself is made once per memo)
  const live = useRef<{ onInput: (v: EditorView) => void; onKey: (e: KeyboardEvent) => boolean; onPaste: (e: ClipboardEvent) => boolean; onLink: (h: string, e: MouseEvent) => void; onSelect: (v: EditorView) => void; findSupport: () => void; checkSupport: () => Promise<void> }>(
    { onInput: () => {}, onKey: () => false, onPaste: () => false, onLink: () => {}, onSelect: () => {}, findSupport: () => {}, checkSupport: async () => {} });
  // a small bar of formats over selected text (bold, italic, heading, list, task, quote)
  const [bubble, setBubble] = useState<{ x: number; y: number } | null>(null);
  const [bubbleMore, setBubbleMore] = useState(false);
  const bubbleRef = useRef<HTMLDivElement>(null);
  // the toolbar is centred over the selection and kept inside the window once its real width is known
  useLayoutEffect(() => {
    const el = bubbleRef.current;
    if (!el || !bubble) return;
    el.style.left = `${Math.max(8, Math.min(bubble.x - el.offsetWidth / 2, innerWidth - el.offsetWidth - 8))}px`;
  }, [bubble, bubbleMore]);
  useEffect(() => { if (!bubble) setBubbleMore(false); }, [bubble]);
  // 근거 찾기 for the selected words or the sentence at the caret; 근거 검사 of every citation in the memo
  const [find, setFind] = useState<FindState | null>(null);
  const [check, setCheck] = useState<CheckState | null>(null);
  const findAbort = useRef<AbortController | null>(null);
  const host = useRef<HTMLDivElement>(null);
  /** note where the caret's line sits on screen (see the ResizeObserver below) */
  const notePlace = useRef(() => {});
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
          keymap.of([{ key: "Tab", run: (view) => moveTableCell(view) || indentListItem(view, 1), shift: (view) => moveTableCell(view, true) || indentListItem(view, -1) }, { key: "Enter", run: (view) => newTableRow(view) || insertNewlineContinueMarkupCommand({ nonTightLists: false })(view) }, { key: "Backspace", run: deleteMarkupBackward }, ...defaultKeymap, ...safeHistoryKeymap]),
          markdown({ base: markdownLanguage, addKeymap: false }),
          EditorView.lineWrapping,
          placeholder("내용을 적으세요. / 서식 · @ 메모 연결 · [] 할 일"),
          EditorView.contentAttributes.of({ "aria-label": "본문 (Markdown)", spellcheck: "false", "aria-multiline": "true" }),
          livePreview((href, e) => live.current.onLink(href, e)),
          // beside a paragraph that cites an original: its short name and place; opens it like the link does
          citeMargin((href) => live.current.onLink(href, { ctrlKey: false, metaKey: false } as MouseEvent)),
          editorTheme,
          EditorView.updateListener.of((u) => {
            const isExternal = u.transactions.some((t) => t.annotation(external));
            if (u.docChanged && !isExternal) {
              sync.edit({ body: u.state.doc.toString() });
              if (u.transactions.some((t) => t.isUserEvent("input.type") || t.isUserEvent("input.paste") || t.isUserEvent("delete"))) live.current.onInput(u.view);
            }
            if (!isExternal && (u.selectionSet || u.docChanged || (u.focusChanged && !u.view.hasFocus))) sync.rememberCursor(u.state.selection.main.head);
            if (u.selectionSet || u.focusChanged || u.docChanged) live.current.onSelect(u.view);
            if (u.selectionSet || u.docChanged) notePlace.current();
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
    // the side panel opening or closing changes the text's width and so where every line falls: keep the caret's
    // line (or, with the caret out of sight, the first line in sight) at the same height on screen
    let anchor: { pos: number; top: number } | null = null;
    let width = host.current.clientWidth;
    let resizing = false;
    const remember = () => {
      if (!box) return;
      const top = box.getBoundingClientRect().top;
      const head = view.state.selection.main.head;
      const c = view.coordsAtPos(head);
      if (c && c.top >= top && c.bottom <= top + box.clientHeight) anchor = { pos: head, top: c.top - top };
      else {
        const pos = view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left + 1, y: Math.max(top + 1, view.contentDOM.getBoundingClientRect().top + 1) });
        const at = pos === null ? null : view.coordsAtPos(pos);
        anchor = pos === null || !at ? null : { pos, top: at.top - top };
      }
    };
    const onScroll = () => { if (!resizing) remember(); };
    box?.addEventListener("scroll", onScroll, { passive: true });
    const keep = new ResizeObserver(() => {
      const w = host.current?.clientWidth ?? width;
      if (!w || w === width || !box) return;
      width = w;
      const a = anchor;
      if (!a) return;
      resizing = true;
      view.requestMeasure({
        read: () => view.coordsAtPos(Math.min(a.pos, view.state.doc.length)),
        write: (c) => {
          if (c) box.scrollTop += c.top - box.getBoundingClientRect().top - a.top;
          requestAnimationFrame(() => { resizing = false; remember(); });
        },
      });
    });
    keep.observe(host.current);
    const settle = setTimeout(remember, 50);
    let queued = 0;
    notePlace.current = () => { if (!queued && !resizing) queued = requestAnimationFrame(() => { queued = 0; remember(); }); };
    return () => {
      clearTimeout(settle);
      cancelAnimationFrame(queued);
      notePlace.current = () => {};
      keep.disconnect();
      box?.removeEventListener("scroll", onScroll);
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
  // the memo's ⋯ menu: "근거 찾기" (at the remembered caret) and "근거 검사"
  useEffect(() => {
    const onFind = (e: Event) => { if ((e as CustomEvent<string>).detail === sync.id && !preview) live.current.findSupport(); };
    const onCheck = (e: Event) => { if ((e as CustomEvent<string>).detail === sync.id) void live.current.checkSupport(); };
    addEventListener("refind:support-find", onFind);
    addEventListener("refind:support-check", onCheck);
    return () => { removeEventListener("refind:support-find", onFind); removeEventListener("refind:support-check", onCheck); findAbort.current?.abort(); };
  }, [sync, preview]);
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
    const source = el.value;
    const start = source.slice(0, el.selectionStart).lastIndexOf("\n") + 1;
    const end = el.selectionEnd;
    const selected = source.slice(start, end);
    const text = /^\/[^\s/]*$/.test(selected) ? "" : selected;
    // A line that already has a mark gets this one instead of nested list markers.
    const lines = text.split("\n");
    const marks = lines.map(line => line.match(LINE_MARK));
    const off = marks.some(Boolean) && marks.every((m, i) => m ? sameMark(m[2], prefix) : !lines[i].trim());
    replace(lines.map((line, i) => {
      const m = marks[i];
      if (!m) return off ? line : prefix + line;
      return m[1] + (off ? "" : prefix) + line.slice(m[0].length);
    }).join("\n"), start, end);
  }
  function inline(mark: keyof typeof inlineMarks) {
    const view = input.current?.view;
    if (view) applyInlineMark(view, mark);
  }
  function linkNote(n: NoteSummary) {
    setMenu(null);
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
  function dropSlash() {
    const el = input.current;
    if (!el || slash === null) return;
    const caret = el.selectionEnd;
    if (body.slice(caret - slash.length - 1, caret) === "/" + slash) replace("", caret - slash.length - 1, caret);
    setSlash(null);
  }
  function openNotes() {
    noteTrigger.current = null; setQuery(""); setNotes([]); setPick(0); setMenu("notes");
    const view = input.current?.view;
    if (view) place(view, view.state.selection.main.head); else setAt(null);
  }
  /** 근거 찾기: the selected words, or the sentence at the caret (or where it was last) */
  function findSupport() {
    const view = input.current?.view;
    if (!view) return;
    const doc = view.state.doc.toString();
    const sel = view.state.selection.main;
    const picked = sel.empty
      ? sentenceAt(doc, view.hasFocus ? sel.head : Math.min(sync.cursor ?? sel.head, doc.length))
      : { text: doc.slice(sel.from, sel.to).split("\n").map(plainLine).filter(Boolean).join(" "), to: sel.to };
    const c = view.coordsAtPos(picked?.to ?? sel.head) ?? view.coordsAtPos(sel.head);
    const at = { x: Math.max(8, Math.min(c?.left ?? 80, innerWidth - 438)), y: Math.max(8, Math.min((c?.bottom ?? 120) + 8, innerHeight - 320)) };
    findAbort.current?.abort();
    setBubble(null);
    const sentence = (picked?.text ?? "").slice(0, 600);
    if (sentence.replace(/\s/g, "").length < 4) {
      setFind({ sentence: sentence || "(빈 줄)", to: sel.head, at, result: null, error: "근거를 찾을 문장에 커서를 두거나 글을 골라 주세요.", cited: [], citing: null });
      return;
    }
    const ac = new AbortController();
    findAbort.current = ac;
    setFind({ sentence, to: picked!.to, at, result: null, error: "", cited: [], citing: null });
    supportApi.find(sentence, ac.signal).then(
      (result) => { if (!ac.signal.aborted) setFind((f) => (f && f.sentence === sentence ? { ...f, result } : f)); },
      (e: Error) => { if (!ac.signal.aborted) setFind((f) => (f && f.sentence === sentence ? { ...f, error: `근거를 찾지 못했어요: ${e.message}` } : f)); },
    );
  }
  /** 인용 넣기: the same quote + link as quoting from an original, put after the sentence's line */
  async function citeSupport(c: SupportCandidate, i: number) {
    if (!find) return;
    setFind((f) => (f ? { ...f, citing: i } : f));
    try {
      const md = evidenceMarkdown({ itemId: c.itemId, title: c.title, revision: c.revision, hit: c.hit });
      const view = input.current?.view;
      sync.rememberCursor(Math.min(find.to, view?.state.doc.length ?? body.length));
      await sync.append(md, true);
      if (sync.state.status === "conflict" || sync.state.status === "missing") throw new Error(sync.state.status === "missing" ? "메모가 지워졌어요" : "메모를 먼저 저장해야 해요");
      setFind((f) => (f ? { ...f, citing: null, cited: [...f.cited, i] } : f));
      dispatchEvent(new CustomEvent("refind:back-to-note", { detail: sync.id }));
    } catch (e) {
      setFind((f) => (f ? { ...f, citing: null, error: `인용을 넣지 못했어요: ${(e as Error).message}` } : f));
    }
  }
  /** 근거 검사: every citation with the memo words beside it, judged in one request */
  async function checkSupport() {
    const view = input.current?.view;
    const doc = view?.state.doc.toString() ?? body;
    const all = claimsOf(doc);
    const withClaim = all.filter((c) => c.claim.trim());
    const MAX = 20;
    const used = withClaim.slice(0, MAX);
    const rows = used.map((c) => {
      const n = sourceName(c.evidence.label);
      return { line: c.evidence.line, source: n.full + (n.where ? ` · ${n.where}` : ""), claim: c.claim };
    });
    const state: CheckState = { rows, skipped: withClaim.length - used.length, empty: all.length - withClaim.length, result: null, error: "" };
    setCheck(state);
    if (!used.length) return;
    try {
      const result = await supportApi.check(used.map((c) => ({ claim: c.claim, itemId: c.evidence.itemId, start: c.evidence.start, end: c.evidence.end, revision: c.evidence.revision, quote: c.evidence.quote, title: sourceName(c.evidence.label).full })));
      for (const x of result.results) {
        const c = used[x.n - 1];
        if (c) supportChecks.set(c.evidence.href, c.claim, { verdict: x.verdict, reason: x.reason });
      }
      setCheck((s) => (s && s.rows === rows ? { ...s, result } : s));
      const v = input.current?.view;
      if (v && result.results.length) redrawCiteMargin(v);
    } catch (e) {
      setCheck((s) => (s && s.rows === rows ? { ...s, error: `검사하지 못했어요: ${(e as Error).message}` } : s));
    }
  }
  function jumpToLine(line: number) {
    const view = input.current?.view;
    if (!view || line > view.state.doc.lines) return;
    const l = view.state.doc.line(line);
    view.dispatch({ selection: { anchor: l.from }, scrollIntoView: true });
    view.focus();
  }
  live.current = {
    findSupport,
    checkSupport,
    onSelect(view) {
      const sel = view.state.selection.main;
      if (sel.empty || !view.hasFocus) { setBubble((b) => (b ? null : b)); return; }
      const c = view.coordsAtPos(sel.from);
      if (!c) return;
      const e = view.coordsAtPos(sel.to) ?? c;
      // above the selection, or below it when there is no room above; centred on it when it is one line
      const y = c.top - 48 < 64 ? e.bottom + 8 : c.top - 48;
      const x = Math.abs(e.top - c.top) < 4 ? (c.left + e.right) / 2 : c.left + 160;
      setBubble({ x, y });
    },
    onInput(view) {
      const value = view.state.doc.toString();
      const caret = view.state.selection.main.head;
      // "[] " or "[ ] " typed at the start of a line becomes a task (- [ ] ), as in Notion
      const task = taskShortcut(value, caret);
      if (task) { view.dispatch({ changes: diffChange(value, task.value), selection: { anchor: task.caret }, userEvent: "input.task" }); return; }
      const before = value.slice(0, caret);
      if (/(?:^|\s)@$/.test(before)) {
        noteTrigger.current = before.length - 1; setQuery(""); setNotes([]); setPick(0); setMenu("notes"); place(view, caret);
      } else {
        const command = slashQuery(view);
        setSlash(command?.query ?? null); setPick(0); setMenu(command ? "format" : null);
        if (command && menu !== "format") place(view, command.from);
      }
    },
    onKey(e) {
      if (e.isComposing || e.keyCode === 229) return false;
      if (e.key === "Escape" && (menu || find)) {
        e.preventDefault(); e.stopPropagation();
        setMenu(null);
        if (find) { findAbort.current?.abort(); setFind(null); }
        return true;
      }
      const view = input.current?.view;
      if (e.key === "Escape" && view && exitTableFocus(view)) {
        e.preventDefault(); e.stopPropagation(); return true;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === "KeyS") {
        e.preventDefault(); void sync.flush(); return true;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === "KeyE") { e.preventDefault(); findSupport(); return true; }
      if (menu === "format" && slash !== null && shownFormats.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault(); setPick(p => (p + (e.key === "ArrowDown" ? 1 : shownFormats.length - 1)) % shownFormats.length); return true;
        }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); setMenu(null); shownFormats[Math.min(pick, shownFormats.length - 1)].run(); return true; }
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
      const mark = inlineCommand(e);
      if (mark) { e.preventDefault(); inline(mark); return true; }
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
  const pop = at ? { left: at.x, top: at.y } : undefined;
  const fmt = (run: () => void) => ({ onMouseDown: (e: React.MouseEvent) => e.preventDefault(), onClick: () => { run(); setBubble(null); } });
  return <div className="mt-5">
    {bubble && !preview && menu === null && <div ref={bubbleRef} role="toolbar" aria-label="고른 글자 서식" className="rf-bubble" style={{ left: bubble.x, top: bubble.y }}>
      <button {...fmt(() => inline("bold"))} title="굵게 (Ctrl B)"><b>B</b></button>
      <button {...fmt(() => inline("italic"))} title="기울임 (Ctrl I)"><i>I</i></button>
      <button {...fmt(() => inline("strike"))} title="취소선 (Ctrl Shift X)" aria-label="취소선"><s>S</s></button>
      <span aria-hidden />
      <button {...fmt(() => format("## "))}>제목</button>
      <button {...fmt(() => format("- "))}>목록</button>
      <button {...fmt(() => format("- [ ] "))}>할 일</button>
      <button {...fmt(() => format("> "))}>인용</button>
      <span aria-hidden />
      <button {...fmt(findSupport)} title="고른 글을 뒷받침하는 원문 찾기 (Ctrl Shift E)">근거 찾기</button>
      <button type="button" aria-label="더 보기" aria-expanded={bubbleMore} title="근거에 추가 · 자료에 저장" onMouseDown={(e) => e.preventDefault()} onClick={() => setBubbleMore((v) => !v)}>⋯</button>
      {bubbleMore && <div className="rf-bubble-more" role="group" aria-label="고른 글로 더 하기">
      <button {...fmt(() => {
        const editor = input.current?.view;
        if (!editor) return;
        const {from,to} = editor.state.selection.main;
        if (from === to) return;
        dispatchEvent(new CustomEvent("refind:board-note", {detail:{id:sync.id,from,to:Math.min(to,from+1000),quote:editor.state.sliceDoc(from,Math.min(to,from+1000))}}));
      })}>근거에 추가</button>
      <button {...fmt(() => {
        const editor = input.current;
        if(editor)dispatchEvent(new CustomEvent("refind:capture-text",{detail:editor.value.slice(editor.selectionStart,editor.selectionEnd)}));
      })}>자료에 저장</button>
      </div>}
    </div>}
    {find && !preview && <FindPanel s={find} onClose={() => { findAbort.current?.abort(); setFind(null); input.current?.focus({ preventScroll: true }); }} onCite={(c, i) => void citeSupport(c, i)} />}
    {check && <CheckPanel s={check} onClose={() => setCheck(null)} onJump={jumpToLine} />}
    <input hidden type="file" accept="image/*" multiple ref={filePicker} onChange={e => {
      const files = Array.from(e.target.files ?? []);
      if (files.length) void pasteImages(files, input.current?.selectionEnd ?? body.length);
      e.target.value = "";
    }}/>
    {menu === "format" && !preview && <div ref={formatMenu} role="listbox" aria-label="넣기" className={"rf-slash" + (pop ? " floating" : "")} style={pop}>
      {slash !== null && !slash && <p className="rf-slash-h">넣기</p>}
      {shownFormats.map(({ label, hint, run }, i) =>
        <button key={label} role="option" aria-selected={i === pick} data-on={i === pick || undefined} onMouseDown={e => e.preventDefault()} onClick={() => { setMenu(null); run(); }}>
          <b>{label}</b><small>{hint}</small></button>)}
      {shownFormats.length ? <p className="rf-slash-f">↑↓ 고르기 · Enter 넣기 · Esc 닫기</p> : <p className="rf-slash-f">맞는 항목이 없어요</p>}
    </div>}
    {menu === "notes" && <div className={"rf-slash" + (pop ? " floating" : "")} style={pop}>
      <input autoFocus aria-label="연결할 메모 검색" placeholder="메모 제목이나 내용 검색" className="rf-slash-in" value={query} onChange={e => { setQuery(e.target.value); setPick(0); }} onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { setMenu(null); input.current?.focus(); }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setPick(p => Math.max(0, Math.min(notes.length - 1, p + (e.key === "ArrowDown" ? 1 : -1)))); }
        else if (e.key === "Enter") { e.preventDefault(); if (notes[pick]) linkNote(notes[pick]); }
      }}/>
      {notes.map((n, i) => <button key={n.id} aria-selected={i === pick} data-on={i === pick || undefined} onClick={() => linkNote(n)}><b>{noteTitle(n.title)}</b></button>)}
      {!notes.length && <p className="rf-slash-f">표시할 메모가 없어요.</p>}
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
