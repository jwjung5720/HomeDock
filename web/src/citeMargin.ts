/**
 * Margin citations ("여백 출처 표시") for the memo editor: beside each paragraph that cites an original, a small
 * mark with the source's short name and place ("수업노트 · 3쪽"). It opens that original at the quoted words
 * through the same path as clicking the link itself, and says in words when the original changed or went away.
 * The memo stays plain Markdown: this only decorates. Wide editor column: the right margin (CSS container query);
 * narrow (phones, or beside the original): small, at the end of the paragraph's first line.
 * Cheap while typing: the marks are re-read from the text, but each original is fetched at most once a minute
 * (after typing pauses), and a check is reused until the link or the original's revision changes.
 */
import { StateEffect, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { api, locateApi } from "./api.ts";
import { checkEvidence } from "../shared/evidence.ts";
import { citeBlocks, isMissing, marginState, placeWords, sourceName, type MarginState } from "../shared/citeMargin.ts";
import { claimsOf } from "../shared/support.ts";
import { supportChecks, verdictTone, type Checked } from "./supportChecks.ts";

type Source = { text: string | null; revision: string } | { error: string };
type Meta = { title: string; folder: string };
const FRESH = 60_000;
const DEBOUNCE = 700;
const sources = new Map<string, { at: number; value: Source | null; pending: Promise<unknown> | null }>();
const metas = new Map<string, Meta | null | "pending">();
/** checks by link + the original's revision, so typing elsewhere does not re-check */
const checks = new Map<string, MarginState & { hit?: { page?: number | null; line: number } }>();

const refresh = StateEffect.define<null>();

const sourceKey = (v: Source | null) => (!v ? "" : "error" in v ? "e:" + v.error : "r:" + v.revision);

/** fetch what is missing or old; resolves when anything new arrived */
function load(ids: Set<string>): Promise<boolean>[] {
  const out: Promise<boolean>[] = [];
  for (const id of ids) {
    const s = sources.get(id);
    if (!s || (!s.pending && Date.now() - s.at > FRESH)) {
      const entry: { at: number; value: Source | null; pending: Promise<unknown> | null } = { at: Date.now(), value: s?.value ?? null, pending: null };
      const p = locateApi.text(id).then((t): Source => t, (e: Error): Source => ({ error: e.message || "" })).then((v) => {
        const changed = sourceKey(entry.value) !== sourceKey(v);
        entry.value = v; entry.pending = null; entry.at = Date.now();
        return changed;
      });
      entry.pending = p;
      sources.set(id, entry);
      out.push(p);
    }
    if (!metas.has(id)) {
      metas.set(id, "pending");
      out.push(api.item(id, "").then(
        (d) => { metas.set(id, { title: d.fileName || d.title, folder: d.where?.label || "" }); return true; },
        () => { metas.set(id, null); return false; },
      ));
    }
  }
  return out;
}

interface MarkData { href: string; short: string; where: string; tag: string | null; label: string; check: Checked | null }

class Marks extends WidgetType {
  constructor(readonly items: MarkData[], readonly open: (href: string) => void) { super(); }
  eq(o: Marks) { return o.items.length === this.items.length && o.items.every((m, i) => JSON.stringify(m) === JSON.stringify(this.items[i])); }
  toDOM() {
    const box = document.createElement("span");
    box.className = "cm-cite-margin";
    for (const m of this.items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cm-cite-mark";
      if (m.tag) b.dataset.warn = "";
      b.setAttribute("aria-label", m.label);
      b.title = m.label;
      const name = document.createElement("span");
      name.className = "cm-cite-name";
      name.textContent = m.short;
      b.append(name);
      if (m.where) {
        const w = document.createElement("span");
        w.className = "cm-cite-where";
        w.textContent = m.where;
        b.append(w);
      }
      if (m.tag) {
        const t = document.createElement("em");
        t.textContent = m.tag;
        b.append(t);
      }
      b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret stays in the text
      b.addEventListener("click", (e) => { e.preventDefault(); this.open(m.href); });
      box.append(b);
      if (m.check) {
        // what 근거 검사 said: the word, and the reason on hover / for screen readers
        const c = document.createElement("span");
        c.className = "cm-cite-check";
        c.dataset.verdict = verdictTone(m.check.verdict);
        c.textContent = m.check.verdict;
        c.title = `근거 검사: ${m.check.verdict} · ${m.check.reason}`;
        box.append(c);
      }
    }
    return box;
  }
  ignoreEvent() { return true; }
}

function build(view: EditorView, open: (href: string) => void): { deco: DecorationSet; ids: Set<string> } {
  const doc = view.state.doc;
  const blocks = citeBlocks(doc.toString());
  const out: Range<Decoration>[] = [];
  const ids = new Set<string>();
  // the memo words beside each citation, only while a 근거 검사 result is around
  const claims = supportChecks.size && blocks.length ? claimsOf(doc.toString()) : [];
  const checkOf = (e: { href: string; line: number }) => {
    const c = claims.find((x) => x.evidence.href === e.href && x.evidence.line === e.line);
    return c ? supportChecks.get(e.href, c.claim) : null;
  };
  for (const b of blocks) {
    if (b.line > doc.lines) continue;
    const line = doc.line(b.line);
    const items = b.items.map((e): MarkData => {
      ids.add(e.itemId);
      const name = sourceName(e.label);
      const src = sources.get(e.itemId)?.value ?? null;
      let st: (MarginState & { hit?: { page?: number | null; line: number } }) | null = null;
      if (src && "error" in src) st = marginState({ status: isMissing(src.error) ? "missing" : "error" });
      else if (src) {
        const key = e.href + "\n" + src.revision;
        st = checks.get(key) ?? null;
        if (!st) {
          const c = checkEvidence(src.text, src.revision, e);
          st = { ...marginState(c), hit: "hit" in c ? c.hit : undefined };
          checks.set(key, st);
        }
      }
      const where = name.where || (st?.hit ? placeWords(st.hit) : "");
      const meta = metas.get(e.itemId);
      const full = meta && meta !== "pending" ? meta.title : name.full;
      const folder = meta && meta !== "pending" && meta.folder ? `, ${meta.folder}` : "";
      const label = `근거 원문 ${full}${where ? " · " + where : ""}${folder}${st?.tag ? ` (${st.tag}: ${st.note})` : ""}. 누르면 원문의 인용한 곳을 열어요`;
      const check = claims.length ? checkOf(e) : null;
      return { href: e.href, short: name.short, where, tag: st?.tag ?? null, label: label + (check ? ` 근거 검사: ${check.verdict}, ${check.reason}` : ""), check };
    });
    out.push(Decoration.line({ class: "cm-cited" }).range(line.from));
    out.push(Decoration.widget({ widget: new Marks(items, open), side: 1 }).range(line.to));
  }
  return { deco: Decoration.set(out, true), ids };
}

/** draw the marks again (a 근거 검사 result arrived) */
export const redrawCiteMargin = (view: EditorView) => view.dispatch({ effects: refresh.of(null) });

/** the margin marks; `open` gets the citation's href (the same one the link would open) */
export function citeMargin(open: (href: string) => void) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    ids: Set<string>;
    timer: ReturnType<typeof setTimeout> | undefined;
    gone = false;
    constructor(readonly view: EditorView) {
      const b = build(view, open);
      this.decorations = b.deco;
      this.ids = b.ids;
      this.fetch();
    }
    update(u: ViewUpdate) {
      const again = u.transactions.some((t) => t.effects.some((e) => e.is(refresh)));
      if (!u.docChanged && !again) return;
      const b = build(u.view, open);
      this.decorations = b.deco;
      this.ids = b.ids;
      if (u.docChanged) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.fetch(), DEBOUNCE);
      }
    }
    fetch() {
      for (const p of load(this.ids)) void p.then((changed) => {
        if (changed && !this.gone) this.view.dispatch({ effects: refresh.of(null) });
      });
    }
    destroy() { this.gone = true; clearTimeout(this.timer); }
  }, { decorations: (v) => v.decorations });
}
