/**
 * "[] " or "[ ] " typed at the start of a line becomes a Markdown task ("- [ ] "), as Notion turns it into a
 * checkbox. Given the text and caret just after typing, the new text and caret, or null when nothing applies.
 */
export function taskShortcut(value: string, caret: number): { value: string; caret: number } | null {
  const m = value.slice(0, caret).match(/(^|\n)([ \t]*)\[ ?\] $/);
  if (!m) return null;
  const from = caret - m[0].length + m[1].length + m[2].length;
  return { value: value.slice(0, from) + "- [ ] " + value.slice(caret), caret: from + 6 };
}
