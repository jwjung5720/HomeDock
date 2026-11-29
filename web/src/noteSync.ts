// Autosave for one note, kept outside React so switching tabs, views or notes never drops an edit.
// Rules:
//  - at most one save request per note is in flight; edits made meanwhile are sent right after it answers,
//    so answers can't arrive out of order and an older answer never replaces newer text
//  - every save names the version it was based on; if the note changed elsewhere the server refuses (409)
//    and the user chooses which text to keep: nothing is overwritten silently
//  - each tab backs up its unsaved text separately until the server has it, so a reload restores it
//  - failed saves (offline, server error) are retried with growing pauses, and can be retried by hand
import { sameContent, type Note, type NoteContent } from "../shared/notes.ts";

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
}
export interface SyncApi {
  get(id: string): Promise<Note | null>;
  put(id: string, c: NoteContent, baseVersion: number, opts?: { keepalive?: boolean }): Promise<{ ok: true; note: Note } | { ok: false; current: Note | null }>;
}
export interface DraftStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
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
}

const content = (n: NoteContent): NoteContent => ({ title: n.title, body: n.body, project: n.project ?? null });
export const draftKey = (id: string) => `refind-note-draft:${id}`;

export class NoteSync {
  readonly id: string;
  state: SyncState = { status: "loading", note: null, draft: null, error: "", conflict: null, restored: false, retryIn: null };
  private deps: Required<Omit<SyncDeps, "drafts">> & { drafts: DraftStore | null };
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
      ...deps,
    };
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
      const raw = this.deps.drafts?.getItem(draftKey(this.id));
      const b = raw ? JSON.parse(raw) : null;
      return b && typeof b.title === "string" && typeof b.body === "string" && Number.isSafeInteger(b.base) ? { ...b, project: b.project ?? null } : null;
    } catch {
      return null;
    }
  }
  private writeBackup() {
    const { draft, note } = this.state;
    if (!draft || !note) return;
    try {
      if (sameContent(draft, note)) this.deps.drafts?.removeItem(draftKey(this.id));
      else this.deps.drafts?.setItem(draftKey(this.id), JSON.stringify({ ...draft, base: note.version, at: new Date().toISOString() } satisfies Backup));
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
      const b = this.readBackup();
      if (b && !sameContent(b, n)) {
        if (b.base === n.version) {
          this.set({ note: n, draft: content(b), status: "pending", error: "", restored: true });
          this.schedule(0);
        } else this.set({ note: n, draft: content(b), status: "conflict", conflict: n, error: "", restored: true });
        return;
      }
      try {
        this.deps.drafts?.removeItem(draftKey(this.id));
      } catch {}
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

  get cursor(): number | null {
    try {
      const raw = this.deps.drafts?.getItem("refind-note-cursor:" + this.id);
      return raw && /^\d+$/.test(raw) ? Number(raw) : this.lastCursor;
    } catch { return this.lastCursor; }
  }
  private lastCursor: number | null = null;
  rememberCursor(at: number) {
    this.lastCursor = at;
    try { this.deps.drafts?.setItem("refind-note-cursor:" + this.id, String(at)); } catch { /* storage unavailable */ }
  }

  /** Add Markdown at the end of the body (evidence from a document), loading the note first if needed. */
  async append(md: string, atCursor = false) {
    await this.load();
    const d = this.state.draft;
    if (!d) throw new Error("메모가 없어요");
    if (atCursor && this.cursor !== null) {
      // after the line the caret is on, so the sentence being written is not cut in two, with blank lines
      // around it (a Markdown quote swallows the line right after it); the caret stays where the writer was
      const caret = Math.min(this.cursor, d.body.length);
      const end = d.body.indexOf("\n", caret);
      const before = d.body.slice(0, end < 0 ? d.body.length : end).replace(/\n+$/, "");
      const after = d.body.slice(before.length).replace(/^\n+/, "");
      const body = (before ? before + "\n\n" : "") + md + (after ? "\n\n" + after : "\n");
      this.rememberCursor(Math.min(caret, before.length));
      this.edit({body});
      await this.flush();
      return;
    }
    const body = d.body.replace(/\s+$/, "");
    this.edit({ body: (body ? body + "\n\n" : "") + md + "\n" });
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

  /** The server saved a newer version on our behalf (a restored earlier version): show it, as if this tab had saved it. */
  adopt(n: Note) {
    const cur = this.state.note;
    if (!cur || n.id !== this.id || n.version <= cur.version) return;
    this.edits++;
    this.set({ note: n, draft: content(n), conflict: null, status: "saved", restored: false, error: "", retryIn: null });
    this.writeBackup();
    this.onSaved?.(n);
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
      this.deps.drafts?.removeItem(draftKey(id));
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
