import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { logState, type LogView } from "../../shared/projects.ts";
import type { LibraryEntry, Todo } from "../../shared/types.ts";
import { findEvidence, checkEvidence } from "../../shared/evidence.ts";
import { api, locateApi, notesApi, projectsApi, todosApi } from "../api.ts";
import { ago } from "../notesClient.ts";
import { QuickNote, TodayTodos } from "./Home.tsx";
import { addDropped, droppedFiles, hasFiles } from "../dropFiles.ts";
import { isoDay } from "./Calendar.tsx";
import { isEmptyNote, useNoteList, useNow } from "./Notes.tsx";
import { KIND } from "./ui.tsx";

const DAY = 86_400_000;
const dayStart = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
/** whole days from today to an ISO date (0 = today) */
const daysTo = (iso: string, now: number) => Math.round((new Date(iso + "T00:00:00").getTime() - dayStart(now)) / DAY);

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

type Changed = { id: string; title: string; n: number };
/** the first quoted passage of a memo and how many it quotes (shown under the memo on the home list) */
export type MemoQuote = { quote: string | null; source: string; count: number };

/**
 * Memos among the recent ones whose quotes no longer match their originals (moved or gone). Only these memos are
 * checked, and an original (or memo) that could not be read right now is counted, not passed over as fine.
 */
function useChangedCitations(ids: string[]) {
  const [found, setFound] = useState<{ changed: Changed[]; unread: number; notesUnread: number; quotes: Map<string, MemoQuote> } | null>(null);
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    const texts = new Map<string, Promise<{ text: string | null; revision: string } | null>>();
    const text = (id: string) => { if (!texts.has(id)) texts.set(id, locateApi.text(id).catch(() => null)); return texts.get(id)!; };
    const unread = new Set<string>();
    const quotes = new Map<string, MemoQuote>();
    let notesUnread = 0;
    void Promise.all(ids.map(async (id): Promise<Changed | null> => {
      const note = await notesApi.get(id).catch(() => null);
      if (!note) { notesUnread++; return null; }
      let n = 0;
      const all = findEvidence(note.body);
      if (all.length) quotes.set(id, { quote: all[0].quote, source: all[0].label, count: all.length });
      for (const e of all) {
        const t = await text(e.itemId);
        if (!t) { unread.add(e.itemId); continue; }
        const c = checkEvidence(t.text, t.revision, e);
        if (c.status === "gone" || (c.status === "found" && !c.samePlace)) n++;
      }
      return n ? { id, title: note.title.trim() || note.body.trim().split("\n")[0] || "제목 없는 메모", n } : null;
    })).then((r) => live && setFound({ changed: r.filter((x): x is Changed => !!x), unread: unread.size, notesUnread, quotes }));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return found;
}

/** one home fetch: null while loading, and a failure kept apart from an empty answer so it can be tried again */
function useLoad<T>(load: () => Promise<T>, refreshEvent?: string) {
  const [state, setState] = useState<{ data: T | null; failed: boolean }>({ data: null, failed: false });
  const request = useRef(0);
  const fetcher = useRef(load);
  fetcher.current = load;
  const run = useCallback(() => {
    const id = ++request.current;
    setState((old) => ({ ...old, failed: false }));
    fetcher.current().then(
      (data) => { if (id === request.current) setState({ data, failed: false }); },
      () => { if (id === request.current) setState((old) => ({ ...old, failed: true })); },
    );
  }, []);
  useEffect(() => {
    run();
    if (refreshEvent) addEventListener(refreshEvent, run);
    return () => {
      request.current++;
      if (refreshEvent) removeEventListener(refreshEvent, run);
    };
  }, [run, refreshEvent]);
  return { ...state, retry: run };
}

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return <p className="rf-quiet rf-failed">{text} <button type="button" onClick={onRetry}>다시 시도</button></p>;
}

/**
 * The first screen: carry on with yesterday's memos, see which quotes need a look, what came in, and today.
 * (Replaces the empty writing desk; the quick note at the top still turns a thought into a memo.)
 */
