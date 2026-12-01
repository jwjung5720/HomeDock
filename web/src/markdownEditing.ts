import { syntaxTree } from "@codemirror/language";
import { EditorSelection, Transaction, type EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";
import { historyKeymap } from "@codemirror/commands";
import type { SyntaxNode } from "@lezer/common";

/**
 * Undo / redo without CodeMirror's "undo selection" (Mod-u). People press Ctrl+U for underline, and that binding
 * silently took back what they had just typed. Ctrl+U does nothing in the editor (and does not open the page source).
 */
export const safeHistoryKeymap: readonly KeyBinding[] = [
  { key: "Mod-u", run: () => true, preventDefault: true },
  ...historyKeymap.filter((b) => b.key !== "Mod-u" && b.key !== "Mod-Shift-u"),
];

export const inlineMarks = {
  bold: ["**", "**"], italic: ["*", "*"], strike: ["~~", "~~"],
} as const;

export function inlineCommand(event: KeyboardEvent): keyof typeof inlineMarks | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  if (event.shiftKey) return event.code === "KeyX" ? "strike" : null;
  const shortcuts = { KeyB: "bold", KeyI: "italic" } as const;
  return shortcuts[event.code as keyof typeof shortcuts] ?? null;
}

export function applyInlineMark(view: EditorView, mark: keyof typeof inlineMarks) {
  const [open, close] = inlineMarks[mark];
  wrapMarkdown(view, open, close);
}

/** Apply inline marks independently on each selected line, preserving spaces and selection direction. */
function wrapMarkdown(view: EditorView, open: string, close = open) {
  if (view.state.readOnly) return;
  const { state } = view;
  const { doc } = state;
  const updates = state.changeByRange((selection) => {
    const { from, to } = selection;
    const select = (start: number, end = start) => selection.anchor <= selection.head
      ? EditorSelection.range(start, end) : EditorSelection.range(end, start);
    type Edit = { from: number; to: number; insert?: string };
    const edits: Edit[] = [];
    const pieces: { start: number; end: number; left?: number; right?: number; wrapped?: boolean }[] = [];
    for (let row = doc.lineAt(from).number; row <= doc.lineAt(to).number; row++) {
      const line = doc.line(row);
      const a = Math.max(line.from, from), b = Math.min(line.to, to);
      const selected = doc.sliceString(a, b);
      if (!selected.trim() && !selection.empty) continue;
      const start = a + (selected.match(/^\s*/)?.[0].length ?? 0);
      const end = b - (selected.match(/\s*$/)?.[0].length ?? 0);
      const left = start - open.length >= line.from && doc.sliceString(start - open.length, start) === open
        ? start - open.length : doc.sliceString(start, Math.min(line.to, start + open.length)) === open ? start : undefined;
      const right = end + close.length <= line.to && doc.sliceString(end, end + close.length) === close
        ? end
        : end - close.length >= line.from && doc.sliceString(end - close.length, end) === close ? end - close.length : undefined;
      const boldInstead = open === "*" && (left !== undefined && doc.sliceString(Math.max(line.from, left - 1), left) === "*"
        || right !== undefined && doc.sliceString(right + 1, Math.min(line.to, right + 2)) === "*");
      if (left !== undefined && right !== undefined && left + open.length <= right && !boldInstead) {
        pieces.push({ start, end, left, right, wrapped: true });
      } else pieces.push({ start, end });
    }
    if (!pieces.length) return { range: selection };
    const removing = pieces.every((part) => part.wrapped);
    if (selection.empty && !removing) {
      return { changes: { from, to, insert: open + close }, range: select(from + open.length) };
    }
    for (const part of pieces) {
      if (part.wrapped && part.left !== undefined && part.right !== undefined) {
        if (removing) edits.push({ from: part.left, to: part.left + open.length }, { from: part.right, to: part.right + close.length });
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

const LIST = /^(\s*)((?:[-*+]|\d+[.)])(?:\s+\[[ xX]\])?)\s/;
/**
 * Tab / Shift+Tab on list lines: indent or outdent every selected list item by the width of its marker ("- " = 2,
 * "1. " = 3), which is what Markdown needs for a sub-item. Returns false outside lists so Tab keeps its other uses.
 */
export function listIndentChanges(state: EditorState, dir: 1 | -1): TransactionSpec | null {
  const { doc } = state;
  const changes: { from: number; to?: number; insert?: string }[] = [];
  const seen = new Set<number>();
  for (const r of state.selection.ranges) {
    for (let n = doc.lineAt(r.from).number; n <= doc.lineAt(r.to).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = doc.line(n);
      const m = LIST.exec(line.text);
      if (!m) continue;
      const width = m[2].replace(/\s+\[[ xX]\]$/, "").length + 1;
      if (dir > 0) changes.push({ from: line.from, insert: " ".repeat(width) });
      else {
        const lead = m[1].length;
        const take = Math.min(lead, width);
        if (take) changes.push({ from: line.from, to: line.from + take });
      }
    }
  }
  if (!seen.size || ![...seen].some((n) => LIST.test(doc.line(n).text))) return null;
  return { changes, userEvent: dir > 0 ? "input.indent" : "delete.dedent" };
}
export function indentListItem(view: EditorView, dir: 1 | -1): boolean {
  if (view.state.readOnly) return false;
  const spec = listIndentChanges(view.state, dir);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}

/**
 * Enter in a table row adds an empty row below with the same number of cells and puts the caret in its first cell;
 * Enter on an empty row leaves the table (as in Obsidian).
 */
export function tableRowChanges(state: EditorState): TransactionSpec | null {
  const head = state.selection.main.head;
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(head, -1);
  while (node && node.name !== "Table") node = node.parent;
  if (!node || !state.selection.main.empty) return null;
  const line = state.doc.lineAt(head);
  if (!/^\s*\|/.test(line.text) || /^\s*\|?\s*:?-{3,}/.test(line.text)) return null;
  // Enter on an empty row leaves the table: the row goes and a blank line ends the table
  if (/^\s*\|(\s*\|)+\s*$/.test(line.text)) {
    return { changes: { from: line.from - 1, to: line.to, insert: "\n\n" }, selection: { anchor: line.from + 1 }, userEvent: "input", scrollIntoView: true };
  }
  const header = node.getChild("TableHeader");
  const columns = header ? Math.max(1, header.getChildren("TableCell").length) : Math.max(1, line.text.split("|").length - 2);
  const prefix = line.text.match(/^\s*/)![0];
  const row = prefix + "|" + "  |".repeat(columns);
  return { changes: { from: line.to, insert: "\n" + row }, selection: { anchor: line.to + 1 + prefix.length + 2 }, userEvent: "input", scrollIntoView: true };
}
export function newTableRow(view: EditorView): boolean {
  if (view.state.readOnly) return false;
  const spec = tableRowChanges(view.state);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}
