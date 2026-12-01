import { toast } from "./Toast.tsx";
import { parseWhen } from "../../shared/when.ts";
import { taskShortcut } from "../../shared/taskShortcut.ts";
import { Check, FileText, Globe, Image as ImageIcon, Loader2, NotebookPen, NotebookText, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { OpenedItem, Todo } from "../../shared/types.ts";
import { captureMarkdown } from "../noteCapture.ts";
import { todosApi } from "../api.ts";
import { ago } from "../notesClient.ts";
import { readDesk, writeDesk } from "../deskStore.ts";
import { isoDay } from "./Calendar.tsx";
import { useNoteList, useNow } from "./Notes.tsx";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
/** where the caret was in the quick note, so a quote from the source beside it goes there */
let deskCaret: number | null = null;

/** The desk's draft (title, text, caret) at this moment: what "작성 중인 메모에 인용" turns into a memo. */
export function deskDraft() {
  const body = readDesk("body");
  return { title: readDesk("title").trim(), body, caret: deskCaret === null ? body.length : Math.min(deskCaret, body.length) };
}
/** the draft became a memo: the desk starts empty */
export function clearDeskDraft() {
  writeDesk("body", "");
  writeDesk("title", "");
  deskCaret = null;
}

/** The home page: today — a quick note, today's to-dos, and what was opened or written lately. */
export default function Home({ onNew, onOpenNote, onOpenItem, onCalendar, onNotes, creating }: {
  onNew: (body?: string) => Promise<boolean>;
  onOpenNote: (id: string) => void;
  onOpenItem: (id: string) => void;
  onCalendar: () => void;
  onNotes: () => void;
  creating: boolean;
}) {
  const now = useNow();
  const d = new Date(now);
  const today = isoDay(d);
  return (
    <div className="mx-auto max-w-[1040px] px-5 pb-20 pt-7 sm:px-10 sm:pt-12">
      <header className="flex items-baseline justify-between gap-3">
        <h1 className="text-[1.75rem] font-bold tracking-tight sm:text-4xl">최근 활동과 할 일</h1>
        <time dateTime={today} className="text-sm text-muted-foreground">{`${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK[d.getDay()]}요일`}</time>
      </header>
      <QuickNote onNew={onNew} creating={creating} />
      <div className="mt-9 grid gap-9 sm:mt-12 lg:grid-cols-[minmax(0,2fr)_minmax(13rem,1fr)] lg:gap-12">
        <Recent now={now} onOpenNote={onOpenNote} onOpenItem={onOpenItem} onNotes={onNotes} />
        <TodayTodos today={today} onCalendar={onCalendar} />
      </div>
    </div>
  );
}

function Section({ id, title, action, children }: { id: string; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="flex items-center justify-between gap-4 border-b border-border pb-2">
        <h2 id={id} className="text-xl font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
const linkBtn = "-my-0.5 min-h-6 py-0.5 text-sm text-muted-foreground hover:text-primary"; // 24px tall: big enough to tap (WCAG 2.5.8), same line height
const row = "flex w-full min-w-0 items-center gap-3 rounded px-2 py-2 text-left hover:bg-accent";

export function QuickNote({ onNew, creating }: { onNew: (body?: string) => Promise<boolean>; creating: boolean }) {
  const [draft, setDraft] = useState(() => {
    return readDesk("body");
  });
  const input = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(draft);
  const [pasting, setPasting] = useState(false);
  const [pasteError, setPasteError] = useState("");
  const edit = (value: string) => {
    latest.current = value;
    setDraft(value);
    writeDesk("body", value);
  };
  // pasted or picked images become Markdown at the caret (one after another), saved like the editor's captures
  const addImages = async (images: File[], caret: number) => {
    if (pasting) return;
    setPasting(true);
    setPasteError("");
    let at = caret;
    let before = latest.current;
    try {
      for (const file of images) {
        const md = await captureMarkdown(file);
        if (latest.current !== before) at = input.current?.selectionEnd ?? latest.current.length;
        before = latest.current.slice(0, at) + md + latest.current.slice(at);
        edit(before);
        at += md.length;
      }
    } catch (err) { setPasteError((err as Error).message); }
    finally { setPasting(false); }
  };
  const picker = useRef<HTMLInputElement>(null);
  const submit = async () => {
    if (!draft.trim() || creating || pasting) return;
    if (await onNew(draft)) edit("");
  };
  return (
    <form className="mt-4 rounded-xl border border-border bg-page px-1 py-1 focus-within:border-primary/60 focus-within:bg-card sm:px-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <textarea
        id="home-note"
        ref={input}
        onPaste={e => {
          const images = Array.from(e.clipboardData.files).filter(f => f.type.startsWith("image/"));
          if (!images.length) return;
          e.preventDefault();
          void addImages(images, e.currentTarget.selectionEnd);
        }}
        aria-label="빠른 메모"
        placeholder="떠오른 것을 바로 적어 두세요"
        value={draft}
        disabled={creating}
        onChange={(e) => {
          // "[] " at a line start becomes a task (- [ ] ), as in Notion and in the memo editor
          const el = e.target;
          const task = (e.nativeEvent as InputEvent).inputType === "insertText" ? taskShortcut(el.value, el.selectionEnd) : null;
          edit(task ? task.value : el.value);
          deskCaret = task ? task.caret : el.selectionStart;
          if (task) requestAnimationFrame(() => el.setSelectionRange(task.caret, task.caret));
        }}
        onSelect={(e) => (deskCaret = e.currentTarget.selectionStart)}
        onBlur={(e) => (deskCaret = e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
        className="block min-h-28 w-full resize-y bg-transparent px-4 py-3 text-base leading-7 caret-primary outline-none placeholder:text-muted-foreground"
      />
      {pasteError && <p role="alert" className="px-4 text-xs text-bad">{pasteError}</p>}
      {pasting && <p role="status" className="px-4 text-xs">캡처 저장 중…</p>}
      <div className="flex items-center justify-end gap-3 px-3 pb-3">
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []).filter((f) => f.type.startsWith("image/"));
          e.currentTarget.value = "";
          if (files.length) void addImages(files, input.current?.selectionEnd ?? latest.current.length);
        }} />
        <button type="button" disabled={creating || pasting} onClick={() => picker.current?.click()} title="사진·캡처 넣기 (붙여넣기도 돼요)"
          className="mr-auto inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50">
          <ImageIcon className="h-4 w-4" />사진 넣기
        </button>
        <kbd className="hidden text-xs text-muted-foreground sm:inline">Ctrl ↵</kbd>
        <button disabled={creating || pasting || !draft.trim()} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:bg-muted disabled:text-muted-foreground">
          {creating && <Loader2 className="h-4 w-4 animate-spin" />}메모로 저장
        </button>
      </div>
    </form>
  );
}

export function TodayTodos({ today, onCalendar, readOnly = false }: { today: string; onCalendar?: () => void; readOnly?: boolean }) {
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [err, setErr] = useState("");
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState<number | null>(null);
  const currentDay = useRef(today);
  currentDay.current = today;
  const request = useRef(0);
  const load = () => {
    const id = ++request.current;
    return todosApi.range(today, today).then(
      (items) => { if (currentDay.current === today && request.current === id) { setTodos(items); setErr(""); } },
      (error) => { if (currentDay.current === today && request.current === id) setErr(`할 일을 불러오지 못했어요. ${error.message}`); },
    );
  };
  useEffect(() => { setTodos(null); void load(); }, [today]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (todo: Todo) => {
    if (changing !== null) return;
    setChanging(todo.id);
    setErr("");
    try {
      const saved = await todosApi.update(todo.id, { done: !todo.done });
      if (currentDay.current === today) {
        request.current++;
        setTodos((items) => items?.map((item) => item.id === saved.id ? saved : item) ?? [saved]);
      }
    } catch (error) {
      if (currentDay.current === today) setErr(`완료 상태를 바꾸지 못했어요. ${(error as Error).message}`);
    } finally {
      setChanging(null);
    }
  };
  const add = async () => {
    const value = title.trim();
    if (!value || saving || !todos) return;
    setSaving(true);
    setErr("");
    try {
      // "내일 3시 팀플" goes to tomorrow 15:00; a to-do for another day is announced instead of listed here
      const w = parseWhen(value, new Date(today + "T00:00:00"));
      const saved = await todosApi.add({ title: w.title, date: w.date ?? today, time: w.time });
      dispatchEvent(new Event("refind:todos-changed"));
      if (w.date && w.date !== today) toast(`${Number(w.date.slice(5, 7))}월 ${Number(w.date.slice(8, 10))}일${w.time ? ` ${w.time}` : ""}에 넣었어요: ${w.title}`);
      if (currentDay.current === today && (w.date ?? today) === today) {
        request.current++;
        setTodos((items) => [...(items ?? []), saved]);
        setTitle((current) => current === title ? "" : current);
      }
    } catch (error) {
      if (currentDay.current === today) setErr(`할 일을 저장하지 못했어요. ${(error as Error).message}`);
    } finally {
      setSaving(false);
    }
  };
  const sorted = [...(todos ?? [])].sort((a, b) => Number(a.done) - Number(b.done) || (a.time ?? "99").localeCompare(b.time ?? "99"));
  return (
    <Section id="home-todos" title="오늘 할 일" action={onCalendar && <button onClick={onCalendar} className={linkBtn}>일정</button>}>
      {err && <p role="alert" className="mt-3 text-sm text-bad">{err}{!todos && <button type="button" className="ml-2 underline" onClick={() => void load()}>다시 불러오기</button>}</p>}
      {!todos && !err && <p role="status" className="mt-3 text-sm text-muted-foreground">불러오는 중…</p>}
      <ul className="mt-1">
        {sorted.map((t) => (
          <li key={t.id}>
            <label className={`${row}${readOnly ? "" : " cursor-pointer"}`}>
              <input type="checkbox" checked={t.done} disabled={readOnly || changing !== null} onChange={() => void toggle(t)} className="peer sr-only" />
              <span aria-hidden className={`grid h-4 w-4 shrink-0 place-items-center rounded-sm border peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 ${t.done ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50"}`}>
                {t.done && <Check className="h-3 w-3" strokeWidth={3} />}
              </span>
              <span className={`min-w-0 flex-1 truncate text-base ${t.done ? "text-muted-foreground line-through" : ""}`}>{t.title}</span>
              {t.time && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t.time}</span>}
            </label>
          </li>
        ))}
      </ul>
      {todos?.length === 0 && <p className="px-2 pt-2 text-sm text-muted-foreground">오늘 할 일이 없어요.</p>}
      {!readOnly && <form className="mt-1 flex items-center gap-3 px-2 py-1.5" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <button type="submit" disabled={saving || !todos || !title.trim()} aria-label="할 일 저장" className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-40"><Plus className="h-4 w-4" /></button>
        <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="오늘 할 일 추가" placeholder="할 일 추가 · 예: 내일 3시 팀플"
          onKeyDown={(e) => e.key === "Enter" && e.nativeEvent.isComposing && e.preventDefault()}
          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
      </form>}
    </Section>
  );
}

type Entry = { key: string; at: string; title: string; detail: string; note: boolean; open: (() => void) | undefined };
/** an opened item only has its title: guess the icon from the file extension */
const iconFor = (title: string) =>
  /\.(png|jpe?g|gif|webp|heic|bmp|svg)$/i.test(title) ? ImageIcon
  : /\.(md|markdown|txt)$/i.test(title) ? NotebookText
  : /\.pdf$/i.test(title) ? FileText
  : /\.[a-z0-9]{2,5}$/i.test(title) ? FileText
  : Globe;

export function Recent({ now, onOpenNote, onOpenItem, onNotes }: { now: number; onOpenNote?: (id: string) => void; onOpenItem?: (id: string) => void; onNotes?: () => void }) {
  const { list, err } = useNoteList("", null, 16);
  const [opened, setOpened] = useState<OpenedItem[] | null>(null);
  useEffect(() => void todosApi.recent().then(setOpened, () => setOpened([])), []);
  const entries: Entry[] = [
    ...(list ?? []).map((n) => {
      const preview = n.snippet?.text.trim() || "";
      const title = n.title.trim() || preview || "제목 없는 메모";
      return { key: "n" + n.id, at: n.updatedAt, title, detail: preview && preview !== title ? preview : "메모", note: true, open: onOpenNote && (() => onOpenNote(n.id)) };
    }),
    ...(opened ?? []).map((o) => ({ key: "i" + o.itemId, at: o.lastOpened, title: o.itemTitle || "이름 없는 자료", detail: o.itemTitle?.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase() || "자료", note: false, open: onOpenItem && (() => onOpenItem(o.itemId)) })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  return (
    <Section id="home-recent" title="최근 작업" action={onNotes && <button onClick={onNotes} className={linkBtn}>메모 모두 보기</button>}>
      {err && <p role="alert" className="mt-3 text-sm text-bad">최근 메모를 불러오지 못했어요.</p>}
      {(!list || !opened) && !err && <p role="status" className="mt-3 text-sm text-muted-foreground">불러오는 중…</p>}
      {list && opened && !entries.length && <p className="px-2 pt-2 text-sm text-muted-foreground">아직 쓰거나 연 것이 없어요.</p>}
      <ul className="mt-1">
        {entries.map((e) => {
          const Row = e.open ? "button" : "div";
          return <li key={e.key} className="border-b border-border/70 last:border-0">
            <Row onClick={e.open} className={`${row} min-h-16`}>
              {(() => {
                const I = e.note ? NotebookPen : iconFor(e.title);
                return <I className="h-4 w-4 shrink-0 text-muted-foreground" />;
              })()}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium">{e.title}</span>
                <span className="mt-0.5 block truncate text-sm text-muted-foreground">{e.detail}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{ago(e.at, now)}</span>
            </Row>
          </li>;
        })}
      </ul>
    </Section>
  );
}
