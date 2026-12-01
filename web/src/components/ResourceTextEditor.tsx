import { useLayoutEffect, useRef, useState } from "react";
import { Annotation, Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, keymap, placeholder, type DecorationSet } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { api, locateApi } from "../api.ts";
import { bodyEditor } from "../bodyEditor.ts";
import { editorTheme, linkAt, livePreview } from "../livePreview.ts";
import { textColors } from "../inlineMarks.ts";

type Version = { text: string; revision: string };
type Position = { from: number; to: number };

const focusRange = StateEffect.define<Position>();
const replaceFromServer = Annotation.define<boolean>();

// CodeMirror uses one character per newline. Map positions back to the file's actual bytes-as-text
// so editing one line does not rewrite unrelated line endings or change citation offsets.
function sourceOffsets(raw: string, doc: Text) {
  if (!raw.includes("\r")) return (offset: number) => offset;
  const starts = [0];
  for (const lineBreak of raw.matchAll(/\r\n?|\n/g)) starts.push(lineBreak.index + lineBreak[0].length);
  return (offset: number) => {
    const line = doc.lineAt(offset);
    return starts[line.number - 1] + offset - line.from;
  };
}
const searchMark = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(focusRange)) {
      const { from, to } = effect.value;
      value = from < to ? Decoration.set([Decoration.mark({ class: "rf-resource-match" }).range(from, to)]) : Decoration.none;
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function getDraft(key: string): Version | null {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "null");
    return typeof stored?.text === "string" && typeof stored.revision === "string" ? stored : null;
  } catch { return null; }
}

function wrap(view: EditorView, opening: string, closing = opening) {
  if (view.state.readOnly) return;
  const changes = view.state.changeByRange((selection) => {
    const { from, to } = selection;
    const doc = view.state.doc;
    const oldColor = opening.startsWith("<span data-refind-color=") && closing === "</span>"
      && doc.sliceString(to, Math.min(doc.length, to + closing.length)) === closing
      ? doc.sliceString(Math.max(0, from - 33), from).match(/<span data-refind-color="(?:red|blue|green|violet)">$/)?.[0]
      : null;
    if (oldColor && oldColor !== opening) {
      const shift = opening.length - oldColor.length;
      return { changes: { from: from - oldColor.length, to: from, insert: opening },
        range: EditorSelection.range(selection.anchor + shift, selection.head + shift) };
    }
    const left = from - opening.length;
    const right = to + closing.length;
    const unwrapping = left >= 0 && right <= doc.length
      && doc.sliceString(left, from) === opening && doc.sliceString(to, right) === closing;
    if (unwrapping) return {
      changes: [{ from: left, to: from }, { from: to, to: right }],
      range: selection.map(view.state.changes([{ from: left, to: from }, { from: to, to: right }])),
    };
    const lines = doc.sliceString(from, to).split("\n");
    const insert = lines.map((line) => line || lines.length === 1 ? opening + line + closing : line).join("\n");
    return {
      changes: { from, to, insert: view.state.toText(insert) },
      range: selection.anchor <= selection.head
        ? EditorSelection.range(from + opening.length, from + insert.length - closing.length)
        : EditorSelection.range(from + insert.length - closing.length, from + opening.length),
    };
  });
  view.dispatch({ ...changes, userEvent: "input.format", scrollIntoView: true });
}

const blocks = [
  ["제목", "## "], ["목록", "- "], ["할 일", "- [ ] "], ["인용", "> "],
  ["표", "| 열 1 | 열 2 |\n| --- | --- |\n|  |  |"], ["코드 블록", "```\n\n```"],
] as const;

