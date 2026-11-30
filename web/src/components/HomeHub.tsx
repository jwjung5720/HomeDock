import { useEffect, useMemo, useState } from "react";
import { Bot, History, RotateCcw, ScanText } from "lucide-react";
import { logState, type LogView } from "../../shared/projects.ts";
import type { Item, OpenedItem } from "../../shared/types.ts";
import { findEvidence, checkEvidence } from "../../shared/evidence.ts";
import { api, locateApi, notesApi, projectsApi, todosApi } from "../api.ts";
import { ago } from "../notesClient.ts";
import { QuickNote, TodayTodos } from "./Home.tsx";
import { isoDay } from "./Calendar.tsx";
import { isEmptyNote, projectColor, useNoteList, useNow } from "./Notes.tsx";
import { KIND } from "./ui.tsx";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

/** memos among the recent ones whose quotes no longer match their originals (moved or gone) */
function useChangedCitations(ids: string[]) {
  const [found, setFound] = useState<{ id: string; title: string; n: number }[] | null>(null);
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    const texts = new Map<string, Promise<{ text: string | null; revision: string }>>();
    const text = (id: string) => { if (!texts.has(id)) texts.set(id, locateApi.text(id)); return texts.get(id)!; };
    void Promise.all(ids.map(async (id) => {
      const note = await notesApi.get(id).catch(() => null);
      if (!note) return null;
      let n = 0;
      for (const e of findEvidence(note.body)) {
        const t = await text(e.itemId).catch(() => null);
        if (!t) continue;
        const c = checkEvidence(t.text, t.revision, e);
        if (c.status === "gone" || (c.status === "found" && !c.samePlace)) n++;
      }
      return n ? { id, title: note.title.trim() || note.body.trim().split("\n")[0] || "제목 없는 메모", n } : null;
    })).then((r) => live && setFound(r.filter((x): x is { id: string; title: string; n: number } => !!x)));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return found;
}

/**
 * The first screen: carry on with yesterday's memos, see which quotes need a look, what came in, and today.
 * (Replaces the empty writing desk; the quick note at the top still turns a thought into a memo.)
 */
