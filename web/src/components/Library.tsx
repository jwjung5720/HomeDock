import { ChevronLeft, ChevronRight, History, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Item, Kind } from "../../shared/types.ts";
import { api } from "../api.ts";
import { isoDay } from "./Calendar.tsx";
import { Recent, TodayTodos } from "./Home.tsx";
import { fmtDate, KIND, LoadFailed, Segs } from "./ui.tsx";

const kinds = [null, "link", "pdf", "image", "text", "file"] as const;

export default function Library({ query, global, onScope, kind, tag, onQuery, onKind, onTag, onAdd, onOpen, children }: {
  query: string;
  global: boolean;
  onScope: (global: boolean) => void;
  kind: Kind | null;
  tag: string;
  onQuery: (text: string) => void;
  onKind: (kind: Kind | null) => void;
  onTag: (tag: string) => void;
  onAdd: () => void;
  onOpen: (item: Pick<Item, "id" | "passage">) => void;
  children?: React.ReactNode;
}) {
  const [input, setInput] = useState(query);
  const [sort, setSort] = useState("newest");
  const [attempt, setAttempt] = useState(0);
  const [activity, setActivity] = useState(false);
  const key = JSON.stringify([query, kind, tag, sort]);
  const [position, setPosition] = useState({ key, cursors: [""] });
  const cursors = position.key === key ? position.cursors : [""];
  const cursor = cursors.at(-1) ?? "";
  const request = JSON.stringify([key, cursor, attempt]);
  const [result, setResult] = useState<{ request: string; items: Item[]; next: string | null; error?: string } | null>(null);
  const page = result?.request === request ? result : null;
  useEffect(() => setInput(query), [query]);
  useEffect(() => {
    const controller = new AbortController();
    api.library({ q: query, kind: kind ?? "", tag, sort, cursor }, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ request, ...data }); },
      (error) => { if (!controller.signal.aborted) setResult({ request, items: [], next: null, error: error.message }); },
    );
    return () => controller.abort();
  }, [request, query, kind, tag, sort, cursor]);
  useEffect(() => {
    const refresh = () => setAttempt((n) => n + 1);
    addEventListener("refind:library-changed", refresh);
    return () => removeEventListener("refind:library-changed", refresh);
  }, []);

  return <section className="rf-library">
    <header className="rf-library-head">
      <h1>자료함</h1>
      <div>
        <button type="button" className="rf-chip-btn" onClick={() => setActivity(true)}><History size={16}/>최근 활동과 할 일</button>
        <button type="button" className="rf-new !m-0 !h-9 px-3" onClick={onAdd}><Plus size={16}/>자료 넣기</button>
      </div>
    </header>
    <form className="rf-library-search" role="search" aria-label="자료함 검색" onSubmit={(event) => {
      event.preventDefault();
      onQuery(input.trim());
    }}>
      <Search size={18} aria-hidden="true"/>
      <input type="search" aria-label={global ? "메모와 NAS까지 검색" : "자료함에서 제목과 본문 검색"} placeholder={global ? "메모·자료함·NAS에서 찾기" : "제목·본문·태그로 찾기"} value={input} maxLength={300} onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault(); }}/>
      {input && <button type="button" aria-label="검색 초기화" title="검색 초기화" onClick={() => { setInput(""); onQuery(""); }}><X size={17}/></button>}
      <button type="submit" className="rf-chip-btn">검색</button>
    </form>
    <div className="rf-library-controls">
      <select value={global ? "global" : "library"} aria-label="검색 범위" className="rf-chip-btn"
        onChange={(event) => onScope(event.target.value === "global")}>
        <option value="library">자료함만</option>
        <option value="global">메모·자료함·NAS</option>
      </select>
      <div className="rf-library-kinds" role="group" aria-label="종류">
        {kinds.map((entry) => <button type="button" key={entry ?? "all"} aria-pressed={kind === entry} onClick={() => onKind(entry)}>{entry ? KIND[entry].label : "전체"}</button>)}
      </div>
      {query ? <span className="text-xs text-muted-foreground">관련도순</span> : <select className="rf-chip-btn" aria-label="정렬" value={sort} onChange={(event) => setSort(event.target.value)}>
        <option value="newest">최근 추가순</option><option value="oldest">오래된 추가순</option>
      </select>}
    </div>
    {tag && <button type="button" className="rf-chip-btn mb-3" aria-label={`태그 ${tag} 필터 해제`} onClick={() => onTag("")}>{tag}<X size={14}/></button>}
    {children}
    <div aria-label="자료 목록" aria-busy={!page} className="rf-library-table">
      <div className="rf-library-columns" aria-hidden="true"><span>이름</span><span>종류</span><span>추가한 날</span></div>
      {page?.items.map((item) => {
        const { Icon, label } = KIND[item.kind];
        return <div className="rf-library-row" key={item.id}>
          <button type="button" className="rf-library-open" data-source-id={item.id} onClick={() => onOpen(item)}>
            <span className="rf-library-name"><Icon size={18} aria-hidden="true"/><span><strong title={item.title}>{item.title}</strong>
              {item.passage ? <small><Segs segs={item.passage.segs}/></small> : item.site ? <small>{item.site}</small> : null}
            </span></span>
            <span className="rf-library-kind">{label}</span>
            <time dateTime={item.createdAt}>{fmtDate(item.createdAt)}</time>
          </button>
          {!!item.tags.length && <div className="rf-library-tags" aria-label={`${item.title}의 태그`}>
            {item.tags.slice(0, 4).map(({ name }) => <button type="button" key={name} onClick={() => onTag(name)} title={`${name} 태그로 좁히기`}>{name}</button>)}
          </div>}
        </div>;
      })}
      {!page && <p className="rf-library-empty" role="status">자료를 불러오는 중…</p>}
      {page?.error && <LoadFailed className="m-4" what="자료를" err={page.error} onRetry={() => setAttempt((n) => n + 1)}/>}
      {page && !page.items.length && !page.error && <p className="rf-library-empty">
        {page.next ? "이번 범위에 맞는 자료가 없어요. 다음 페이지에서 계속 찾을 수 있어요." : query || kind || tag ? "검색 조건에 맞는 자료가 없어요." : "저장한 자료가 없어요."}
      </p>}
    </div>
    {(cursors.length > 1 || page?.next) && <nav className="rf-library-pages" aria-label="자료함 페이지">
      <button type="button" className="rf-chip-btn" disabled={cursors.length === 1} onClick={() => setPosition({ key, cursors: cursors.slice(0, -1) })}><ChevronLeft size={16}/>이전</button>
      <span aria-live="polite">{cursors.length}페이지</span>
      <button type="button" className="rf-chip-btn" disabled={!page?.next} onClick={() => { if (page?.next) setPosition({ key, cursors: [...cursors, page.next] }); }}>다음<ChevronRight size={16}/></button>
    </nav>}
    {activity && <LibraryActivity close={() => setActivity(false)}/>}
  </section>;
}

function LibraryActivity({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="rf-library-activity" aria-labelledby="library-activity-title" onCancel={close}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="rf-library-activity-content">
      <header><h2 id="library-activity-title">최근 활동과 할 일</h2><button type="button" aria-label="최근 활동 닫기" className="rf-icon" onClick={close}><X size={19}/></button></header>
      <TodayTodos today={isoDay(new Date())} readOnly/>
      <Recent now={Date.now()}/>
    </div>
  </dialog>;
}
