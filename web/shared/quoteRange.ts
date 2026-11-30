/**
 * The part of a quote the reader dragged over, as offsets into the quote. The page shows the quote with its
 * spacing collapsed, so the picked text is matched with any run of whitespace standing for any other;
 * `near` (where the selection started in the shown text) picks between repeats. null: not inside the quote.
 */
export function pickedRange(quote: string, picked: string, near = 0): { from: number; to: number } | null {
  const words = picked.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");
  let best: { from: number; to: number } | null = null;
  for (const m of quote.matchAll(re)) {
    const r = { from: m.index!, to: m.index! + m[0].length };
    if (!best || Math.abs(r.from - near) < Math.abs(best.from - near)) best = r;
  }
  if (!best || (best.from === 0 && best.to === quote.length)) return null; // the whole quote: nothing narrowed
  return best;
}
