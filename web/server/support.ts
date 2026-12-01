// "근거 찾기" and "근거 검사" on the server: search the originals the way 묻기 does (plan + matches), pick exact
// passages from each found document, and let the model judge them (one call to make search words, one to judge;
// one call for a whole memo's check). Without AI: search candidates without verdicts / no check.
// Only the memo sentence(s) and document excerpts go to the model.
import type { Ai } from "./ai.ts";
import type { Item } from "../shared/types.ts";
import { matches, plan } from "./ask.ts";
import { hitAt } from "../shared/locate.ts";
import {
  checkPrompt, parseChecks, parsePicks, parseQueries, passagesIn, pickPrompt, queryPrompt,
  type CheckItem, type CheckResult, type SupportCandidate, type SupportResult,
} from "../shared/support.ts";

type Found = Item[] & { more?: boolean };
export interface SupportDeps {
  search: (q: string) => Promise<Found>;
  rawText: (id: string) => Promise<{ text: string | null; revision: string }>;
  ai: Ai | null;
}

/** documents read for one sentence, and passages shown / judged */
const DOCS = 6;
const PASSAGES = 10;
const SHOWN = 3;
const errText = (e: unknown) => String((e as Error)?.message || e).slice(0, 200);

export async function findSupport(sentence: string, deps: SupportDeps): Promise<SupportResult> {
  const own = plan(sentence).terms.slice(0, 6);
  let queries: string[] = [];
  let aiState: SupportResult["ai"] = deps.ai ? "on" : "off";
  let aiError: string | undefined;
  if (deps.ai) {
    try {
      queries = parseQueries(await deps.ai.chat(queryPrompt(sentence))) ?? [];
    } catch (e) {
      aiState = "error";
      aiError = errText(e);
    }
  }
  // each query as 묻기 would search it; the sentence's own words when the model gave none (or found nothing)
  const lists: Item[][] = [];
  for (const q of queries) lists.push((await matches(plan(q), deps.search)).items);
  if (!lists.some((l) => l.length) && own.length) {
    lists.push((await matches({ terms: own, kind: null, nas: false, from: null, to: null, when: null }, deps.search)).items);
    if (!queries.length) queries = [own.join(" ")];
  }
  // interleave: the best of each query first
  const items: Item[] = [];
  for (let i = 0; items.length < DOCS && lists.some((l) => l[i]); i++)
    for (const l of lists) if (l[i] && !items.some((x) => x.id === l[i].id) && items.length < DOCS) items.push(l[i]);
  const terms = [...new Set([...own, ...queries.flatMap((q) => q.split(/\s+/))].filter((t) => t.length >= 2))];

  const read = await Promise.all(items.map((it) => deps.rawText(it.id).then((r) => ({ it, ...r }), () => null)));
  const cands: SupportCandidate[] = [];
  const ranked: { c: SupportCandidate; score: number }[] = [];
  const seen = new Set<string>();
  for (const r of read) {
    if (!r?.text) continue;
    for (const p of passagesIn(r.text, terms, 2)) {
      const h = hitAt(r.text, p.start, p.end);
      // the same words in another copy of a document are one passage
      const same = h.quote.replace(/\s+/g, " ").trim();
      if (seen.has(same)) continue;
      seen.add(same);
      ranked.push({ c: { itemId: r.it.id, title: r.it.fileName || r.it.title, revision: r.revision, hit: { start: h.start, end: h.end, quote: h.quote, page: h.page, line: h.line } }, score: p.score });
    }
  }
  // the best passage of every document first, then second-best ones
  const firsts = ranked.filter((x, i) => ranked.findIndex((y) => y.c.itemId === x.c.itemId) === i);
  const rest = ranked.filter((x) => !firsts.includes(x));
  for (const x of [...firsts.sort((a, b) => b.score - a.score), ...rest.sort((a, b) => b.score - a.score)].slice(0, PASSAGES)) cands.push(x.c);

  const base = { sentence, queries, terms };
  if (!deps.ai || aiState === "error" || !cands.length) return { ...base, candidates: cands.slice(0, SHOWN), ai: aiState, ...(aiError ? { aiError } : {}) };
  const ids = cands.map((_, i) => `P${i + 1}`);
  try {
    const raw = await deps.ai.chat(pickPrompt(sentence, cands.map((c, i) => ({ id: ids[i], title: c.title, where: c.hit.page ? `${c.hit.page}쪽` : `${c.hit.line}줄`, text: c.hit.quote }))));
    const picks = parsePicks(raw, ids);
    if (!picks) return { ...base, candidates: cands.slice(0, SHOWN), ai: "error", aiError: "AI 답을 읽지 못했어요" };
    return { ...base, candidates: picks.map((p) => ({ ...cands[ids.indexOf(p.id)], verdict: p.verdict, reason: p.reason })), ai: "on" };
  } catch (e) {
    return { ...base, candidates: cands.slice(0, SHOWN), ai: "error", aiError: errText(e) };
  }
}

