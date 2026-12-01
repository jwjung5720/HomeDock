import { syntaxTree } from "@codemirror/language";
import { EditorSelection, Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

export const inlineMarks = {
  bold: ["**", "**"], italic: ["*", "*"], underline: ["<u>", "</u>"], highlight: ["<mark>", "</mark>"],
} as const;

export function inlineCommand(event: KeyboardEvent): keyof typeof inlineMarks | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  if (event.shiftKey) return event.code === "KeyH" ? "highlight" : null;
  const shortcuts = { KeyB: "bold", KeyI: "italic", KeyU: "underline" } as const;
  return shortcuts[event.code as keyof typeof shortcuts] ?? null;
}

export function applyInlineMark(view: EditorView, mark: keyof typeof inlineMarks) {
  const [open, close] = inlineMarks[mark];
  wrapMarkdown(view, open, close);
}

export function isColorShortcut(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && event.code === "KeyC";
}

/** Apply inline marks independently on each selected line, preserving spaces and selection direction. */
export function wrapMarkdown(view: EditorView, open: string, close = open) {
  if (view.state.readOnly) return;
  const { state } = view;
  const { doc } = state;
  const updates = state.changeByRange((selection) => {
    const { from, to } = selection;
    const select = (start: number, end = start) => selection.anchor <= selection.head
      ? EditorSelection.range(start, end) : EditorSelection.range(end, start);
    type Edit = { from: number; to: number; insert?: string };
    const edits: Edit[] = [];
    const pieces: { start: number; end: number; left?: number; right?: number; existingOpen?: string }[] = [];
    const color = open.startsWith("<span data-refind-color=");
    for (let row = doc.lineAt(from).number; row <= doc.lineAt(to).number; row++) {
      const line = doc.line(row);
      const a = Math.max(line.from, from), b = Math.min(line.to, to);
      const selected = doc.sliceString(a, b);
      if (!selected.trim() && !selection.empty) continue;
      const start = a + (selected.match(/^\s*/)?.[0].length ?? 0);
      const end = b - (selected.match(/\s*$/)?.[0].length ?? 0);
      const possibleOpen = color
        ? doc.sliceString(Math.max(line.from, start - 40), start).match(/<span data-refind-color="(?:red|blue|green|violet)">$/)?.[0]
          ?? doc.sliceString(start, end).match(/^<span data-refind-color="(?:red|blue|green|violet)">/)?.[0]
        : open;
      const left = possibleOpen && start - possibleOpen.length >= line.from && doc.sliceString(start - possibleOpen.length, start) === possibleOpen
        ? start - possibleOpen.length
        : possibleOpen && doc.sliceString(start, Math.min(line.to, start + possibleOpen.length)) === possibleOpen ? start : undefined;
      const right = end + close.length <= line.to && doc.sliceString(end, end + close.length) === close
        ? end
        : end - close.length >= line.from && doc.sliceString(end - close.length, end) === close ? end - close.length : undefined;
      const boldInstead = open === "*" && (left !== undefined && doc.sliceString(Math.max(line.from, left - 1), left) === "*"
        || right !== undefined && doc.sliceString(right + 1, Math.min(line.to, right + 2)) === "*");
      if (left !== undefined && right !== undefined && possibleOpen && left + possibleOpen.length <= right && !boldInstead) {
        pieces.push({ start, end, left, right, existingOpen: possibleOpen });
      } else pieces.push({ start, end });
    }
    if (!pieces.length) return { range: selection };
    const removing = pieces.every((part) => part.existingOpen === open);
    if (selection.empty && !removing) {
      return { changes: { from, to, insert: open + close }, range: select(from + open.length) };
    }
    for (const part of pieces) {
      if (part.existingOpen && part.left !== undefined && part.right !== undefined) {
        if (removing) {
          edits.push({ from: part.left, to: part.left + part.existingOpen.length }, { from: part.right, to: part.right + close.length });
        } else if (color && part.existingOpen !== open) {
          edits.push({ from: part.left, to: part.left + part.existingOpen.length, insert: open });
        }
      } else edits.push({ from: part.start, to: part.start, insert: open }, { from: part.end, to: part.end, insert: close });
    }
    const changes = state.changes(edits);
    const start = changes.mapPos(from, 1);
    return { changes, range: select(start, Math.max(start, changes.mapPos(to, -1))) };
  });
  view.dispatch({ ...updates, userEvent: "input.format", annotations: Transaction.addToHistory.of(true), scrollIntoView: true });
}

