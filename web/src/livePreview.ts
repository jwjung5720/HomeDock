/**
 * The memo editor's live preview (like Notion or Obsidian): the text stays Markdown, but while writing a heading
 * looks like a heading, "- [ ]" is a checkbox, a link shows only its words, and a pasted capture shows the image.
 * The marks come back where the caret is, so they can still be edited by hand.
 */
import { syntaxTree } from "@codemirror/language";
import type { Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { legacyMark } from "../shared/legacyMarks.ts";

class Checkbox extends WidgetType {
  constructor(readonly checked: boolean, readonly label = "") { super(); }
  eq(o: Checkbox) { return o.checked === this.checked && o.label === this.label; }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.className = "cm-task-box";
    box.setAttribute("aria-label", this.label ? `${this.label} (${this.checked ? "완료됨" : "할 일"})` : (this.checked ? "완료한 할 일 (누르면 되돌려요)" : "할 일 (누르면 완료해요)"));
    box.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret where it is
    box.addEventListener("click", (e) => {
      e.preventDefault();
      toggleTaskAt(view, view.posAtDOM(box));
    });
    return box;
  }
  ignoreEvent() { return true; }
}

class Bullet extends WidgetType {
  eq() { return true; }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-bullet";
    s.textContent = "•";
    return s;
  }
}

class Rule extends WidgetType {
  eq() { return true; }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-rule";
    return s;
  }
}

class Picture extends WidgetType {
  constructor(readonly src: string, readonly alt: string) { super(); }
  eq(o: Picture) { return o.src === this.src && o.alt === this.alt; }
  toDOM() {
    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt || "캡처";
    img.className = "cm-picture";
    return img;
  }
}

/** Tick or untick the task on the line at `pos` (including tasks inside blockquotes). */
export function toggleTaskAt(view: EditorView, pos: number) {
  const line = view.state.doc.lineAt(pos);
  const m = line.text.match(/^(\s*(?:>+\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/);
  if (!m || view.state.readOnly) return;
  const at = line.from + m[1].length;
  view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === " " ? "x" : " " }, userEvent: "input.toggle" });
}

const hide = Decoration.replace({});
const lineClass = (cls: string) => Decoration.line({ class: cls });