/** citations checked in one request (one model call) */
export const CHECK_MAX = 20;

export async function checkSupport(items: CheckItem[], deps: Pick<SupportDeps, "rawText" | "ai">): Promise<CheckResult> {
  if (!deps.ai) return { ai: "off", results: [] };
  const texts = new Map<string, Promise<string | null>>();
  const textOf = (id: string) => {
    if (!texts.has(id)) texts.set(id, deps.rawText(id).then((r) => r.text, () => null));
    return texts.get(id)!;
  };
  const prepared = await Promise.all(items.slice(0, CHECK_MAX).map(async (it, i) => {
    const text = await textOf(it.itemId);
    // the quote the link carries, else the range in the original; a little of what is around it, for context
    let at = text && it.quote ? (text.slice(it.start, it.end) === it.quote ? it.start : text.indexOf(it.quote)) : text ? it.start : -1;
    const quote = it.quote ?? (text && it.end <= text.length ? text.slice(it.start, it.end) : "");
    if (at < 0 || !text) at = -1;
    const context = at >= 0 && text ? text.slice(Math.max(0, at - 300), Math.min(text.length, at + quote.length + 300)) : undefined;
    return { n: i + 1, claim: it.claim, quote, title: it.title, context };
  }));
  const usable = prepared.filter((p) => p.claim.trim() && p.quote.trim());
  if (!usable.length) return { ai: "on", results: [] };
  try {
    const raw = await deps.ai.chat(checkPrompt(usable));
    const results = parseChecks(raw, usable.map((p) => p.n));
    return results ? { ai: "on", results } : { ai: "error", aiError: "AI 답을 읽지 못했어요", results: [] };
  } catch (e) {
    return { ai: "error", aiError: errText(e), results: [] };
  }
}

/** a check request as the client sends it; anything else is refused */
export function readCheckItems(x: unknown): CheckItem[] | null {
  const list = (x as { items?: unknown })?.items;
  if (!Array.isArray(list) || !list.length || list.length > CHECK_MAX) return null;
  const out: CheckItem[] = [];
  for (const v of list) {
    const o = v as Record<string, unknown>;
    if (!o || typeof o.claim !== "string" || typeof o.itemId !== "string" || !/^(nas:)?[\w-]{1,100}$/.test(o.itemId)) return null;
    if (!Number.isInteger(o.start) || !Number.isInteger(o.end) || (o.end as number) <= (o.start as number) || (o.start as number) < 0) return null;
    if (typeof o.revision !== "string" || typeof o.title !== "string" || (o.quote !== null && typeof o.quote !== "string")) return null;
    out.push({ claim: o.claim.slice(0, 1000), itemId: o.itemId, start: o.start as number, end: o.end as number, revision: o.revision.slice(0, 120), quote: o.quote === null ? null : (o.quote as string).slice(0, 2000), title: o.title.slice(0, 200) });
  }
  return out;
}
