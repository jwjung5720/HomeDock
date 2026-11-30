/**
 * "[] " or "[ ] " typed at the start of a line becomes a Markdown task ("- [ ] "), as Notion turns it into a
 * checkbox. Given the text and caret just after typing, the new text and caret, or null when nothing applies.
 */
export function taskShortcut(value: string, caret: number): { value: string; caret: number } | null {
  const m = value.slice(0, caret).match(/(^|\n)([ \t]*)\[ ?\] $/);
  if (!m) return null;
  const from = caret - m[0].length + m[1].length + m[2].length;
  // do not turn "[] " into a task inside a fenced code block
  let fenceChar = "";
  let fenceLen = 0;
  for (const line of value.slice(0, from).split(/\r?\n/)) {
    if (fenceChar) {
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
    } else {
      const open = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"))) {
        fenceChar = open[1][0];
        fenceLen = open[1].length;
      }
    }
  }
  if (fenceChar) return null;
  return { value: value.slice(0, from) + "- [ ] " + value.slice(caret), caret: from + 6 };
}
