// Word-level difference between the saved passage and its new version, for showing both side by side.
// Tokens are words (letters/digits), single punctuation marks and whitespace runs; whitespace differences
// alone are never reported as changes.

export interface DiffPart {
  t: string;
  op: "same" | "del" | "ins";
}

const tokens = (s: string) => s.normalize("NFC").match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) || [];
const isSpace = (t: string) => /^\s+$/.test(t);

/** Longest-common-subsequence diff over tokens. Long inputs fall back to a whole replace. */
export function diffWords(a: string, b: string, maxTokens = 600): DiffPart[] {
  const A = tokens(a);
  const B = tokens(b);
  if (A.length > maxTokens || B.length > maxTokens) return merge([{ t: a, op: "del" }, { t: b, op: "ins" }]);
  const eq = (x: string, y: string) => x === y || (isSpace(x) && isSpace(y));
  // dp[i][j] = LCS length of A[i..] and B[j..]
  const dp = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--)
    for (let j = B.length - 1; j >= 0; j--) dp[i][j] = eq(A[i], B[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    if (eq(A[i], B[j])) (out.push({ t: B[j], op: "same" }), i++, j++);
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ t: A[i++], op: "del" });
    else out.push({ t: B[j++], op: "ins" });
  }
  while (i < A.length) out.push({ t: A[i++], op: "del" });
  while (j < B.length) out.push({ t: B[j++], op: "ins" });
  return merge(out);
}

/** join neighbours with the same op; a lone space between two changes belongs to the change */
function merge(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  for (const p of parts) {
    if (!p.t) continue;
    const last = out[out.length - 1];
    if (last && last.op === p.op) last.t += p.t;
    else out.push({ ...p });
  }
  return out;
}

/** Old side (same + del) and new side (same + ins) of a diff, ready to render. */
export function sides(parts: DiffPart[]) {
  return { before: parts.filter((p) => p.op !== "ins"), after: parts.filter((p) => p.op !== "del") };
}
