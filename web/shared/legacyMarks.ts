/** HTML wrappers emitted by older ReFind versions. New edits use Markdown syntax. */
export function legacyMark(tag: string): "u" | "mark" | "span" | null {
  if (tag === "<u>") return "u";
  if (tag === "<mark>") return "mark";
  return /^<span data-refind-color="(?:red|blue|green|violet)">$/.test(tag) ? "span" : null;
}
