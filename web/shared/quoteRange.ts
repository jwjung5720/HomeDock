/**
 * The part of a quote the reader dragged over, as offsets into the quote. The page shows the quote with its
 * spacing collapsed, so the picked text is matched with any run of whitespace standing for any other;
 * `near` (where the selection started in the shown text) picks between repeats. null: not inside the quote.
 */
function collapsedOffset(s: string, pos: number): number {
  return s.slice(0, pos).replace(/^\s+/, "").replace(/\s+/g, " ").length;
}

export function pickedRange(quote: string, picked: string, near = 0): { from: number; to: number } | null {
  const words = picked.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");
  const collapsedTotal = collapsedOffset(quote, quote.length);
  const useRaw = near > collapsedTotal;
  const dist = (from: number) => Math.abs((useRaw ? from : collapsedOffset(quote, from)) - near);
  let best: { from: number; to: number } | null = null;
  let bestDist = Infinity;
  let m: RegExpExecArray | null;
  while ((m = re.exec(quote)) !== null) {
    const r = { from: m.index, to: m.index + m[0].length };
    const d = dist(r.from);
    if (!best || d < bestDist || (d === bestDist && Math.abs(r.from - near) < Math.abs(best.from - near))) {
      best = r;
      bestDist = d;
    }
    // advance by 1 character so overlapping matches (e.g. middle "aa" in "aaaa") are found
    re.lastIndex = m.index + 1;
  }
  if (!best || (best.from === 0 && best.to === quote.length)) return null; // the whole quote: nothing narrowed
  return best;
}
