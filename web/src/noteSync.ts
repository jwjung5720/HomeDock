// Autosave for one note, kept outside React so switching tabs, views or notes never drops an edit.
// Rules:
//  - at most one save request per note is in flight; edits made meanwhile are sent right after it answers,
//    so answers can't arrive out of order and an older answer never replaces newer text
//  - every save names the version it was based on; if the note changed elsewhere the server refuses (409)
//    and the user chooses which text to keep: nothing is overwritten silently
//  - each tab backs up its unsaved text under its own key until the server has it, so a reload restores it;
//    another tab's save never clears it. Text a closed tab left behind is restored when it is based on the
//    current version, and otherwise offered next to the note ("others") for the user to look at and pick
//  - failed saves (offline, server error) are retried with growing pauses, and can be retried by hand
import { sameContent, suggestTitle, type Note, type NoteContent } from "../shared/notes.ts";

export type SaveStatus = "loading" | "saved" | "pending" | "saving" | "error" | "conflict" | "missing";
export interface SyncState {
  status: SaveStatus;
  /** the note as the server last confirmed it */
  note: Note | null;
  /** what the editor shows */
  draft: NoteContent | null;
  error: string;
  /** the server's newer note while status is "conflict" */
  conflict: Note | null;
  /** text from this browser that was not saved before a reload (shown with the conflict) */
  restored: boolean;
  /** ms until the next automatic retry, when status is "error" */
  retryIn: number | null;
  /** unsaved text closed tabs left for this note, that differs from it (newest first) */
  others: OtherDraft[];
}
export interface OtherDraft extends NoteContent {
  key: string;
  at: string;
  /** the version it was based on is not the note's current one (someone saved after it) */
  stale: boolean;
}
export interface SyncApi {
  get(id: string): Promise<Note | null>;
  put(id: string, c: NoteContent, baseVersion: number, opts?: { keepalive?: boolean }): Promise<{ ok: true; note: Note } | { ok: false; current: Note | null }>;
}
export interface DraftStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  /** all keys (to find what other tabs left); without it only this tab's own copy is seen */
  keys?(): string[];
}
/** this browser tab, and whether the tab that wrote a draft is still open */
export interface TabInfo {
  id: string;
  alive(id: string): boolean;
}
interface Backup extends NoteContent {
  base: number;
  at: string;
}
export interface SyncDeps {
  api: SyncApi;
  drafts: DraftStore | null;
  /** quiet time after the last keystroke before saving */
  delay?: number;
  retries?: number[];
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  tab?: TabInfo;
  /** keep the note as it is now as an earlier version (before text from a closed tab replaces it) */
  keepVersion?: (id: string) => Promise<unknown>;
}

const content = (n: NoteContent): NoteContent => ({ title: n.title, body: n.body, project: n.project ?? null });
export const draftKey = (id: string) => `refind-note-draft:${id}`;
/** a tab's own copy; the bare key is the one all tabs shared before (read as left by a closed tab) */
const tabKey = (id: string, tab: string) => (tab ? `${draftKey(id)}:${tab}` : draftKey(id));
/** drafts left more than this long ago are dropped */
const OTHER_MAX_AGE = 30 * 86_400_000;
const NO_TAB: TabInfo = { id: "", alive: () => false };
function parseBackup(raw: string | null): Backup | null {
  try {
    const b = raw ? JSON.parse(raw) : null;
    return b && typeof b.title === "string" && typeof b.body === "string" && Number.isSafeInteger(b.base) ? { ...b, project: b.project ?? null } : null;
  } catch {
    return null;
  }
}

export class NoteSync {
  readonly id: string;
  state: SyncState = { status: "loading", note: null, draft: null, error: "", conflict: null, restored: false, retryIn: null, others: [] };
  private deps: Required<Omit<SyncDeps, "drafts" | "keepVersion">> & { drafts: DraftStore | null; keepVersion?: SyncDeps["keepVersion"] };
  private listeners = new Set<() => void>();
  private timer: unknown = null;
  private inflight: Promise<void> | null = null;
  private loading: Promise<void> | null = null;
  private failures = 0;
  /** bumped on every local change, so a slow refresh can tell it is out of date */
  private edits = 0;
  onSaved: ((n: Note) => void) | null = null;

