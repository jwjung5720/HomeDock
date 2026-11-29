// Which lines changed between two short runs of lines (what Claude read then vs. the same range now).
// Longest-common-subsequence over whole lines; ranges are at most a few hundred lines, so O(n·m) is fine.

export type DiffLine = { kind: "same" | "del" | "add"; text: string; then: number | null; now: number | null };

export function lineDiff(a: { n: number; text: string }[], b: { n: number; text: string }[]): DiffLine[] {
  const m = a.length, n = b.length;
  const L = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a[i].text === b[j].text ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && a[i].text === b[j].text) { out.push({ kind: "same", text: a[i].text, then: a[i].n, now: b[j].n }); i++; j++; }
    // on a tie the removed line comes first, then what replaced it
    else if (i < m && (j === n || L[i + 1][j] >= L[i][j + 1])) { out.push({ kind: "del", text: a[i].text, then: a[i].n, now: null }); i++; }
    else { out.push({ kind: "add", text: b[j].text, then: null, now: b[j].n }); j++; }
  }
  return out;
}