const templateRow = "|  |  |";
const table = "| 열 1 | 열 2 |\n| --- | --- |\n" + templateRow;
export const markdownTemplates = {
  표: { text: table, from: table.length - templateRow.length + 2 },
  "코드 블록": { text: "```\n\n```", from: 4 },
  링크: { text: "[링크 제목](https://)", from: "[링크 제목](".length, to: "[링크 제목](https://".length },
};
export type MarkdownTemplate = keyof typeof markdownTemplates;

export function insertMarkdownTemplate(view: EditorView, template: MarkdownTemplate, from: number, to: number) {
  if (view.state.readOnly) return;
  const { text, from: start, to: end = start } = markdownTemplates[template] as { text: string; from: number; to?: number };
  const line = view.state.doc.lineAt(to);
  const suffix = template !== "링크" && to < line.to ? "\n" : "";
  view.dispatch({ changes: { from, to, insert: text + suffix },
    selection: { anchor: from + start, head: from + end }, userEvent: "input.format", scrollIntoView: true });
  view.focus();
}

export function slashQuery(view: EditorView) {
  const { head, empty } = view.state.selection.main;
  if (!empty) return null;
  const line = view.state.doc.lineAt(head);
  const match = line.text.slice(0, head - line.from).match(/^\/([^\s/]*)$/);
  if (!match) return null;
  for (let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(head, -1); node; node = node.parent) {
    if (node.name === "FencedCode" || node.name === "CodeBlock") return null;
  }
  return { from: line.from, query: match[1] };
}

function tableAt(view: EditorView) {
  let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(view.state.selection.main.head, -1);
  while (node && node.name !== "Table") node = node.parent;
  return node;
}

export function exitTableFocus(view: EditorView) {
  if (!tableAt(view)) return false;
  view.setTabFocusMode(2000);
  return true;
}

/** Use GFM delimiter tokens so escaped pipes do not become cell boundaries. */
export function moveTableCell(view: EditorView, backwards = false): boolean {
  if (view.state.readOnly) return false;
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const node = tableAt(view);
  if (!node) return false;
  const cells: { from: number; end: number; target: number; row: number }[] = [];
  let columns = 0;
  let prefix = "";
  for (let row = node.firstChild; row; row = row.nextSibling) {
    if (row.name !== "TableHeader" && row.name !== "TableRow") continue;
    const line = doc.lineAt(row.from);
    // A table in a quote or list keeps its container when a row is appended.
    prefix = doc.sliceString(line.from, row.from).replace(/(?:[-*+]|\d+[.)])(?=\s)/g, (marker) => " ".repeat(marker.length));
    const pipes = row.getChildren("TableDelimiter").map((part) => part.from);
    const boundaries = [...(pipes[0] === row.from ? [] : [row.from - 1]),
      ...pipes, ...(pipes.at(-1) === row.to - 1 ? [] : [row.to])];
    if (row.name === "TableHeader") columns = boundaries.length - 1;
    for (let i = 0; i + 1 < boundaries.length; i++) {
      const from = boundaries[i] + 1, end = boundaries[i + 1];
      const cell = doc.sliceString(from, end);
      const visible = cell.search(/\S/);
      const target = from + (visible < 0 ? Math.min(1, end - from) : visible);
      cells.push({ from, end, target, row: line.number });
    }
  }
  const row = doc.lineAt(head).number;
  let index = cells.findIndex((cell) => cell.row === row && head >= cell.from && head <= cell.end);
  if (index < 0) index = cells.findIndex((cell) => cell.row === row);
  if (index < 0) return false;
  const target = cells[index + (backwards ? -1 : 1)];
  if (target) {
    view.dispatch({ selection: { anchor: target.target }, scrollIntoView: true });
    return true;
  }
  if (backwards || columns < 1) return false;
  const rowText = "|  ".repeat(columns) + "|";
  view.dispatch({ changes: { from: node.to, insert: "\n" + prefix + rowText },
    selection: { anchor: node.to + prefix.length + 3 }, userEvent: "input.format", scrollIntoView: true });
  return true;
}