  constructor(id: string, deps: SyncDeps) {
    this.id = id;
    this.deps = {
      delay: 700,
      retries: [2000, 5000, 15000, 30000],
      setTimer: (f, ms) => setTimeout(f, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      tab: NO_TAB,
      ...deps,
    };
  }
  private get key() {
    return tabKey(this.id, this.deps.tab.id);
  }

  subscribe(f: () => void) {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  }
  private set(p: Partial<SyncState>) {
    this.state = { ...this.state, ...p };
    for (const f of this.listeners) f();
  }

  // ---- local copy of unsaved text
  private readBackup(): Backup | null {
    try {
      return parseBackup(this.deps.drafts?.getItem(this.key) ?? null);
    } catch {
      return null;
    }
  }
  private drop(key: string) {
    try {
      this.deps.drafts?.removeItem(key);
    } catch {}
  }

  /**
   * Copies of this note's unsaved text left by tabs that are closed now (and the old shared key).
   * Those equal to `n` or very old are removed; a live tab's copy is its own business.
   */
  private leftBehind(n: Note): (Backup & { key: string })[] {
    const d = this.deps.drafts;
    let keys: string[] = [];
    try {
      keys = d?.keys?.() ?? [];
    } catch {}
    const prefix = draftKey(this.id);
    const out: (Backup & { key: string })[] = [];
    for (const k of keys) {
      if (k === this.key || (k !== prefix && !k.startsWith(prefix + ":"))) continue;
      const owner = k === prefix ? "" : k.slice(prefix.length + 1);
      if (owner && this.deps.tab.alive(owner)) continue;
      const b = parseBackup(d!.getItem(k));
      if (!b || sameContent(b, n) || !(Date.now() - Date.parse(b.at) < OTHER_MAX_AGE)) {
        this.drop(k);
        continue;
      }
      out.push({ ...b, key: k });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }
  private offer(list: (Backup & { key: string })[], n: Note) {
    const others = list.map((b): OtherDraft => ({ key: b.key, title: b.title, body: b.body, project: b.project, at: b.at, stale: b.base !== n.version }));
    if (others.length || this.state.others.length) this.set({ others });
  }
  private writeBackup() {
    const { draft, note } = this.state;
    if (!draft || !note) return;
    try {
      if (sameContent(draft, note)) this.deps.drafts?.removeItem(this.key);
      else this.deps.drafts?.setItem(this.key, JSON.stringify({ ...draft, base: note.version, at: new Date().toISOString() } satisfies Backup));
    } catch {
      // storage full or blocked: the server copy is still being saved
    }
  }

  /** Read the note once. A copy of unsaved text from before a reload wins if the server hasn't moved on. */
  load(): Promise<void> {
    this.loading ??= (async () => {
      let n: Note | null;
      try {
        n = await this.deps.api.get(this.id);
      } catch (e) {
        this.loading = null; // let a later call try again
        this.set({ status: "error", error: (e as Error).message || "메모를 불러오지 못했어요" });
        throw e;
      }
      if (!n) return this.set({ status: "missing", error: "" });
      let b = this.readBackup();
      const left = this.leftBehind(n);
      // nothing of this tab's own: a closed tab's text based on the current version comes back by itself (offline, then closed)
      if ((!b || sameContent(b, n)) && left[0] && left[0].base === n.version) {
        b = left.shift()!;
        this.drop((b as Backup & { key: string }).key);
      }
      this.offer(left, n);
      if (b && !sameContent(b, n)) {
        if (b.base === n.version) {
          this.set({ note: n, draft: content(b), status: "pending", error: "", restored: true });
          this.schedule(0);
        } else this.set({ note: n, draft: content(b), status: "conflict", conflict: n, error: "", restored: true });
        this.writeBackup(); // under this tab's key from now on
        return;
      }
      this.drop(this.key);
      this.set({ note: n, draft: content(n), status: "saved", error: "" });
    })();
    return this.loading;
  }

  /** Start from a note the server just made (no extra request). */
  seed(n: Note) {
    if (this.state.note) return;
    this.loading = Promise.resolve();
    this.set({ note: n, draft: content(n), status: "saved", error: "" });
  }

  edit(p: Partial<NoteContent>) {
    const { draft, status } = this.state;
    if (!draft || status === "loading" || status === "missing") return;
    const next = { ...draft, ...p };
    if (sameContent(next, draft)) return;
    this.edits++;
    this.set({ draft: next, status: status === "conflict" ? "conflict" : status === "saving" ? "saving" : "pending" });
    this.writeBackup();
    if (status !== "conflict") this.schedule(this.deps.delay);
  }

  private get cursorKey() {
    return this.deps.tab.id ? `refind-note-cursor:${this.id}:${this.deps.tab.id}` : `refind-note-cursor:${this.id}`;
  }
  get cursor(): number | null {
    try {
      const raw = this.deps.drafts?.getItem(this.cursorKey);
      return raw && /^\d+$/.test(raw) ? Number(raw) : this.lastCursor;
    } catch { return this.lastCursor; }
  }
  private lastCursor: number | null = null;
  rememberCursor(at: number) {
    this.lastCursor = at;
    try { this.deps.drafts?.setItem(this.cursorKey, String(at)); } catch { /* storage unavailable */ }
  }

  /** Synchronously insert Markdown into the already-loaded draft (used by append and desk handoff). */
  stageAppend(md: string, atCursor = false, suggest = true) {
    const d = this.state.draft;
    if (!d) throw new Error("메모가 없어요");
    // suggest a title only when starting an empty memo with a quote (never override a title the user cleared)
    const title = !suggest || d.title.trim() || d.body.trim() ? {} : { title: suggestTitle(d.body, md) };
    if (atCursor && this.cursor !== null) {
      // after the line the caret is on, so the sentence being written is not cut in two, with blank lines
      // around it (a Markdown quote swallows the line right after it); the caret stays where the writer was
      const caret = Math.min(this.cursor, d.body.length);
      const end = d.body.indexOf("\n", caret);
      const before = d.body.slice(0, end < 0 ? d.body.length : end).replace(/\n+$/, "");
      const after = d.body.slice(before.length).replace(/^\n+/, "");
      const body = (before ? before + "\n\n" : "") + md + (after ? "\n\n" + after : "\n");
      // into an empty memo: go on writing below the quote (the caret on the quote line shows its "> " mark)
      this.rememberCursor(before ? Math.min(caret, before.length) : body.length);
      this.edit({ ...title, body });
      return;
    }
    const body = d.body.replace(/\s+$/, "");
    this.edit({ ...title, body: (body ? body + "\n\n" : "") + md + "\n" });
  }

  /** Add Markdown at the end of the body (evidence from a document), loading the note first if needed. */
  async append(md: string, atCursor = false) {
    await this.load();
    this.stageAppend(md, atCursor);
    await this.flush();
  }

  private schedule(ms: number) {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      void this.flush();
    }, ms);
  }

