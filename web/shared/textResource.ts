export const TEXT_EDIT_LIMIT = 1024 * 1024;

export function textFormat(name: string) {
  if (/\.(md|markdown)$/i.test(name)) return "markdown";
  if (/\.txt$/i.test(name)) return "plain";
  return null;
}
