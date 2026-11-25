import { Paperclip, Check, ChevronDown, ChevronLeft, ChevronRight, FileSearch, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DayItem, Item, MapData, MarkChange, OpenedItem, Suggestion, Todo } from "../../shared/types.ts";
import { ChangedMarks } from "./Marks.tsx";
import QuickLook from "./QuickLook.tsx";
import MapView, { MapFallback, webglOk } from "./MapView.tsx";
import { api, daysApi, locateApi, mapApi, todosApi } from "../api.ts";
import ResultCard from "./ResultCard.tsx";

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

export default function Home({ day, setDay, onOpen, onAll, mapFocus, selected, onCompare, top }: { day: string; setDay: (d: string) => void; onOpen: (id: string) => void; onAll: () => void; mapFocus: string | null; selected: string | null; onCompare: (a: string, b: string) => void; top?: React.ReactNode }) {
  const [map, setMap] = useState<MapData | null>(null);
  const [dayDocs, setDayDocs] = useState<Record<string, DayItem[]>>({});
  const [peek, setPeek] = useState<{ id: string; why?: string } | null>(null);
  const [gl] = useState(webglOk);
  const today = isoDay(new Date());
  const [ym, setYm] = useState(() => ({ y: +day.slice(0, 4), m: +day.slice(5, 7) - 1 }));
  const [todos, setTodos] = useState<Todo[]>([]);
  const [upcoming, setUpcoming] = useState<Todo[]>([]);
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [markChanges, setMarkChanges] = useState<MarkChange[]>([]);
  const [recent, setRecent] = useState<Item[]>([]);
  const [err, setErr] = useState("");

  const first = new Date(ym.y, ym.m, 1);
  const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const from = isoDay(first);
  const to = isoDay(new Date(ym.y, ym.m, days));

  const reload = useCallback(() => {
    setErr("");
    Promise.all([todosApi.range(from, to), todosApi.upcoming(day), todosApi.suggestions()]).then(
      ([t, u, s]) => {
        setTodos(t);
        setUpcoming(u.slice(0, 3));
        setSugs(s);
      },
      (e) => setErr(e.message),
    );
    daysApi(from, to).then(setDayDocs, () => {}); // documents to have at hand, per day
  }, [from, to, day]);
  useEffect(reload, [reload]);
  // saved passages whose documents changed; checked again whenever a document viewer closes
  useEffect(() => {
    if (!selected) locateApi.changes().then(setMarkChanges, () => {});
  }, [selected]);
  useEffect(() => {
    api.items("").then((x) => setRecent(x.slice(0, 4)), () => {});
    mapApi().then(setMap, () => {});
  }, []);
  // "지도에서 보기" from a document: scroll down to the map
  useEffect(() => {
    if (mapFocus) document.getElementById("map")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [mapFocus, map]);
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
  for (let i = 0; i < first.getDay(); i++) cells.push(<div key={"b" + i} className="hidden bg-page sm:block" />);
  for (let n = 1; n <= days; n++) {
    const d = isoDay(new Date(ym.y, ym.m, n));
    const list = byDay[d] || [];
    const on = d === day;
    cells.push(
      <button
        key={d}
        onClick={() => setDay(d)}
        aria-label={`${md(d)}, 할 일 ${list.length}개${dayDocs[d] ? `, 자료 ${dayDocs[d].length}개` : ""}`}
        aria-pressed={on}
        className={`flex min-h-[52px] flex-col gap-1 bg-card p-1.5 text-left sm:min-h-[96px] sm:p-2 ${on ? "ring-2 ring-inset ring-foreground" : "hover:bg-accent/50"}`}
      >
        <span className="flex w-full items-center justify-between">
          <span className={`grid h-6 w-6 place-items-center rounded-full text-xs tabular-nums ${d === today ? "bg-primary font-semibold text-primary-foreground" : d < today ? "text-muted-foreground" : ""}`}>{n}</span>
          {dayDocs[d] && (
            <span className="inline-flex items-center gap-0.5 text-[10px] tabular-nums text-muted-foreground" title={`이날 필요한 자료 ${dayDocs[d].length}개`}>
              <Paperclip className="h-3 w-3" />
              <span className="hidden sm:inline">{dayDocs[d].length}</span>
            </span>
          )}
        </span>
        <span className="hidden w-full flex-col gap-0.5 sm:flex">
          {list.slice(0, 2).map((t) => (
            <span key={t.id} className={`truncate rounded px-1 py-px text-[11px] leading-4 ${t.done ? "text-muted-foreground line-through" : "bg-muted text-foreground"}`}>
              {t.time && !t.done && <span className="text-muted-foreground">{t.time} </span>}
              {t.title}
            </span>
          ))}
          {list.length > 2 && <span className="px-1 text-[11px] text-muted-foreground">+{list.length - 2}개</span>}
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
    <div className="mx-auto max-w-6xl p-4 sm:p-8">
      {top}
      {err && <p className="mb-4 rounded-lg border border-bad/40 bg-bad/5 p-3 text-sm text-bad">{err}</p>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="min-w-0">
          <div className="flex items-center gap-1">
            <h1 className="text-xl font-semibold tracking-tight">
              {ym.y}년 {ym.m + 1}월
            </h1>
            <div className="ml-auto flex items-center">
              <button onClick={() => moveMonth(-1)} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent" aria-label="이전 달">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button onClick={() => setDay(today)} className="h-8 rounded-md px-2.5 text-sm hover:bg-accent">
                오늘
              </button>
              <button onClick={() => moveMonth(1)} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent" aria-label="다음 달">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="mt-4 overflow-hidden rounded-xl border border-border bg-border shadow-sm">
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
        <div className="min-w-0 space-y-4 lg:pt-12">
          <DayCard day={day} today={today} todos={byDay[day] || []} upcoming={upcoming} onChange={reload} onOpen={onOpen} setDay={setDay} docs={dayDocs[day] || []} onPeek={(id, why) => setPeek({ id, why })} />
          {markChanges.length > 0 && <ChangedMarks changes={markChanges} onOpen={onOpen} />}
          {sugs.length > 0 && <Suggestions sugs={sugs} onChange={reload} onOpen={onOpen} setDay={setDay} />}
        </div>
      </div>

      <a href="#map" onClick={(e) => (e.preventDefault(), document.getElementById("map")?.scrollIntoView({ behavior: "smooth" }))} className="mx-auto mt-8 flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
        <ChevronDown className="h-3.5 w-3.5" />
        자료 지도
      </a>
      <div id="map" className="mt-4 scroll-mt-4">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-2">
          <h2 className="text-lg font-semibold tracking-tight">자료 지도</h2>
          <span className="text-sm text-muted-foreground">
            {map ? `자료 ${map.nodes.length}개 · 있는 곳별로 모았어요 · 선 ${map.links.length}개` : "불러오는 중…"}
          </span>
        </div>
        {map && (gl ? <MapView data={map} selected={mapFocus ?? selected} onOpen={onOpen} onCompare={onCompare} /> : <MapFallback data={map} onOpen={onOpen} />)}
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
      {recent.length > 0 && (
        <section className="mt-10">
          <div className="flex items-baseline gap-3">
            <h2 className="text-base font-semibold">최근 넣은 것</h2>
            <button onClick={onAll} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              모두 보기
            </button>
          </div>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {recent.map((it) => (
              <ResultCard key={it.id} item={it} onOpen={() => onOpen(it.id)} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function DayCard({ day, today, todos, upcoming, onChange, onOpen, setDay, docs, onPeek }: { day: string; today: string; todos: Todo[]; upcoming: Todo[]; onChange: () => void; onOpen: (id: string) => void; setDay: (d: string) => void; docs: DayItem[]; onPeek: (id: string, why: string) => void }) {
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [openTodo, setOpenTodo] = useState<number | null>(null);
  const left = todos.filter((t) => !t.done).length;
  const sorted = [...todos].sort((a, b) => +a.done - +b.done);

  async function add() {
    if (!title.trim()) return;
    setBusy(true);
    setErr("");
    try {
      await todosApi.add({ title: title.trim(), date: day, time: time || null });
      setTitle("");
      setTime("");
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const act = (p: Promise<unknown>) => p.then(onChange, (e) => setErr(e.message));

  return (
    <section className="rounded-xl border border-border bg-card shadow-sm">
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
                className={`mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border-[1.5px] ${t.done ? "border-foreground bg-foreground text-background" : "border-muted-foreground/60 hover:border-foreground"}`}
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
                    <button onClick={() => onOpen(t.itemId!)} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded border border-border bg-background px-1.5 py-px hover:text-foreground">
                      <FileSearch className="h-3 w-3 shrink-0" />
                      <span className="truncate">{t.itemTitle}</span>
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
              <button onClick={() => act(todosApi.remove(t.id))} className="rounded p-1 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus:opacity-100 group-hover:opacity-100" aria-label={`${t.title} 지우기`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            {openTodo === t.id && <Before todo={t} onOpen={onOpen} />}
          </div>
        ))}
        {!todos.length && <p className="px-2 py-4 text-sm text-muted-foreground">이날은 할 일이 없어요</p>}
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
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.nativeEvent.isComposing && e.preventDefault()}
            placeholder="할 일 추가"
            aria-label="할 일 추가"
            className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="시간 (선택)" className="h-8 w-[92px] rounded-md border border-border bg-background px-1.5 text-xs text-muted-foreground" />
          <button disabled={busy || !title.trim()} className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-40">
            추가
          </button>
        </form>
        {err && <p className="mx-2 mt-2 text-xs text-bad">{err}</p>}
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
      <div className="mb-1 text-[11px] font-medium text-muted-foreground">이 일 전 7일 동안 열어 본 자료</div>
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
  const resolve = (id: number, accept: boolean, date: string) =>
    todosApi.resolve(id, accept).then(() => {
      if (accept) setDay(date);
      onChange();
    }, (e) => setErr(e.message));
  return (
    <section className="rounded-xl border border-dashed border-border bg-card/60 p-4">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Sparkles className="h-4 w-4" />
        자료에서 찾은 할 일 <span className="font-normal text-muted-foreground">{sugs.length}</span>
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">넣은 자료 속 날짜와 ‘마감·발표·제출’ 같은 말로 찾았어요. 추가해야 캘린더에 들어가요.</p>
      <div className="mt-2 divide-y divide-border">
        {sugs.map((s) => (
          <div key={s.id} className="py-2.5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-sm">{s.title}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span>
                    {md(s.date)} {wd(s.date)}
                    {s.time ? ` ${s.time}` : ""}
                  </span>
                  <button onClick={() => onOpen(s.itemId)} className="inline-flex min-w-0 items-center gap-1 hover:text-foreground">
                    <FileSearch className="h-3 w-3 shrink-0" />
                    <span className="truncate">{s.itemTitle}</span>
                  </button>
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground/80">“{s.snippet}”</p>
              </div>
              <button onClick={() => resolve(s.id, true, s.date)} className="h-7 shrink-0 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground">
                추가
              </button>
              <button onClick={() => resolve(s.id, false, s.date)} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent" aria-label={`${s.title} 무시`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {err && <p className="mt-2 text-xs text-bad">{err}</p>}
    </section>
  );
}
