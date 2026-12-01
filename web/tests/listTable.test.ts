import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { listIndentChanges, tableRowChanges } from "../src/markdownEditing.ts";

const at = (doc: string, pos: number) => { const s = EditorState.create({ doc, selection: { anchor: pos }, extensions: [markdown({ base: markdownLanguage })] }); ensureSyntaxTree(s, doc.length, 5000); return s; };
const apply = (s: EditorState, spec: ReturnType<typeof listIndentChanges>) => s.update(spec!).state.doc.toString();

describe("list Tab", () => {
  it("indents a bullet by its marker width and outdents it back", () => {
    const s = at("- 위\n- 아래", 6);
    const once = apply(s, listIndentChanges(s, 1));
    expect(once).toBe("- 위\n  - 아래");
    const s2 = at(once, once.length);
    expect(apply(s2, listIndentChanges(s2, -1))).toBe("- 위\n- 아래");
  });
  it("uses three spaces under a numbered item, and handles tasks", () => {
    const s = at("1. 첫째\n2. 둘째", 8);
    expect(apply(s, listIndentChanges(s, 1))).toBe("1. 첫째\n   2. 둘째");
    const t = at("- [ ] 할 일", 3);
    expect(apply(t, listIndentChanges(t, 1))).toBe("  - [ ] 할 일");
  });
  it("leaves ordinary lines to Tab's other uses", () => {
    expect(listIndentChanges(at("그냥 문장", 2), 1)).toBeNull();
  });
});

describe("table Enter", () => {
  it("adds an empty row with the same cells and puts the caret in its first cell", () => {
    const doc = "| 개념 | 설명 |\n| --- | --- |\n| LRU | 오래된 것 |";
    const s = at(doc, doc.length);
    const spec = tableRowChanges(s)!;
    const next = s.update(spec).state;
    expect(next.doc.toString()).toBe(doc + "\n|  |  |");
    expect(next.selection.main.head).toBe(doc.length + 3);
  });
  it("leaves the table on Enter in an empty row", () => {
    const doc = "| a | b |\n| --- | --- |\n| 1 | 2 |\n|  |  |";
    const s = at(doc, doc.length - 3);
    const next = s.update(tableRowChanges(s)!).state;
    expect(next.doc.toString()).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |\n\n");
    expect(next.selection.main.head).toBe(next.doc.length);
  });
  it("does nothing outside a table", () => {
    expect(tableRowChanges(at("문장", 2))).toBeNull();
  });
});
