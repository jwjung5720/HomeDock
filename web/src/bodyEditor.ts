import type { EditorView } from "@codemirror/view";

/**
 * The memo editor's text box, with the parts of a textarea's interface the rest of the app (and the browser
 * tests) use: the text as `value`, the caret as `selectionStart`/`selectionEnd`, and `setSelectionRange`.
 */
export type BodyEditor = HTMLElement & {
  view: EditorView;
  value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
};

export function bodyEditor(view: EditorView): BodyEditor {
  const el = view.contentDOM as BodyEditor;
  Object.defineProperties(el, {
    view: { value: view, configurable: true },
    value: { get: () => view.state.doc.toString(), configurable: true },
    selectionStart: { get: () => view.state.selection.main.from, configurable: true },
    selectionEnd: { get: () => view.state.selection.main.to, configurable: true },
    setSelectionRange: {
      value: (start: number, end: number) => {
        const len = view.state.doc.length;
        view.dispatch({ selection: { anchor: Math.min(start, len), head: Math.min(end, len) }, scrollIntoView: true });
      },
      configurable: true,
    },
  });
  return el;
}