export default function HomeHub({ onNew, creating, onOpenNote, onOpenItem, onCalendar, onNotes, onLibrary, onSearch }: {
  onNew: (body?: string) => Promise<boolean>; creating: boolean; onOpenNote: (id: string) => void; onOpenItem: (id: string) => void;
  onCalendar: () => void; onNotes: () => void; onLibrary: () => void; onSearch: () => void;
}) {
  const now = useNow();
  const d = new Date(now);
  const { list, err: notesError, reload: reloadNotes } = useNoteList("", null, 12);
  const recent = useMemo(() => (list ?? []).filter((n) => !isEmptyNote(n)), [list]);
  const checkIds = recent.slice(0, 8).map((n) => n.id);
  const checks = useChangedCitations(checkIds);
  const libLoad = useLoad<LibraryEntry[]>(() => api.libraryAll().then((r) => r.items), "refind:library-changed");
  const dueLoad = useLoad<Todo[]>(() => todosApi.upcoming(isoDay(new Date())).then((r) => r.filter((t) => !t.done).slice(0, 4)), "refind:todos-changed");
  const readsLoad = useLoad<LogView[]>(() => projectsApi.log());
  const [tab, setTab] = useState<"writing" | "new" | "again">("writing");
  const [drop, setDrop] = useState(false);
  const [dropMsg, setDropMsg] = useState("");
  const lib = libLoad.data, due = dueLoad.data, reads = readsLoad.data;
  const fresh = useMemo(() => (lib ? [...lib].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6) : null), [lib]);
  // saved a while ago and not used in any memo, not opened lately: worth another look
  const again = useMemo(() => (lib ? lib.filter((i) => !i.cited && now - new Date(i.lastOpened ?? i.createdAt).getTime() > 14 * DAY).slice(0, 6) : null), [lib, now]);
  const today = useMemo(() => {
    if (!reads) return null;
    const day = new Date(now).toDateString();
    const seen = new Map<string, LogView>();
    for (const r of reads) if (new Date(r.at).toDateString() === day && !seen.has(r.docId)) seen.set(r.docId, r);
    return [...seen.values()];
  }, [reads, now]);
  const changedCount = checks?.changed.reduce((a, c) => a + c.n, 0) ?? 0;
  const next = due?.[0];
  const lede = changedCount
    ? <>인용한 원문 {changedCount}곳의 문장이 바뀌었어요.<button type="button" onClick={() => onOpenNote(checks!.changed[0].id)}>바뀐 곳 보기</button></>
    : again?.length ? <>한동안 안 연 자료 {again.length}개가 있어요.<button type="button" onClick={() => setTab("again")}>다시 볼 것</button></> : null;
  const counts = { writing: recent.length, new: fresh?.length ?? 0, again: again?.length ?? 0 };

  return (
    <div className="rf-home-room" data-drop={drop || undefined}
      onDragEnter={(e) => { if (hasFiles(e.dataTransfer)) { e.preventDefault(); setDrop(true); } }}
      onDragOver={(e) => { if (hasFiles(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(false); }}
      onDrop={(e) => {
        if (!hasFiles(e.dataTransfer)) return;
        e.preventDefault(); setDrop(false);
        const dt = e.dataTransfer;
        void droppedFiles(dt).then(async (files) => {
          setDropMsg(`${files.length}개 파일을 넣는 중…`);
          const r = await addDropped(files);
          setDropMsg(r.added ? `${r.added}개를 자료함에 넣었어요${r.skipped ? ` · ${r.skipped}개는 넣을 수 없는 형식이라 건너뛰었어요` : ""}${r.failed ? ` · ${r.failed}개는 실패했어요` : ""}`
            : r.failed ? "파일을 넣지 못했어요. 잠시 뒤 다시 해 보세요." : "넣을 수 있는 파일이 없어요 (PDF·이미지·텍스트·마크다운)");
        });
      }}>
      {drop && <div className="rf-drop" aria-hidden><p>놓으면 자료함에 넣어요<small>파일이나 폴더 통째로 · PDF, 이미지, 텍스트, 마크다운</small></p></div>}
      {dropMsg && <p role="status" className="rf-drop-msg">{dropMsg}<button type="button" aria-label="닫기" onClick={() => setDropMsg("")}>×</button></p>}
      <div className="rf-h">
      <div className="rf-h-main">
        <h1 className="rf-h-title">{`${d.getMonth() + 1}월 ${d.getDate()}일`}<span>{WEEK[d.getDay()]}요일</span></h1>
        {lede && <p className="rf-h-lede">{lede}</p>}
        <div className="rf-h-capture"><QuickNote onNew={onNew} creating={creating} /></div>
        <button type="button" className="rf-h-link" onClick={onSearch}>참고할 원문 찾기</button>

        <div className="rf-h-tabs" role="tablist" aria-label="홈 목록">
          {([["writing", "쓰는 중"], ["new", "새로 들어옴"], ["again", "다시 볼 것"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}<span>{counts[k]}</span></button>
          ))}
          <button type="button" className="rf-h-more" onClick={tab === "writing" ? onNotes : onLibrary}>{tab === "writing" ? "메모 모두" : "자료함"}</button>
        </div>

        {tab === "writing" && <ul className="rf-h-rows" aria-label="쓰는 중인 메모">
          {notesError && <li><Failed text="최근 메모를 불러오지 못했어요." onRetry={reloadNotes} /></li>}
          {!list && !notesError && <li role="status" className="rf-quiet">불러오는 중…</li>}
          {list && !recent.length && <li className="rf-quiet">아직 쓴 메모가 없어요. 위에 첫 메모를 적어 보세요.</li>}
          {recent.slice(0, 5).map((n) => {
            const q = checks?.quotes.get(n.id);
            const changed = checks?.changed.find((c) => c.id === n.id);
            return <li key={n.id}><button type="button" onClick={() => onOpenNote(n.id)}>
              <span className="rf-h-kind">메모</span>
              <span className="rf-h-body">
                <b>{n.title.trim() || n.snippet?.text || "제목 없는 메모"}</b>
                <small>{q ? `인용 ${q.count} · ` : ""}{ago(n.updatedAt, now)}{n.project ? ` · ${n.project}` : ""}</small>
                {q?.quote ? <><q className="rf-h-quote"><mark>{q.quote}</mark></q><small className="rf-h-src">{q.source}</small></>
                  : n.title.trim() && n.snippet?.text ? <span className="rf-h-snip">{n.snippet.text}</span> : null}
              </span>
              {changed ? <em className="rf-h-flag">원문 바뀜</em> : null}
            </button></li>;
          })}
        </ul>}
        {tab !== "writing" && <ul className="rf-h-rows" aria-label={tab === "new" ? "새로 들어온 자료" : "다시 볼 자료"}>
          {libLoad.failed && <li><Failed text="자료를 불러오지 못했어요." onRetry={libLoad.retry} /></li>}
          {!lib && !libLoad.failed && <li role="status" className="rf-quiet">불러오는 중…</li>}
          {lib && !(tab === "new" ? fresh : again)?.length && <li className="rf-quiet">{tab === "new" ? "아직 넣은 자료가 없어요." : "다시 볼 자료가 없어요. 넣은 자료는 모두 최근에 열었거나 메모에 썼어요."}</li>}
          {(tab === "new" ? fresh : again)?.map((it) => (
            <li key={it.id}><button type="button" onClick={() => onOpenItem(it.id)}>
              <span className="rf-h-kind">{KIND[it.kind].label}</span>
              <span className="rf-h-body"><b>{it.title}</b><small>{it.where.label} · {tab === "new" ? ago(it.createdAt, now) : it.lastOpened ? `${ago(it.lastOpened, now)} 열어 봄` : `${ago(it.createdAt, now)} 넣고 안 열어 봄`}</small></span>
            </button></li>
          ))}
        </ul>}
      </div>

      <aside className="rf-h-side" aria-label="다가오는 일과 기록">
        <h2>다가오는 일</h2>
        {dueLoad.failed && <Failed text="일정을 불러오지 못했어요." onRetry={dueLoad.retry} />}
        {due && !due.length && <p className="rf-quiet">다가오는 일이 없어요.</p>}
        <ul className="rf-h-due">
          {due?.map((t) => { const n = daysTo(t.date, now); return <li key={t.id}><button type="button" onClick={onCalendar}>
            <b data-soon={n <= 3 || undefined}>{n <= 0 ? "오늘" : `D-${n}`}</b>
            <span>{t.title}<small>{`${Number(t.date.slice(5, 7))}월 ${Number(t.date.slice(8, 10))}일`}{t.time ? ` ${t.time}` : ""}</small></span>
          </button></li>; })}
        </ul>
        <div className="rf-h-today"><TodayTodos today={isoDay(d)} onCalendar={onCalendar} /></div>
        <h2>AI가 읽은 기록</h2>
        {readsLoad.failed && <Failed text="AI 읽기 기록을 불러오지 못했어요." onRetry={readsLoad.retry} />}
        {!today && !readsLoad.failed && <p role="status" className="rf-quiet">불러오는 중…</p>}
        {today && !today.length && <p className="rf-quiet">오늘은 Claude가 읽은 문서가 없어요.</p>}
        {today && today.length > 0 && <ul className="rf-h-reads">
          {today.slice(0, 4).map((r) => <li key={r.docId}><button type="button" onClick={() => (r.kind === "note" ? onOpenNote(r.docId) : undefined)}>
            {r.path?.replace(/^메모 · /, "") || "지금은 없는 문서"}<small>{ago(r.at, now)}{logState(r) !== "same" ? <> · <em>읽은 뒤 바뀜</em></> : ""}</small>
          </button></li>)}
        </ul>}
      </aside>
    </div></div>
  );
}