export default function HomeHub({ onNew, creating, onOpenNote, onOpenItem, onCalendar, onNotes, onLibrary, onSearch, onReads }: {
  onReads: () => void;
  onNew: (body?: string) => Promise<boolean>; creating: boolean; onOpenNote: (id: string) => void; onOpenItem: (id: string) => void;
  onCalendar: () => void; onNotes: () => void; onLibrary: () => void; onSearch: () => void;
}) {
  const now = useNow();
  const d = new Date(now);
  const { list } = useNoteList("", null, 12);
  const recent = useMemo(() => (list ?? []).filter((n) => !isEmptyNote(n)), [list]);
  const changed = useChangedCitations(recent.slice(0, 8).map((n) => n.id));
  const [items, setItems] = useState<Item[] | null>(null);
  const [opened, setOpened] = useState<OpenedItem[] | null>(null);
  const [reads, setReads] = useState<LogView[] | null>(null);
  useEffect(() => {
    void api.items("").then((r) => setItems([...r].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5)), () => setItems([]));
    void todosApi.recent().then((r) => setOpened(r.slice(0, 5)), () => setOpened([]));
    void projectsApi.log().then(setReads, () => setReads([]));
  }, []);
  // what Claude read today (MCP), one row per document, and which of them changed after it was read
  const today = useMemo(() => {
    if (!reads) return null;
    const day = new Date(now).toDateString();
    const seen = new Map<string, LogView>();
    for (const r of reads) if (new Date(r.at).toDateString() === day && !seen.has(r.docId)) seen.set(r.docId, r);
    const docs = [...seen.values()];
    return { docs, changed: docs.filter((r) => logState(r) !== "same").length };
  }, [reads, now]);
  return (
    <div className="rf-home">
      <div className="rf-home-main">
        <p className="rf-home-date">{`${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK[d.getDay()]}요일`}</p>
        <h1>이어서 해 볼까요?</h1>
        <div className="rf-capture"><QuickNote onNew={onNew} creating={creating} /></div>
        <button type="button" className="rf-link" onClick={onSearch}><ScanText size={16} />참고할 원문 찾기</button>

        <section aria-labelledby="home-continue">
          <div className="rf-home-sec"><h2 id="home-continue">이어서 쓰기</h2><button type="button" onClick={onNotes}>메모 모두 보기</button></div>
          {!list && <p role="status" className="rf-quiet">불러오는 중…</p>}
          {list && !recent.length && <p className="rf-quiet">아직 쓴 메모가 없어요. 위에 첫 메모를 적어 보세요.</p>}
          <div className="rf-cards">
            {recent.slice(0, 3).map((n) => (
              <button key={n.id} type="button" className="rf-card" onClick={() => onOpenNote(n.id)}>
                <span className="rf-card-proj"><i style={{ background: projectColor(n.project) }} />{n.project || "프로젝트 없음"}</span>
                <b>{n.title.trim() || n.snippet?.text || "제목 없는 메모"}</b>
                <span className="rf-card-text">{n.title.trim() ? n.snippet?.text : ""}</span>
                <span className="rf-card-foot">{ago(n.updatedAt, now)}</span>
              </button>
            ))}
          </div>
        </section>

        {changed && changed.length > 0 && (
          <section aria-labelledby="home-changed">
            <div className="rf-home-sec"><h2 id="home-changed">확인이 필요한 근거</h2></div>
            <ul className="rf-alerts">
              {changed.map((c) => (
                <li key={c.id}><button type="button" onClick={() => onOpenNote(c.id)}>
                  <RotateCcw size={20} />
                  <span><b>{c.title}</b><small>인용한 원문 {c.n}곳이 바뀌었거나 사라졌어요</small></span>
                  <em>메모 열기</em>
                </button></li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="home-new">
          <div className="rf-home-sec"><h2 id="home-new">새로 들어온 자료</h2><button type="button" onClick={onLibrary}>자료함 열기</button></div>
          {!items && <p role="status" className="rf-quiet">불러오는 중…</p>}
          {items?.length === 0 && <p className="rf-quiet">아직 넣은 자료가 없어요.</p>}
          <ul className="rf-rows">
            {items?.map((it) => {
              const I = KIND[it.kind].Icon;
              return <li key={it.id}><button type="button" onClick={() => onOpenItem(it.id)}>
                <span className="rf-ty" data-kind={it.kind}><I size={14} /></span>
                <span className="rf-row-m"><b>{it.title}</b><small>{it.where.label} · {ago(it.createdAt, now)}</small></span>
                <em>읽기</em>
              </button></li>;
            })}
          </ul>
        </section>
      </div>

      <aside className="rf-home-side" aria-label="오늘">
        <div className="rf-panel"><TodayTodos today={isoDay(d)} onCalendar={onCalendar} /></div>
        <div className="rf-panel">
          <div className="rf-home-sec"><h2>AI가 읽은 기록</h2><button type="button" onClick={onReads}>기록 보기</button></div>
          {!today && <p role="status" className="rf-quiet">불러오는 중…</p>}
          {today && !today.docs.length && <p className="rf-quiet">오늘은 Claude가 읽은 문서가 없어요.</p>}
          {today && today.docs.length > 0 && <p className="rf-ai-sum"><Bot size={18} /><span>Claude가 오늘 문서 <b>{today.docs.length}개</b>를 읽었어요.{today.changed > 0 && <> 그중 <b className="text-warn">{today.changed}개</b>는 읽은 뒤에 바뀌었어요.</>}</span></p>}
          <ul className="rf-rows">
            {today?.docs.slice(0, 3).map((r) => <li key={r.docId}><button type="button" onClick={() => (r.kind === "note" ? onOpenNote(r.docId) : onReads())}>
              <span className="rf-row-m"><b>{r.path?.replace(/^메모 · /, "") || "지금은 없는 문서"}</b><small>{r.kind === "note" ? "메모" : r.project} · {ago(r.at, now)}{logState(r) !== "same" ? " · 그 뒤 바뀜" : ""}</small></span>
            </button></li>)}
          </ul>
        </div>
        <div className="rf-panel">
          <div className="rf-home-sec"><h2>최근 연 자료</h2></div>
          {opened?.length === 0 && <p className="rf-quiet">아직 연 자료가 없어요.</p>}
          <ul className="rf-rows">
            {opened?.map((o) => <li key={o.itemId}><button type="button" onClick={() => onOpenItem(o.itemId)}>
              <History size={16} className="text-muted-foreground" />
              <span className="rf-row-m"><b>{o.itemTitle || "이름 없는 자료"}</b><small>{ago(o.lastOpened, now)}</small></span>
            </button></li>)}
          </ul>
        </div>
      </aside>
    </div>
  );
}
