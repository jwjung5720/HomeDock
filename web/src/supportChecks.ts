// What the last "근거 검사" said about each citation, for the margin marks beside it. Kept by link and the memo
// words beside it: once those words change, the old verdict no longer shows.
import type { CheckVerdict } from "../shared/support.ts";

export interface Checked { verdict: CheckVerdict; reason: string }
const checks = new Map<string, Checked>();
const key = (href: string, claim: string) => href + "\n" + claim;

export const supportChecks = {
  get: (href: string, claim: string) => checks.get(key(href, claim)) ?? null,
  set: (href: string, claim: string, c: Checked) => void checks.set(key(href, claim), c),
  get size() { return checks.size; },
};
/** a calm colour for a verdict (the word itself is always shown, not colour alone) */
export const verdictTone = (v: string) => (v === "뒷받침함" || v === "뒷받침" ? "ok" : v === "일부만" || v === "일부" ? "part" : "no");