function build(view: EditorView): DecorationSet {
  const { state } = view;
  const out: Range<Decoration>[] = [];
  const focused = view.hasFocus;
  // marks show where the caret (or a selection) touches; with the editor not focused, everything is rendered
  const touches = (from: number, to: number) => focused && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const lineTouched = (pos: number) => {
    const l = state.doc.lineAt(pos);
    return touches(l.from, l.to);
  };
  const doc = state.doc;
  // CodeMirror forbids ViewPlugin replace decorations that cross a line break
  const sameLine = (a: number, b: number) => doc.lineAt(a).number === doc.lineAt(b).number;
  const pushReplace = (a: number, b: number, deco: Decoration = hide) => {
    if (a < b && sameLine(a, b)) out.push(deco.range(a, b));
  };
  for (const { from, to } of view.visibleRanges) {
    const inline: { mark: NonNullable<ReturnType<typeof legacyMark>>; from: number; to: number }[] = [];
    syntaxTree(state).iterate({
      from, to,
      enter: (ref) => {
        const n = ref.node;
        const name = n.name;
        const heading = name.match(/^ATXHeading(\d)$/);
        if (heading) {
          out.push(lineClass("cm-h cm-h" + heading[1]).range(doc.lineAt(n.from).from));
          if (!lineTouched(n.from)) {
            const mark = n.getChild("HeaderMark");
            if (mark && mark.from === doc.lineAt(n.from).from + (doc.lineAt(n.from).text.match(/^\s*/)?.[0].length ?? 0)) {
              const end = doc.sliceString(mark.to, mark.to + 1) === " " ? mark.to + 1 : mark.to;
              if (end < n.to) pushReplace(mark.from, end);
            }
          }
          return;
        }
        switch (name) {
          case "HTMLTag": {
            const raw = doc.sliceString(n.from, n.to);
            const mark = legacyMark(raw);
            if (mark) {
              inline.push({ mark, from: n.from, to: n.to });
              return false;
            }
            const start = inline.at(-1);
            if (start && raw === `</${start.mark}>`) {
              inline.pop();
              if (sameLine(start.from, n.to) && start.to < n.from) {
                if (!touches(start.from, n.to)) {
                  pushReplace(start.from, start.to);
                  pushReplace(n.from, n.to);
                }
              }
            }
            return false;
          }
          case "Blockquote": {
            for (let pos = n.from; pos <= n.to; ) {
              const l = doc.lineAt(pos);
              out.push(lineClass("cm-quote").range(l.from));
              const m = l.text.match(/^(\s*>+ ?)/);
              if (m && !touches(l.from, l.to) && l.text.length > m[1].length) pushReplace(l.from, l.from + m[1].length);
              pos = l.to + 1;
            }
            return;
          }
          case "FencedCode": {
            for (let pos = n.from; pos <= n.to; ) {
              const l = doc.lineAt(pos);
              out.push(lineClass("cm-codeblock").range(l.from));
              pos = l.to + 1;
            }
            return false;
          }
          case "TableHeader":
          case "TableRow":
            out.push(lineClass(name === "TableHeader" ? "cm-md-table cm-md-table-head" : "cm-md-table").range(doc.lineAt(n.from).from));
            return;
          case "TableDelimiter":
            if (n.parent?.name === "Table") out.push(lineClass("cm-md-table cm-md-table-separator").range(doc.lineAt(n.from).from));
            return;
          case "ListItem": {
            const mark = n.getChild("ListMark");
            if (!mark) return;
            const task = n.getChild("Task")?.getChild("TaskMarker");
            const bullet = n.parent?.name === "BulletList";
            if (task) {
              const end = doc.sliceString(task.to, task.to + 1) === " " ? task.to + 1 : task.to;
              const checked = /x/i.test(doc.sliceString(task.from, task.to));
              const line = doc.lineAt(n.from);
              const label = doc.sliceString(end, line.to).trim();
              if (checked) out.push(lineClass("cm-task-done").range(line.from));
              if (!touches(mark.from, end)) pushReplace(bullet ? mark.from : task.from, end, Decoration.replace({ widget: new Checkbox(checked, label) }));
            } else if (bullet && !touches(mark.from, mark.to + 1) && doc.sliceString(mark.to, mark.to + 1) === " ") {
              pushReplace(mark.from, mark.to + 1, Decoration.replace({ widget: new Bullet() }));
            }
            return;
          }
          case "HorizontalRule":
            if (!lineTouched(n.from)) pushReplace(n.from, n.to, Decoration.replace({ widget: new Rule() }));
            return false;
          case "Emphasis": case "StrongEmphasis": case "Strikethrough": case "InlineCode": {
            if (!sameLine(n.from, n.to)) return;
            const cls = { Emphasis: "cm-em", StrongEmphasis: "cm-strong", Strikethrough: "cm-strike", InlineCode: "cm-inline-code" }[name];
            out.push(Decoration.mark({ class: cls }).range(n.from, n.to));
            if (!touches(n.from, n.to)) marks(n, name === "InlineCode" ? "CodeMark" : name === "Strikethrough" ? "StrikethroughMark" : "EmphasisMark").forEach((m) => pushReplace(m.from, m.to));
            return;
          }
          case "Link": {
            if (!sameLine(n.from, n.to)) return false;
            const lm = marks(n, "LinkMark");
            const url = n.getChild("URL");
            if (lm.length < 2 || lm[1].from <= lm[0].to) return false;
            const href = url ? doc.sliceString(url.from, url.to) : "";
            out.push(Decoration.mark({ class: "cm-link" + (/^#open=|[#&]open=/.test(href) ? " cm-evidence" : ""), attributes: href ? { "data-href": href, title: href.startsWith("#") ? "누르면 열어요" : href } : {} }).range(lm[0].to, lm[1].from));
            if (!touches(n.from, n.to)) {
              pushReplace(lm[0].from, lm[0].to);
              pushReplace(lm[1].from, n.to);
            }
            return false;
          }
          case "Image": {
            if (!sameLine(n.from, n.to)) return false;
            const url = n.getChild("URL");
            const src = url ? doc.sliceString(url.from, url.to) : "";
            const lm = marks(n, "LinkMark");
            const alt = lm.length >= 2 ? doc.sliceString(lm[0].to, lm[1].from) : "";
            if (/^\/api\/assets\/[\w-]+$/.test(src) && !touches(n.from, n.to)) pushReplace(n.from, n.to, Decoration.replace({ widget: new Picture(src, alt) }));
            return false;
          }
        }
      },
    });
  }
  return Decoration.set(out, true);
}

function marks(n: SyntaxNode, name: string) {
  const out: SyntaxNode[] = [];
  for (let c = n.firstChild; c; c = c.nextSibling) if (c.name === name) out.push(c);
  return out;
}

/** Return the Markdown link href at `pos` (for keyboard Ctrl+Enter activation), or null. */
export function linkAt(view: EditorView, pos: number): string | null {
  let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, -1);
  while (node && node.name !== "Link") node = node.parent;
  if (!node) {
    node = syntaxTree(view.state).resolveInner(pos, 1);
    while (node && node.name !== "Link") node = node.parent;
  }
  const url = node?.getChild("URL");
  return url ? view.state.doc.sliceString(url.from, url.to) : null;
}

export function livePreview(onLink: (href: string, e: MouseEvent) => void) {
  return [
    ViewPlugin.fromClass(class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = build(view); }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = build(u.view);
      }
    }, { decorations: (v) => v.decorations }),
    EditorView.domEventHandlers({
      mousedown(e) {
        const a = (e.target as HTMLElement).closest?.("[data-href]");
        if (!a || e.button !== 0 || e.shiftKey || e.altKey) return false;
        e.preventDefault();
        onLink(a.getAttribute("data-href")!, e);
        return true;
      },
    }),
  ];
}

