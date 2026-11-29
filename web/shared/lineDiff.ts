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

export type BodyDiffLine = DiffLine | { kind: "skip"; count: number };

/**
 * Whole-note comparison (an earlier version vs. now): common lines at the start and end are set aside first, so a long
 * note with one change stays cheap; runs of unchanged lines fold to `skip` with `context` lines kept around changes.
 * null when the changed middle is too large to compare line by line.
 */
export function bodyDiff(a: string, b: string, context = 2, maxCells = 4_000_000): BodyDiffLine[] | null {
  const A = a.split(/\r\n|\n/), B = b.split(/\r\n|\n/);
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const midA = A.slice(pre, A.length - suf), midB = B.slice(pre, B.length - suf);
  if (midA.length * midB.length > maxCells || midA.length > 65_000 || midB.length > 65_000) return null;
  const same = (from: number, to: number, shift: number): DiffLine[] => A.slice(from, to).map((text, k) => ({ kind: "same", text, then: from + k + 1, now: from + k + 1 + shift }));
  const mid = lineDiff(midA.map((text, k) => ({ n: pre + k + 1, text })), midB.map((text, k) => ({ n: pre + k + 1, text })));
  const all: DiffLine[] = [...same(0, pre, 0), ...mid, ...same(A.length - suf, A.length, B.length - A.length)];
  // fold long unchanged runs
  const out: BodyDiffLine[] = [];
  for (let i = 0; i < all.length; ) {
    if (all[i].kind !== "same") { out.push(all[i++]); continue; }
    let j = i;
    while (j < all.length && all[j].kind === "same") j++;
    const keepHead = i === 0 ? 0 : context, keepTail = j === all.length ? 0 : context;
    if (j - i > keepHead + keepTail + 1) {
      out.push(...all.slice(i, i + keepHead), { kind: "skip", count: j - i - keepHead - keepTail }, ...all.slice(j - keepTail, j));
    } else out.push(...all.slice(i, j));
    i = j;
  }
  return out;
}