export default function ResourceTextEditor({ id, source, isMarkdown, plain, target, onSaved, onLink, onSelection }: {
  id: string;
  source: Version;
  isMarkdown: boolean;
  plain: boolean;
  target: Position | null;
  onSaved: (source: Version) => void;
  onLink: (href: string) => void;
  onSelection: (range: { start: number; end: number } | null) => void;
}) {
  const draftKey = "refind-text-draft:" + id;
  const base = useRef(source);
  const [initial] = useState(() => getDraft(draftKey) ?? source);
  const pending = useRef(initial);
  const host = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const controls = useRef(new Compartment());
  const editability = useRef(new Compartment());
  const busy = useRef(false);
  const [dirty, setDirty] = useState(pending.current.text !== source.text);
  const [saving, setSaving] = useState(false);
  const [synced, setSynced] = useState(false);
  const [error, setError] = useState(initial.text !== source.text && initial.revision !== source.revision ? "다른 곳에서 파일이 바뀌었어요. 복원한 초안을 확인해 주세요." : "");
  const [menu, setMenu] = useState<{ type: "color" | "block"; start?: number; query?: string; active: number } | null>(null);
  const actions = useRef({ onSaved, onLink, onSelection, save: async () => {}, key: (_event: KeyboardEvent, _editor: EditorView): boolean => false });
  actions.current.onSaved = onSaved;
  actions.current.onLink = onLink;
  actions.current.onSelection = onSelection;
  const formats = menu?.type === "color" ? Object.entries(textColors) : blocks.filter(([label]) => label.includes(menu?.query ?? ""));
  const placeMenu = () => {
    const editor = view.current;
    const panel = menuBox.current;
    if (!editor || !panel || !shell.current) return;
    const caret = editor.coordsAtPos(editor.state.selection.main.head);
    if (!caret) return;
    const frame = shell.current.getBoundingClientRect();
    if (caret.top < frame.top || caret.bottom > frame.bottom) return;
    const x = Math.max(8, Math.min(caret.left - frame.left, frame.width - panel.offsetWidth - 8));
    const below = caret.bottom - frame.top + 5;
    const y = below + panel.offsetHeight <= frame.height
      ? below : Math.max(8, caret.top - frame.top - panel.offsetHeight - 5);
    panel.style.left = x + "px";
    panel.style.top = y + "px";
    panel.style.right = "auto";
  };
  useLayoutEffect(() => {
    if (!menu || !formats.length) return;
    placeMenu();
    const scroll = view.current?.scrollDOM;
    scroll?.addEventListener("scroll", placeMenu, { passive: true });
    return () => scroll?.removeEventListener("scroll", placeMenu);
  }, [menu, formats.length]);

  const updateDraft = (version: Version) => {
    pending.current = version;
    const changed = version.text !== base.current.text;
    setDirty(changed);
    try {
      if (changed) localStorage.setItem(draftKey, JSON.stringify(version));
      else localStorage.removeItem(draftKey);
    } catch {}
  };
  actions.current.save = async () => {
    if (busy.current || pending.current.text === base.current.text) return;
    if (pending.current.revision !== base.current.revision) {
      setError("최신 파일과 버전이 달라요. 초안을 복사하고 ‘최신 본문 다시 열기’를 사용해 주세요.");
      return;
    }
    busy.current = true;
    const savingView = view.current;
    savingView?.dispatch({ effects: editability.current.reconfigure(EditorState.readOnly.of(true)) });
    setSaving(true);
    setError("");
    try {
      const next = { ...pending.current };
      const { revision } = await api.updateText(id, next.text, next.revision);
      next.revision = revision;
      base.current = next;
      if (getDraft(draftKey)?.text === next.text) try { localStorage.removeItem(draftKey); } catch {}
      if (view.current) {
        pending.current = next;
        setDirty(false);
        setSynced(true);
        actions.current.onSaved(next);
      }
      dispatchEvent(new Event("refind:library-changed"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      busy.current = false;
      view.current?.dispatch({ effects: editability.current.reconfigure(EditorState.readOnly.of(false)) });
      setSaving(false);
    }
  };
  const applyMenu = (index: number) => {
    const editor = view.current;
    const choice = formats[index];
    if (!editor || !menu || !choice || editor.state.readOnly) return;
    if (menu.type === "color") {
      const [color] = choice;
      wrap(editor, `<span data-refind-color="${color}">`, "</span>");
    } else {
      const [, content] = choice;
      editor.dispatch({
        changes: { from: menu.start!, to: editor.state.selection.main.head, insert: editor.state.toText(content) },
        userEvent: "input.format",
      });
    }
    setMenu(null);
    editor.focus();
  };
  actions.current.key = (event, editor) => {
    if (event.isComposing || event.keyCode === 229) return false;
    if (menu && event.key === "Escape") {
      setMenu(null);
      return true;
    }
    if (menu && formats.length) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const active = (menu.active + (event.key === "ArrowUp" ? -1 : 1) + formats.length) % formats.length;
        setMenu({ ...menu, active });
        return true;
      }
      if (event.key === "Enter") { applyMenu(Math.min(menu.active, formats.length - 1)); return true; }
    }
    if (!isMarkdown || !(event.ctrlKey || event.metaKey)) return false;
    if (event.altKey && event.code === "KeyC") {
      setMenu({ type: "color", active: 0 });
      return true;
    }
    if (event.altKey) return false;
    if (event.shiftKey && event.code === "KeyH") { wrap(editor, "<mark>", "</mark>"); return true; }
    if (event.shiftKey) return false;
    if (event.code === "KeyB") { wrap(editor, "**"); return true; }
    if (event.code === "KeyI") { wrap(editor, "*"); return true; }
    if (event.code === "KeyU") { wrap(editor, "<u>", "</u>"); return true; }
    if (event.key === "Enter") {
      const link = linkAt(editor, editor.state.selection.main.head);
      if (link) { actions.current.onLink(link); return true; }
    }
    return false;
  };

  useLayoutEffect(() => {
    if (!host.current) return;
    const raw = pending.current.text;
    const md = isMarkdown ? [
      markdown({ base: markdownLanguage, addKeymap: false }),
      keymap.of([{ key: "Enter", run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) }, { key: "Backspace", run: deleteMarkupBackward }]),
    ] : [];
    const editor = new EditorView({ parent: host.current, doc: raw, extensions: [
      ...md,
      history(),
      editability.current.of(EditorState.readOnly.of(false)),
      controls.current.of(isMarkdown && !plain ? livePreview((href) => actions.current.onLink(href)) : []),
      searchMark,
      EditorView.lineWrapping,
      editorTheme,
      placeholder("본문을 입력하세요"),
      EditorView.contentAttributes.of({ "aria-label": isMarkdown ? "Markdown 파일 본문" : "텍스트 파일 본문", spellcheck: "false", "aria-multiline": "true" }),
      Prec.highest(EditorView.domEventHandlers({
        keydown(event, editorView) {
          if (event.isComposing || event.keyCode === 229) return false;
          if ((event.ctrlKey || event.metaKey) && event.code === "KeyS") { void actions.current.save(); return true; }
          const handled = actions.current.key(event, editorView);
          if (handled) { event.preventDefault(); event.stopPropagation(); }
          return handled;
        },
      })),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(replaceFromServer))) {
          const before = pending.current.text;
          let text = update.state.sliceDoc();
          if (before.includes("\r")) {
            const offset = sourceOffsets(before, update.startState.doc);
            const lineBreak = before.match(/\r\n?|\n/)?.[0] ?? "\n";
            const chunks: string[] = [];
            let unchanged = 0;
            update.changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
              chunks.push(before.slice(unchanged, offset(from)), inserted.sliceString(0, inserted.length, lineBreak));
              unchanged = offset(to);
            });
            chunks.push(before.slice(unchanged));
            text = chunks.join("");
          }
          updateDraft({ text, revision: pending.current.revision });
        }
        if (update.docChanged || update.selectionSet) {
          const { from, to, empty } = update.state.selection.main;
          const clean = pending.current.text === base.current.text;
          if (empty || !clean) actions.current.onSelection(null);
          else {
            const offset = sourceOffsets(base.current.text, update.state.doc);
            actions.current.onSelection({ start: offset(from), end: offset(to) });
          }
        }
        if (isMarkdown && (update.docChanged || update.selectionSet) && !update.view.composing) {
          const cursor = update.state.selection.main;
          const line = update.state.doc.lineAt(cursor.head);
          const match = cursor.empty && line.text.slice(0, cursor.head - line.from).match(/^\/([^\s/]*)$/);
          setMenu((previous) => previous?.type === "color" ? previous : match ? { type: "block", start: line.from, query: match[1], active: 0 } : null);
        }
      }),
    ] });
    bodyEditor(editor);
    view.current = editor;
    return () => { view.current = null; editor.destroy(); };
  }, [id, isMarkdown]); // editor lives with the document, including through saves and view switches

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: controls.current.reconfigure(isMarkdown && !plain ? livePreview((href) => actions.current.onLink(href)) : []) });
  }, [plain, isMarkdown]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    if (!target || pending.current.text !== source.text) {
      editor.dispatch({ effects: focusRange.of({ from: 0, to: 0 }) });
      return;
    }
    const toEditor = (offset: number) => source.text.slice(0, offset).replace(/\r\n?|\n/g, "\n").length;
    const range = { from: toEditor(target.from), to: toEditor(target.to) };
    if (range.to <= editor.state.doc.length) editor.dispatch({ effects: [focusRange.of(range), EditorView.scrollIntoView(range.from, { y: "center" })] });
  }, [target, source.text, source.revision]);

  const reload = async () => {
    if (!window.confirm("편집창의 초안을 지우고 최신 본문을 불러올까요?")) return;
    try {
      const result = await locateApi.text(id);
      const editor = view.current;
      if (!editor || typeof result.text !== "string") return;
      const next = { text: result.text, revision: result.revision };
      base.current = next;
      pending.current = next;
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: editor.state.toText(next.text) }, annotations: replaceFromServer.of(true) });
      updateDraft(next);
      setError("");
      actions.current.onSaved(next);
    } catch (err) { setError((err as Error).message); }
  };

  return <section ref={shell} className="rf-inline-edit">
    <div className="rf-inline-edit-bar">
      <div className="rf-inline-edit-status" role="status">{saving ? "저장 중…" : dirty ? "저장 전" : synced ? "저장됨" : isMarkdown ? "Markdown" : "TXT"}</div>
      {isMarkdown && <button type="button" className="rf-chip-btn" title="글자색 (Ctrl+Alt+C)" onMouseDown={(event) => event.preventDefault()}
        onClick={() => { setMenu((current) => current?.type === "color" ? null : { type: "color", active: 0 }); view.current?.focus(); }}>글자색</button>}
      <button type="button" className="rf-chip-btn" disabled={!dirty || saving} title="저장 (Ctrl+S)" onClick={() => void actions.current.save()}>저장</button>
    </div>
    {error && <div className="rf-inline-edit-error" role="alert">{error} <button type="button" onClick={() => void reload()}>최신 본문 다시 열기</button></div>}
    {menu && !!formats.length && <div ref={menuBox} className="rf-inline-edit-menu" role="listbox" aria-label={menu.type === "color" ? "글자색 선택" : "Markdown 서식"}>
      {formats.map(([first, second], index) => <button key={first} type="button" role="option" aria-selected={index === menu.active}
        className={menu.type === "color" ? "rf-md-color-" + first : undefined} onMouseDown={(event) => event.preventDefault()}
        onClick={() => applyMenu(index)}>{menu.type === "color" ? second : first}</button>)}
    </div>}
    <div ref={host} className="rf-inline-edit-body"/>
  </section>;
}