/** The smallest change that turns `a` into `b` (keeps the caret and the undo history sensible). */
export function diffChange(a: string, b: string) {
  let from = 0;
  const max = Math.min(a.length, b.length);
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  let ea = a.length, eb = b.length;
  while (ea > from && eb > from && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) { ea--; eb--; }
  return { from, to: ea, insert: b.slice(from, eb) };
}

export const editorTheme = EditorView.theme({
  "&": { fontSize: "1rem", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit", overflow: "visible" },
  ".cm-content": { padding: "0", minHeight: "20rem", lineHeight: "2rem", fontFamily: "inherit", caretColor: "hsl(var(--foreground))" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: "hsl(var(--muted-foreground) / .7)" },
  ".cm-h": { fontWeight: "700", lineHeight: "1.5" },
  ".cm-h1": { fontSize: "1.75em", paddingTop: ".6em" },
  ".cm-h2": { fontSize: "1.4em", paddingTop: ".5em" },
  ".cm-h3": { fontSize: "1.2em", paddingTop: ".4em" },
  // quoted passages are the memo's evidence: the reading face and an ink rule, as in the redesign
  ".cm-quote": { borderLeft: "2px solid hsl(var(--foreground))", paddingLeft: "1em !important", color: "hsl(var(--foreground))", fontFamily: "var(--font-read)" },
  ".cm-codeblock": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: ".9em", backgroundColor: "hsl(var(--muted))", paddingLeft: ".75em !important" },
  ".cm-inline-code": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: ".9em", backgroundColor: "hsl(var(--muted))", borderRadius: "4px", padding: "0 .2em" },
  ".cm-strong": { fontWeight: "700" },
  ".cm-em": { fontStyle: "italic" },
  ".cm-strike": { textDecoration: "line-through" },
  ".cm-md-table": { fontFamily: "ui-monospace, monospace", background: "hsl(var(--muted) / .42)", paddingInline: ".45rem" },
  ".cm-md-table-head": { fontWeight: "650" },
  ".cm-md-table-separator": { color: "hsl(var(--muted-foreground))" },
  ".cm-link": { color: "hsl(var(--primary))", textDecoration: "underline", textUnderlineOffset: "3px", cursor: "pointer" },
  ".cm-evidence": { textDecorationStyle: "dotted" },
  ".cm-bullet": { display: "inline-block", width: "1.2em", color: "hsl(var(--muted-foreground))" },
  ".cm-task-box": { width: "1rem", height: "1rem", margin: "0 .5em 0 .1em", verticalAlign: "-2px", cursor: "pointer", accentColor: "hsl(var(--primary))" },
  ".cm-task-done": { color: "hsl(var(--muted-foreground))", textDecoration: "line-through" },
  ".cm-rule": { display: "inline-block", width: "100%", borderTop: "1px solid hsl(var(--border))", verticalAlign: "middle" },
  ".cm-picture": { display: "block", maxWidth: "100%", maxHeight: "28rem", borderRadius: "8px", margin: ".5rem 0" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: "hsl(var(--primary) / .18) !important" },
});