  /** Send the current text now (waits for a request already in flight, then sends what is newer). */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      this.deps.clearTimer(this.timer);
      this.timer = null;
    }
    while (this.inflight) await this.inflight;
    const { draft, note, status } = this.state;
    if (!draft || !note || status === "conflict" || status === "missing" || status === "loading") return;
    if (sameContent(draft, note)) {
      if (status !== "saved") this.set({ status: "saved", error: "", retryIn: null });
      this.writeBackup();
      return;
    }
    const sent = draft;
    this.set({ status: "saving", retryIn: null });
    this.inflight = (async () => {
      try {
        const r = await this.deps.api.put(this.id, sent, note.version);
        this.failures = 0;
        if (!r.ok) {
          if (!r.current) this.set({ status: "missing", error: "다른 곳에서 이 메모를 지웠어요" });
          else this.set({ status: "conflict", conflict: r.current, error: "" });
          return;
        }
        const currentDraft = this.state.draft!;
        const now = sameContent(currentDraft, sent) ? content(r.note) : currentDraft;
        this.set({ note: r.note, draft: now, status: sameContent(now, r.note) ? "saved" : "pending", error: "", restored: false });
        this.writeBackup();
        this.onSaved?.(r.note);
        if (!sameContent(now, r.note)) this.schedule(0); // typed while saving: send that too
      } catch (e) {
        this.failures++;
        const wait = this.deps.retries[Math.min(this.failures - 1, this.deps.retries.length - 1)];
        this.set({ status: "error", error: (e as Error).message || "저장하지 못했어요", retryIn: wait });
        this.schedule(wait);
      }
    })();
    try {
      await this.inflight;
    } finally {
      this.inflight = null;
    }
  }

  retry() {
    this.failures = 0;
    return this.flush();
  }

  /** Conflict: keep the text in this editor and save it over the newer version (the user chose to). */
  keepMine() {
    const c = this.state.conflict;
    if (!c) return Promise.resolve();
    this.set({ note: c, conflict: null, status: "pending", restored: false });
    this.writeBackup();
    return this.flush();
  }
  /** Conflict: drop the text in this editor and show the newer version. */
  takeTheirs() {
    const c = this.state.conflict;
    if (!c) return;
    this.edits++;
    this.set({ note: c, draft: content(c), conflict: null, status: "saved", restored: false, error: "" });
    this.writeBackup();
  }

  get editGeneration() {
    return this.edits;
  }

  /** The server saved a newer version on our behalf (a restored earlier version): show it, as if this tab had saved it. */
  adopt(n: Note, expectedEdits?: number): boolean {
    const cur = this.state.note;
    if (!cur || n.id !== this.id || n.version <= cur.version) return true;
    // the user kept typing while the restore/undo request was in flight: keep their draft and hand off to Conflict
    if (expectedEdits !== undefined && this.edits !== expectedEdits) {
      if (this.timer !== null) {
        this.deps.clearTimer(this.timer);
        this.timer = null;
      }
      this.set({ status: "conflict", conflict: n, error: "", retryIn: null });
      this.writeBackup();
      this.onSaved?.(n);
      return false;
    }
    this.edits++;
    this.set({ note: n, draft: content(n), conflict: null, status: "saved", restored: false, error: "", retryIn: null });
    this.writeBackup();
    this.onSaved?.(n);
    return true;
  }

  /**
   * Coming back to a note: if nothing is unsaved here, pick up a newer version saved elsewhere.
   * An answer that arrives after the user started typing is ignored.
   */
  async refresh() {
    if (this.state.status !== "saved" || this.inflight) return;
    const before = this.edits;
    let n: Note | null;
    try {
      n = await this.deps.api.get(this.id);
    } catch {
      return;
    }
    if (before !== this.edits || this.state.status !== "saved" || this.inflight) return;
    if (!n) return this.set({ status: "missing", error: "다른 곳에서 이 메모를 지웠어요" });
    if (this.state.note && n.version > this.state.note.version) this.set({ note: n, draft: content(n) });
    this.offer(this.leftBehind(n), n); // a tab closed meanwhile may have left text
  }

  /** Text a closed tab left: put it in this editor (what the note is now is kept as an earlier version first). */
  async takeOther(key: string) {
    const o = this.state.others.find((x) => x.key === key);
    if (!o) return;
    await this.flush();
    if (this.state.status !== "saved") throw new Error("메모를 먼저 저장해야 바꿀 수 있어요");
    await this.deps.keepVersion?.(this.id);
    this.drop(key);
    this.set({ others: this.state.others.filter((x) => x.key !== key) });
    this.edit({ title: o.title, body: o.body });
    await this.flush();
  }
  /** Text a closed tab left: throw it away. */
  dropOther(key: string) {
    this.drop(key);
    this.set({ others: this.state.others.filter((x) => x.key !== key) });
  }

  /** Page is going away: send unsaved text with keepalive (the local copy stays until the server confirms it). */
  sendBeacon() {
    const { draft, note, status } = this.state;
    if (!draft || !note || status === "conflict" || status === "missing" || sameContent(draft, note)) return;
    void this.deps.api.put(this.id, draft, note.version, { keepalive: true }).catch(() => {});
  }

  get dirty() {
    const { draft, note } = this.state;
    return !!draft && !!note && !sameContent(draft, note);
  }
}

/** One NoteSync per note for the whole page. */
export class NoteSyncs {
  private map = new Map<string, NoteSync>();
  private listeners = new Set<(n: Note) => void>();
  private deps: SyncDeps;
  constructor(deps: SyncDeps) {
    this.deps = deps;
  }
  get(id: string): NoteSync {
    let s = this.map.get(id);
    if (!s) {
      s = new NoteSync(id, this.deps);
      s.onSaved = (n) => this.listeners.forEach((f) => f(n));
      this.map.set(id, s);
    }
    return s;
  }
  peek(id: string) {
    return this.map.get(id) ?? null;
  }
  forget(id: string) {
    this.map.delete(id);
    try {
      const d = this.deps.drafts;
      for (const k of d?.keys?.() ?? [draftKey(id)]) if (k === draftKey(id) || k.startsWith(draftKey(id) + ":")) d?.removeItem(k);
    } catch {}
  }
  all() {
    return [...this.map.values()];
  }
  /** called after any note was saved (lists refresh their rows) */
  onSaved(f: (n: Note) => void) {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  }
}
