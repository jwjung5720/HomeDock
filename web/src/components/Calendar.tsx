import { parseWhen } from "../../shared/when.ts";
import { toast } from "./Toast";
import { Paperclip, Check, ChevronLeft, ChevronRight, Eye, FileSearch, NotebookPen, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DayItem, MarkChange, OpenedItem, Suggestion, Todo } from "../../shared/types.ts";
import { ChangedMarks } from "./Marks.tsx";
import QuickLook from "./QuickLook.tsx";
import { LoadFailed } from "./ui.tsx";
import { dayActivityApi, daysApi, locateApi, todosApi, type DayActivity } from "../api.ts";

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const W = "일월화수목금토";
const md = (iso: string) => `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일`;
const wd = (iso: string) => W[new Date(iso + "T00:00").getDay()];
const dday = (from: string, to: string) => {
  const n = Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
  return n === 0 ? "오늘" : n === 1 ? "내일" : n === 2 ? "모레" : `${n}일 뒤`;
};
const ago = (iso: string, ref: Date) => {
  const h = (ref.getTime() - Date.parse(iso)) / 36e5;
  return h < 24 ? "같은 날" : `${Math.floor(h / 24)}일 전`;
};

export default function Calendar({ day, setDay, onOpen, onOpenNote, selected }: { day: string; setDay: (d: string) => void; onOpen: (id: string) => void; onOpenNote?: (id: string) => void; selected: string | null }) {
  const [dayDocs, setDayDocs] = useState<Record<string, DayItem[]>>({});
  const [peek, setPeek] = useState<{ id: string; why?: string } | null>(null);
  const today = isoDay(new Date());
  const [ym, setYm] = useState(() => ({ y: +day.slice(0, 4), m: +day.slice(5, 7) - 1 }));
  const [todos, setTodos] = useState<Todo[]>([]);
  const [upcoming, setUpcoming] = useState<Todo[]>([]);
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [markChanges, setMarkChanges] = useState<MarkChange[]>([]);
  const [err, setErr] = useState("");

  const first = new Date(ym.y, ym.m, 1);
  const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const from = isoDay(first);
  const to = isoDay(new Date(ym.y, ym.m, days));

  const currentRange = useRef({ from, to, day });
  currentRange.current = { from, to, day };
  const request = useRef(0);
  const reload = useCallback(() => {
    const range = currentRange.current;
    const id = ++request.current;
    const current = () => id === request.current && range.from === currentRange.current.from
      && range.to === currentRange.current.to && range.day === currentRange.current.day;
    setErr("");
    Promise.allSettled([todosApi.range(range.from, range.to), todosApi.upcoming(range.day), todosApi.suggestions()]).then(([todos, next, suggestions]) => {
      if (!current()) return;
      if (todos.status === "fulfilled") setTodos(todos.value);
      if (next.status === "fulfilled") setUpcoming(next.value.slice(0, 3));
      if (suggestions.status === "fulfilled") setSugs(suggestions.value);
      const failure = [todos, next, suggestions].find((entry) => entry.status === "rejected");
      if (failure?.status === "rejected") setErr(String((failure.reason as Error).message));
    });
    daysApi(range.from, range.to).then((docs) => { if (current()) setDayDocs(docs); }, () => {});
  }, []);
  useEffect(() => {
    setUpcoming([]);
    reload();
    return () => { request.current++; };
  }, [reload, from, to, day]);
  // saved passages whose documents changed; checked again whenever a document viewer closes
  useEffect(() => {
    if (!selected) locateApi.changes().then(setMarkChanges, () => {});
  }, [selected]);
  // keep the shown month in step with the chosen day
  useEffect(() => {
    const y = +day.slice(0, 4), m = +day.slice(5, 7) - 1;
    if (y !== ym.y || m !== ym.m) setYm({ y, m });
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  const byDay = useMemo(() => {
    const o: Record<string, Todo[]> = {};
    todos.forEach((t) => (o[t.date] ??= []).push(t));
    return o;
  }, [todos]);
  const moveMonth = (d: number) => {
    const n = new Date(ym.y, ym.m + d, 1);
    setYm({ y: n.getFullYear(), m: n.getMonth() });
  };

  const cells: React.ReactNode[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(<div key={"b" + i} className="bg-page" />);
  for (let n = 1; n <= days; n++) {
    const d = isoDay(new Date(ym.y, ym.m, n));
    const list = byDay[d] || [];
    const on = d === day;
    cells.push(
      <button
        key={d}
        onClick={() => setDay(d)}
        aria-pressed={on}
        className={`flex min-h-[52px] flex-col gap-1 bg-card p-1.5 text-left sm:min-h-[96px] sm:p-2 ${on ? "bg-primary/5 ring-1 ring-inset ring-primary/50" : "hover:bg-accent/50"}`}
      >
        <span className="flex w-full items-center justify-between">
          <span aria-hidden="true" className={`grid h-6 w-6 place-items-center rounded-full text-xs tabular-nums ${d === today ? "bg-primary font-semibold text-primary-foreground" : d < today ? "text-muted-foreground" : ""}`}>{n}</span>
          {/* the name read out: visible number stays its own text above (aria-hidden), the full date here */}
          <span className="sr-only">{`${md(d)}, 할 일 ${list.length}개${dayDocs[d] ? `, 자료 ${dayDocs[d].length}개` : ""}`}</span>
          {dayDocs[d] && (
            <span className="inline-flex items-center gap-0.5 text-xs tabular-nums text-muted-foreground" title={`이날 필요한 자료 ${dayDocs[d].length}개`}>
              <Paperclip className="h-3 w-3" />
              <span className="hidden sm:inline">{dayDocs[d].length}</span>
            </span>
          )}
        </span>
        <span className="hidden w-full flex-col gap-0.5 sm:flex">
          {list.slice(0, 2).map((t) => (
            <span key={t.id} className={`truncate rounded px-1 py-px text-xs leading-4 ${t.done ? "text-muted-foreground line-through" : "bg-muted text-foreground"}`}>
              {t.time && !t.done && <span className="text-muted-foreground">{t.time} </span>}
              {t.title}
            </span>
          ))}
          {list.length > 2 && <span className="px-1 text-xs text-muted-foreground">+{list.length - 2}개</span>}
        </span>
        <span className="flex gap-0.5 pl-1.5 sm:hidden">
          {list.slice(0, 3).map((t) => (
            <span key={t.id} className={`h-1 w-1 rounded-full ${t.done ? "bg-muted-foreground/40" : "bg-foreground"}`} />
          ))}
        </span>
      </button>,
    );
  }
  const tail = (7 - ((first.getDay() + days) % 7)) % 7;
  for (let i = 0; i < tail; i++) cells.push(<div key={"t" + i} className="bg-page" />);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 [container-type:inline-size] sm:px-12 sm:pt-12">
      <p className="mb-1 text-sm text-muted-foreground">일정</p>
      {err && <LoadFailed className="mb-4" what="일정을" err={err} onRetry={reload} />}
      {/* two columns only when this pane is wide enough (an original docked beside it leaves less than the window) */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 [@container(min-width:840px)]:grid-cols-[minmax(0,1fr)_360px]">
        <section className="min-w-0">
          <div className="flex items-center gap-1">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              {ym.y}년 {ym.m + 1}월
            </h1>
            <div className="ml-auto flex items-center">
              <button onClick={() => moveMonth(-1)} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent" aria-label="이전 달">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button onClick={() => { setDay(today); setYm({ y: +today.slice(0, 4), m: +today.slice(5, 7) - 1 }); }} className="h-8 rounded-md px-2.5 text-sm hover:bg-accent">
                오늘
              </button>
              <button onClick={() => moveMonth(1)} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent" aria-label="다음 달">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="mt-4 overflow-hidden rounded-xl border border-border bg-border">
            <div className="grid grid-cols-7 gap-px">
              {[...W].map((w) => (
                <div key={w} className="bg-card py-2 text-center text-xs font-medium text-muted-foreground">
                  {w}
                </div>
              ))}
              {cells}
            </div>
          </div>
        </section>
        <div className="min-w-0 space-y-4 [@container(min-width:840px)]:pt-12">
          <DayCard day={day} today={today} todos={byDay[day] || []} upcoming={upcoming} onChange={reload} onOpen={onOpen} onOpenNote={onOpenNote} setDay={setDay} docs={dayDocs[day] || []} onPeek={(id, why) => setPeek({ id, why })} />
          <DayActivityCard day={day} onOpen={onOpen} onOpenNote={onOpenNote} />
          {markChanges.length > 0 && <ChangedMarks changes={markChanges} onOpen={onOpen} />}
          {sugs.length > 0 && <Suggestions sugs={sugs} onChange={reload} onOpen={onOpen} setDay={setDay} />}
        </div>
      </div>

      {peek && (
        <QuickLook
          id={peek.id}
          why={peek.why}
          onClose={() => setPeek(null)}
          onFull={(id) => {
            setPeek(null);
            onOpen(id);
          }}
        />
      )}
    </div>
  );
}

/** what you did that day: memos written or edited, originals opened (only shown when there is something) */
function DayActivityCard({ day, onOpen, onOpenNote }: { day: string; onOpen: (id: string) => void; onOpenNote?: (id: string) => void }) {
  const [a, setA] = useState<DayActivity | null>(null);
  const [allNotes, setAllNotes] = useState(false);
  useEffect(() => {
    let live = true;
    setA(null);
    setAllNotes(false);
    dayActivityApi(day).then((r) => live && setA(r), () => live && setA({ notes: [], opened: [] }));
    return () => { live = false; };
  }, [day]);
  if (!a || (!a.notes.length && !a.opened.length)) return null;
  const FOLD = 12;
  const time = (iso: string) => new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  return (
    <section aria-label="이날 한 일" className="rounded-xl border border-border bg-card px-3 py-3">
      {a.notes.length > 0 && <>
        <h3 className="flex items-center gap-1.5 px-2 text-sm font-semibold"><NotebookPen className="h-3.5 w-3.5" />이날 쓴 메모 <span className="font-normal text-muted-foreground">{a.notes.length}</span></h3>
        <ul className="mt-1">
          {(allNotes ? a.notes : a.notes.slice(0, FOLD)).map((n) => (
            <li key={n.id}>
              <button disabled={!onOpenNote} onClick={() => onOpenNote?.(n.id)} className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent/60">
                <span className="min-w-0 flex-1 truncate text-sm">{n.title || n.snippet || "제목 없는 메모"}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{n.created ? "새로 씀" : "고침"} · {time(n.updatedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
        {a.notes.length > FOLD && (
          <button onClick={() => setAllNotes((v) => !v)} aria-expanded={allNotes} className="mt-1 h-8 rounded px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
            {allNotes ? "접기" : `나머지 ${a.notes.length - FOLD}개 더 보기`}
          </button>
        )}
      </>}
      {a.opened.length > 0 && <>
        <h3 className={`flex items-center gap-1.5 px-2 text-sm font-semibold ${a.notes.length ? "mt-3" : ""}`}><Eye className="h-3.5 w-3.5" />이날 열어 본 자료 <span className="font-normal text-muted-foreground">{a.opened.length}</span></h3>
        <ul className="mt-1">
          {a.opened.map((o) => (
            <li key={o.itemId}>
              <button onClick={() => onOpen(o.itemId)} className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent/60">
                <span className="min-w-0 flex-1 truncate text-sm">{o.itemTitle || "자료"}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{o.times > 1 ? `${o.times}번 · ` : ""}{time(o.lastOpened)}</span>
              </button>
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}

function DayCard({ day, today, todos, upcoming, onChange, onOpen, onOpenNote, setDay, docs, onPeek }: { day: string; today: string; todos: Todo[]; upcoming: Todo[]; onChange: () => void; onOpen: (id: string) => void; onOpenNote?: (id: string) => void; setDay: (d: string) => void; docs: DayItem[]; onPeek: (id: string, why: string) => void }) {
  const [drafts, setDrafts] = useState<Record<string, { title: string; time: string }>>({});
  const draft = drafts[day] ?? { title: "", time: "" };
  const { title, time } = draft;
  const edit = (part: Partial<typeof draft>) => setDrafts((current) => ({
    ...current, [day]: { ...(current[day] ?? { title: "", time: "" }), ...part },
  }));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ day: string; message: string } | null>(null);
  const err = failure?.day === day ? failure.message : "";
  const setErr = (message: string) => setFailure(message ? { day, message } : null);
  const [openTodo, setOpenTodo] = useState<number | null>(null);
  const left = todos.filter((t) => !t.done).length;
  const sorted = [...todos].sort((a, b) => +a.done - +b.done);

  async function add() {
    if (!title.trim() || busy) return;
    setBusy(true);
    setErr("");
    try {
      // words like "다음주 금 3시" pick the day and time; the chosen day and the time field are the fallback
      const w = parseWhen(title.trim(), new Date());
      await todosApi.add({ title: w.title, date: w.date ?? day, time: w.time ?? (time || null) });
      if (w.date && w.date !== day) toast(`${Number(w.date.slice(5, 7))}월 ${Number(w.date.slice(8, 10))}일에 넣었어요: ${w.title}`);
      setDrafts((current) => {
        if (current[day]?.title !== title || current[day]?.time !== time) return current;
        const next = { ...current };
        delete next[day];
        return next;
      });
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const act = (p: Promise<unknown>) => p.then(onChange, (e) => setErr(e.message));

  return (
    <section className="rounded-xl border border-border bg-card">
      <div className="flex items-baseline gap-2 px-5 pt-5">
        <h2 className="text-lg font-semibold tracking-tight">{day === today ? "오늘" : md(day)}</h2>
        <span className="text-sm text-muted-foreground">
          {day === today ? md(day) + " " : ""}
          {wd(day)}요일
        </span>
        <span className="ml-auto text-xs text-muted-foreground">{todos.length ? (left ? `${left}개 남음` : "다 했어요") : ""}</span>
      </div>
      <div className="px-3 pb-4 pt-2">
        {sorted.map((t) => (
          <div key={t.id} className="group rounded-lg px-2 py-2 hover:bg-accent/50">
            <div className="flex items-start gap-3">
              <button
                onClick={() => act(todosApi.update(t.id, { done: !t.done }))}
                className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-sm border ${t.done ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50 hover:border-foreground"}`}
                aria-label={t.done ? `${t.title} 안 한 걸로` : `${t.title} 했어요`}
              >
                {t.done && <Check className="h-3 w-3" />}
              </button>
              <div className="min-w-0 flex-1">
                <button onClick={() => setOpenTodo(openTodo === t.id ? null : t.id)} className={`text-left text-sm ${t.done ? "text-muted-foreground line-through" : ""}`} aria-expanded={openTodo === t.id}>
                  {t.title}
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  {t.time && <span>{t.time}</span>}
                  {t.itemId && (
                    <button onClick={() => (t.itemId!.startsWith("note:") ? onOpenNote?.(t.itemId!.slice(5)) : onOpen(t.itemId!))} className="inline-flex min-h-6 min-w-0 max-w-full items-center gap-1 rounded border border-border bg-background px-1.5 py-px hover:text-foreground">
                      {t.origin === "note" ? <NotebookPen className="h-3 w-3 shrink-0" /> : <FileSearch className="h-3 w-3 shrink-0" />}
                      <span className="truncate">{t.origin === "note" ? `메모 · ${t.itemTitle}` : t.itemTitle}</span>
                    </button>
                  )}
                  {t.origin === "file" && (
                    <span className="inline-flex items-center gap-0.5" title="자료 속 날짜에서 찾은 할 일">
                      <Sparkles className="h-3 w-3" />
                      자료에서
                    </span>
                  )}
                </div>
              </div>
              <button onClick={() => act(todosApi.remove(t.id).then(() => toast(`할 일 ‘${t.title}’을 지웠어요`, { label: "실행 취소", run: async () => {
                // back as it was (a new id), done or not
                const back = await todosApi.add({ title: t.title, date: t.date, time: t.time, itemId: t.itemId ?? undefined, itemTitle: t.itemTitle ?? undefined });
                if (t.done) await todosApi.update(back.id, { done: true });
                onChange();
              } })))} className="rounded p-1 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus:opacity-100 group-hover:opacity-100" aria-label={`${t.title} 지우기`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            {openTodo === t.id && <Before todo={t} onOpen={onOpen} />}
          </div>
        ))}
        {!todos.length && <p className="px-2 py-4 text-sm text-muted-foreground">이날은 할 일이 없어요.</p>}
        <form
          className="mx-2 mt-1 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Plus className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            value={title}
            onChange={(e) => edit({ title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && e.nativeEvent.isComposing && e.preventDefault()}
            placeholder="할 일 추가"
            aria-label="할 일 추가"
            className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <input type="time" value={time} onChange={(e) => edit({ time: e.target.value })} aria-label="시간 (선택)" className="h-8 w-[92px] rounded-md border border-border bg-background px-1.5 text-xs text-muted-foreground" />
          <button disabled={busy || !title.trim()} className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-40">
            추가
          </button>
        </form>
        {err && <p role="alert" className="mx-2 mt-2 text-xs text-bad">{err}</p>}
        {docs.length > 0 && (
          <>
            <div className="mt-5 flex items-center gap-1.5 px-2 text-sm font-semibold">
              <Paperclip className="h-3.5 w-3.5" />
              이날 필요한 자료
              <span className="font-normal text-muted-foreground">{docs.length}</span>
            </div>
            <div className="mt-1">
              {docs.map((x) => (
                <button key={x.item.id} onClick={() => onPeek(x.item.id, x.why)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent/60">
                  {x.item.thumb ? (
                    <img src={x.item.thumb} alt="" loading="lazy" className="h-9 w-9 shrink-0 rounded border border-border object-cover object-top" />
                  ) : (
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded border border-border bg-muted">
                      <FileSearch className="h-4 w-4 text-muted-foreground" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{x.item.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {x.why} · {x.item.where.label}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        {upcoming.length > 0 && (
          <>
            <div className="mt-5 px-2 text-sm font-semibold">다가오는 것</div>
            <div className="mt-1">
              {upcoming.map((t) => (
                <button key={t.id} onClick={() => setDay(t.date)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent/60">
                  <span className="w-12 shrink-0 text-xs text-muted-foreground">{dday(day, t.date)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm">{t.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{md(t.date)}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** Files opened in the 7 days before this to-do — "what did I look at before the presentation?" */
function Before({ todo, onOpen }: { todo: Todo; onOpen: (id: string) => void }) {
  const [list, setList] = useState<OpenedItem[] | null>(null);
  useEffect(() => {
    todosApi.before(todo.id).then(setList, () => setList([]));
  }, [todo.id]);
  const ref = new Date(`${todo.date}T${todo.time || "23:59"}:00`);
  return (
    <div className="ml-[30px] mt-2 rounded-md bg-muted/60 p-2.5">
      <div className="mb-1 text-xs font-medium text-muted-foreground">이 일 전 7일 동안 열어 본 자료</div>
      {!list && <p className="text-xs text-muted-foreground">불러오는 중…</p>}
      {list && !list.length && <p className="text-xs text-muted-foreground">이 기간에 ReFind에서 연 자료가 없어요</p>}
      {list?.map((o) => (
        <button key={o.itemId} onClick={() => onOpen(o.itemId)} className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-xs hover:bg-accent">
          <span className="min-w-0 flex-1 truncate">{o.itemTitle}</span>
          <span className="shrink-0 text-muted-foreground">
            {ago(o.lastOpened, ref)}
            {o.times > 1 ? ` · ${o.times}번` : ""}
          </span>
        </button>
      ))}
    </div>
  );
}

function Suggestions({ sugs, onChange, onOpen, setDay }: { sugs: Suggestion[]; onChange: () => void; onOpen: (id: string) => void; setDay: (d: string) => void }) {
  const [err, setErr] = useState("");
  const [all, setAll] = useState(false);
  const resolve = (id: number, accept: boolean, date: string) =>
    todosApi.resolve(id, accept).then(() => {
      if (accept) setDay(date);
      onChange();
    }, (e) => setErr(e.message));
  const shown = all ? sugs : sugs.slice(0, 3);
  return (
    <section className="rounded-xl border border-border bg-card px-5 py-4">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Sparkles className="h-4 w-4" />
        자료에서 찾은 할 일 <span className="font-normal text-muted-foreground">{sugs.length}</span>
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">넣은 자료 속 날짜와 ‘마감·발표·제출’ 같은 말로 찾았어요. 추가해야 일정에 들어가요.</p>
      <div className="mt-2 divide-y divide-border">
        {shown.map((s) => (
          <div key={s.id} className="py-2.5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-sm">{s.title}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span>
                    {md(s.date)} {wd(s.date)}
                    {s.time ? ` ${s.time}` : ""}
                  </span>
                  <button onClick={() => onOpen(s.itemId)} className="-my-1 inline-flex min-h-6 min-w-0 items-center gap-1 py-1 hover:text-foreground">
                    <FileSearch className="h-3 w-3 shrink-0" />
                    <span className="truncate">{s.itemTitle}</span>
                  </button>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-4 text-muted-foreground">“{s.snippet}”</p>
              </div>
              <button onClick={() => resolve(s.id, true, s.date)} className="h-7 shrink-0 rounded px-2 text-xs font-medium text-primary hover:bg-primary/10">
                추가
              </button>
              <button onClick={() => resolve(s.id, false, s.date)} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent" aria-label={`${s.title} 무시`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {sugs.length > 3 && (
        <button onClick={() => setAll((a) => !a)} className="mt-1 min-h-6 py-1 text-xs text-muted-foreground hover:text-foreground">
          {all ? "접기" : `${sugs.length - 3}개 더 보기`}
        </button>
      )}
      {err && <p className="mt-2 text-xs text-bad">{err}</p>}
    </section>
  );
}
