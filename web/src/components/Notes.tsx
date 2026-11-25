import { AlertTriangle, ArrowLeft, Check, CloudOff, FileSearch, History, Link2, Loader2, NotebookPen, Plus, RotateCw, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { findEvidence, type EvidenceRef } from "../../shared/evidence.ts";
import { noteTitle, type NoteRead, type NoteSummary } from "../../shared/notes.ts";
import type { ProjectInfo } from "../../shared/projects.ts";
import { notesApi, projectsApi } from "../api.ts";
import { ago, syncs, useNoteSync } from "../notesClient.ts";
import type { SyncState } from "../noteSync.ts";
import { Lines, LogRow, type View as LinesView } from "./Projects.tsx";

/** a note made a moment ago: its title gets the focus once it is shown */
let focusTitleOf: string | null = null;
export const focusNewNote = (id: string) => (focusTitleOf = id);

/** Re-render every 30 s so "5분 전" stays true. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** The title being typed (if that note is open somewhere on the page), else the saved one. */
function useLiveTitle(id: string, fallback: string) {
  const s = syncs.peek(id);
  return useSyncExternalStore(
    (f) => (s ? s.subscribe(f) : () => {}),
    () => s?.state.draft?.title ?? fallback,
  );
}

function useProjects() {
  const [ps, setPs] = useState<ProjectInfo[]>([]);
  useEffect(() => {
    projectsApi.list().then(
      (r) => setPs(r.projects),
      () => {},
    );
  }, []);
  return ps;
}

/** Recent notes or search results; refreshed shortly after any note is saved. Only the newest request may answer. */
function useNoteList(q: string, project: string | null, limit?: number) {
  const [list, setList] = useState<NoteSummary[] | null>(null);
  const [err, setErr] = useState("");
  const req = useRef(0);
  const load = useCallback(() => {
    const my = ++req.current;
    notesApi.list(q, { project, limit }).then(
      (r) => {
        if (my !== req.current) return;
        setList(r.notes);
        setErr("");
      },
      (e) => my === req.current && setErr(e.message),
    );
  }, [q, project, limit]);
  useEffect(load, [load]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = syncs.onSaved(() => {
      clearTimeout(t);
      t = setTimeout(load, 800);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [load]);
  return { list, err, reload: load };
}

export default function Notes({
  noteId,
  setNoteId,
  onNew,
  creating,
  onOpenEvidence,
}: {
  noteId: string | null;
  setNoteId: (id: string | null) => void;
  onNew: () => void;
  creating: boolean;
  onOpenEvidence: (e: EvidenceRef) => void;
}) {
  const projects = useProjects();
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [project, setProject] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 250);
    return () => clearTimeout(t);
  }, [input]);
  const { list, err, reload } = useNoteList(q, project);

  return (
    <div className="flex h-full min-h-0">
      <aside aria-label="메모 목록" className={`${noteId ? "hidden lg:flex" : "flex"} w-full min-w-0 flex-col border-border bg-background lg:w-[320px] lg:shrink-0 lg:border-r`}>
        <div className="space-y-3 border-b border-border p-4">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">메모</h1>
            <span className="text-sm text-muted-foreground">{list ? `${list.length}개` : ""}</span>
            <button
              onClick={onNew}
              disabled={creating}
              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}새 메모
            </button>
          </div>
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="제목·본문에서 찾기"
              aria-label="메모 찾기"
              className="h-10 w-full rounded-lg border border-border bg-muted/50 pl-9 pr-9 text-sm outline-none placeholder:text-muted-foreground focus:bg-background focus:ring-2 focus:ring-foreground/15"
            />
            {input && (
              <button type="button" onClick={() => setInput("")} aria-label="찾기 지우기" className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-accent">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          {projects.length > 0 && (
            <select
              value={project ?? ""}
              onChange={(e) => setProject(e.target.value || null)}
              aria-label="프로젝트로 거르기"
              className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-muted-foreground"
            >
              <option value="">모든 프로젝트</option>
              {projects.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-auto">
          {err && (
            <p className="m-4 rounded-lg border border-bad/40 bg-bad/5 p-3 text-sm text-bad">
              {err}{" "}
              <button onClick={reload} className="underline underline-offset-2">
                다시 불러오기
              </button>
            </p>
          )}
          {!list && !err && (
            <div className="grid place-items-center py-16 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          )}
          {list && !list.length && (
            <p className="px-6 py-12 text-center text-sm leading-relaxed text-muted-foreground">
              {q ? `“${q}”가 들어간 메모가 없어요.` : "아직 메모가 없어요. ‘새 메모’로 시작해 보세요."}
            </p>
          )}
          <ul className="divide-y divide-border">
            {list?.map((n) => (
              <NoteRow key={n.id} n={n} on={n.id === noteId} onPick={() => setNoteId(n.id)} q={q} />
            ))}
          </ul>
        </div>
      </aside>
      <section aria-label="메모 편집" className={`${noteId ? "flex" : "hidden lg:flex"} min-w-0 flex-1 flex-col bg-background`}>
        {noteId ? (
          <Editor
            key={noteId}
            id={noteId}
            projects={projects}
            onBack={() => setNoteId(null)}
            onDeleted={() => {
              setNoteId(null);
              reload();
            }}
            onOpenEvidence={onOpenEvidence}
          />
        ) : (
          <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
            <div>
              <NotebookPen className="mx-auto h-8 w-8 opacity-40" />
              <p className="mt-3">왼쪽에서 메모를 고르거나 새 메모를 만들어요.</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function NoteRow({ n, on, onPick, q }: { n: NoteSummary; on: boolean; onPick: () => void; q: string }) {
  const title = useLiveTitle(n.id, n.title);
  const now = useNow();
  return (
    <li>
      <button
        onClick={onPick}
        aria-current={on ? "true" : undefined}
        className={`block w-full px-4 py-3.5 text-left ${on ? "bg-accent" : "hover:bg-accent/60"} focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground`}
      >
        <div className={`truncate text-[15px] font-medium ${title.trim() ? "" : "text-muted-foreground"}`}>{noteTitle(title)}</div>
        {n.snippet && (
          <div className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">
            {q && <span className="mr-1 font-mono text-[11px]">{n.snippet.line}줄</span>}
            {n.snippet.text}
          </div>
        )}
        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
          <span>{ago(n.updatedAt, now)}</span>
          {n.project && <span className="rounded border border-border px-1.5 py-px">{n.project}</span>}
        </div>
      </button>
    </li>
  );
}

const STATUS: Record<SyncState["status"], string> = {
  loading: "불러오는 중",
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패",
  conflict: "저장 멈춤 · 충돌",
  missing: "지워진 메모",
};

function SaveBadge({ st, onRetry }: { st: SyncState; onRetry: () => void }) {
  const tone = st.status === "error" || st.status === "conflict" || st.status === "missing" ? "text-bad" : "text-muted-foreground";
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs ${tone}`} role="status" aria-live="polite" data-save={st.status}>
      {st.status === "saved" && <Check className="h-3.5 w-3.5" />}
      {st.status === "saving" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {st.status === "error" && <CloudOff className="h-3.5 w-3.5" />}
      {STATUS[st.status]}
      {st.status === "error" && (
        <button onClick={onRetry} className="inline-flex h-7 items-center gap-1 rounded-md border border-bad/40 px-2 font-medium hover:bg-bad/10">
          <RotateCw className="h-3 w-3" />
          다시 시도
        </button>
      )}
    </span>
  );
}

function Editor({ id, projects, onBack, onDeleted, onOpenEvidence }: { id: string; projects: ProjectInfo[]; onBack: () => void; onDeleted: () => void; onOpenEvidence: (e: EvidenceRef) => void }) {
  const [st, sync] = useNoteSync(id);
  const now = useNow();
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const d = st.draft;
  const ready = !!d && st.status !== "missing";

  // grow the body with its text (keeping the scroll position of the editor)
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const box = el.closest("[data-scroll]");
    const top = box?.scrollTop ?? 0;
    el.style.height = "0px";
    el.style.height = Math.max(el.scrollHeight, 320) + "px";
    if (box) box.scrollTop = top;
  }, [d?.body]);
  useEffect(() => {
    if (ready && focusTitleOf === id) {
      focusTitleOf = null;
      titleRef.current?.focus();
    }
  }, [ready, id]);

  const evidence = useMemo(() => (d ? findEvidence(d.body, location.origin) : []), [d?.body]); // eslint-disable-line react-hooks/exhaustive-deps

  if (st.status === "missing")
    return (
      <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
        <div>
          <p>이 메모는 지워졌거나 없어요.</p>
          <button onClick={onDeleted} className="mt-3 underline underline-offset-4">
            목록으로
          </button>
        </div>
      </div>
    );
  if (!d)
    return (
      <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
        {st.status === "error" ? (
          <div>
            <p className="text-bad">메모를 불러오지 못했어요. {st.error}</p>
            <button onClick={() => void sync?.load().catch(() => {})} className="mt-3 underline underline-offset-4">
              다시 불러오기
            </button>
          </div>
        ) : (
          <Loader2 className="h-5 w-5 animate-spin" />
        )}
      </div>
    );

  const projectChoices = projects.filter((p) => p.available || p.name === d.project);
  const remove = async () => {
    if (!confirm(`‘${noteTitle(d.title)}’ 메모를 지울까요? 되돌릴 수 없어요.`)) return;
    try {
      await notesApi.remove(id);
      syncs.forget(id);
      onDeleted();
    } catch (e) {
      alert((e as Error).message);
    }
  };

  return (
    <div data-scroll className="scroll-thin min-h-0 flex-1 overflow-auto">
      <div className="mx-auto max-w-3xl px-4 pb-24 pt-4 sm:px-10 sm:pt-8">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <button onClick={onBack} className="-ml-2 inline-flex h-9 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent lg:hidden">
            <ArrowLeft className="h-4 w-4" />
            목록
          </button>
          <select
            value={d.project ?? ""}
            onChange={(e) => sync?.edit({ project: e.target.value || null })}
            aria-label="프로젝트 (선택)"
            disabled={!projectChoices.length && !d.project}
            title={!projectChoices.length ? "등록한 프로젝트가 없어요 (프로젝트 문서 화면 참고)" : undefined}
            className="h-8 max-w-[11rem] rounded-md border border-border bg-background px-2 text-xs text-muted-foreground disabled:opacity-60"
          >
            <option value="">프로젝트 없음</option>
            {projectChoices.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          {st.note && (
            <span className="text-xs text-muted-foreground" title={new Date(st.note.updatedAt).toLocaleString("ko-KR")}>
              최근 수정 {ago(st.note.updatedAt, now)}
            </span>
          )}
          <SaveBadge st={st} onRetry={() => void sync?.retry()} />
          <button onClick={remove} aria-label="메모 지우기" title="메모 지우기" className="ml-auto grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-bad">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
        {st.status === "error" && st.error && (
          <p className="mt-2 text-xs text-bad">
            {st.error}. 쓴 내용은 이 탭에 남아 있고{st.retryIn ? ` ${Math.round(st.retryIn / 1000)}초 뒤 ` : " "}다시 저장해요.
          </p>
        )}
        {st.status === "conflict" && st.conflict && <Conflict st={st} onMine={() => void sync?.keepMine()} onTheirs={() => sync?.takeTheirs()} />}
        {st.restored && st.status !== "conflict" && <p className="mt-2 text-xs text-muted-foreground">이 탭에 남아 있던, 저장되지 않은 수정을 되살렸어요.</p>}

        <input
          ref={titleRef}
          value={d.title}
          maxLength={200}
          onChange={(e) => sync?.edit({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              bodyRef.current?.focus();
            }
          }}
          placeholder="제목 없음"
          aria-label="제목"
          className="mt-6 w-full bg-transparent text-[28px] font-bold leading-tight tracking-tight outline-none placeholder:text-muted-foreground/50 sm:text-[32px]"
        />
        <textarea
          ref={bodyRef}
          value={d.body}
          onChange={(e) => sync?.edit({ body: e.target.value })}
          placeholder={"Markdown으로 적어요.\n# 제목  - 목록  - [ ] 할 일  > 인용  `코드`\n원문을 열고 ‘메모에 붙이기’를 누르면 인용문과 근거 링크가 붙어요."}
          aria-label="본문 (Markdown)"
          spellCheck={false}
          className="mt-4 block w-full resize-none overflow-hidden bg-transparent text-[15.5px] leading-7 outline-none placeholder:text-muted-foreground/60"
        />
        {!st.note?.mcp && st.note && (
          <p className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            키·토큰으로 보이는 내용이 있어 Claude(MCP)는 이 메모를 찾거나 읽지 않아요. 프로젝트 문서와 같은 규칙이에요.
          </p>
        )}

        <div className="mt-12 grid gap-4 border-t border-border pt-6 md:grid-cols-2">
          <EvidencePanel items={evidence} onOpen={onOpenEvidence} />
          <ReadsPanel id={id} title={noteTitle(d.title)} />
        </div>
      </div>
    </div>
  );
}

function Conflict({ st, onMine, onTheirs }: { st: SyncState; onMine: () => void; onTheirs: () => void }) {
  const c = st.conflict!;
  return (
    <div role="alert" className="mt-3 rounded-lg border border-hl/70 bg-hl/10 p-3 text-sm">
      <p className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {st.restored ? "이 탭에 저장되지 않은 수정이 남아 있었는데, 그사이 다른 곳에서 메모가 바뀌었어요." : "다른 탭이나 기기에서 이 메모가 먼저 바뀌었어요."} 화면의 글은 아직 저장하지 않았어요. 어느 쪽을 남길지 골라 주세요.
        </span>
      </p>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">다른 곳의 내용 보기 · {ago(c.updatedAt)}</summary>
        <div className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-background p-2 font-mono text-[12px] leading-5">
          <b>{noteTitle(c.title)}</b>
          {"\n"}
          {c.body.length > 2000 ? c.body.slice(0, 2000) + "\n…" : c.body}
        </div>
      </details>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={onMine} className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">
          화면의 내용으로 저장
        </button>
        <button onClick={() => confirm("화면의 수정 내용을 버리고 다른 곳의 내용으로 바꿀까요?") && onTheirs()} className="h-8 rounded-md border border-border bg-background px-3 text-xs">
          다른 곳의 내용으로 바꾸기
        </button>
      </div>
    </div>
  );
}

function EvidencePanel({ items, onOpen }: { items: ReturnType<typeof findEvidence>; onOpen: (e: EvidenceRef) => void }) {
  return (
    <section aria-label="근거" className="min-w-0">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Link2 className="h-4 w-4 text-muted-foreground" />
        근거 <span className="font-normal text-muted-foreground">{items.length}</span>
      </h2>
      {!items.length && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          검색 결과나 문장 찾기에서 원문을 열고 위치를 고른 뒤 ‘메모에 붙이기’를 누르면, 인용문과 원문 링크가 본문 끝에 붙고 여기에 모여요.
        </p>
      )}
      <ul className="mt-2 space-y-2">
        {items.map((e) => (
          <li key={e.href}>
            <button onClick={() => onOpen(e)} className="group block w-full rounded-lg border border-border bg-card p-3 text-left hover:bg-accent/50">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <FileSearch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{e.label}</span>
                <span className="shrink-0 text-[11px] font-normal text-muted-foreground group-hover:text-foreground">원문 열기</span>
              </div>
              {e.quote && <p className="mt-1.5 line-clamp-2 border-l-2 border-hl pl-2 text-[13px] leading-5 text-muted-foreground">{e.quote.replace(/\s+/g, " ")}</p>}
              <p className="mt-1 font-mono text-[10.5px] text-muted-foreground">본문 {e.line}줄</p>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReadsPanel({ id, title }: { id: string; title: string }) {
  const [reads, setReads] = useState<NoteRead[] | null>(null);
  const [view, setView] = useState<LinesView | null>(null);
  useEffect(() => {
    let stop = false;
    const tick = () =>
      notesApi.reads(id).then(
        (r) => !stop && setReads(r),
        () => !stop && setReads((x) => x ?? []),
      );
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [id]);
  return (
    <section aria-label="Claude가 읽은 기록" className="min-w-0">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <History className="h-4 w-4 text-muted-foreground" />
        Claude가 읽은 줄 <span className="font-normal text-muted-foreground">{reads?.length ?? ""}</span>
      </h2>
      {reads && !reads.length && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Claude Code가 refind-docs MCP로 이 메모를 읽으면 시각·리비전·줄 범위가 여기에 나타나요. 질문과 검색어는 기록하지 않아요.
        </p>
      )}
      {!!reads?.length && (
        <ul className="mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {reads.slice(0, 20).map((e) => (
            <LogRow key={e.id} e={e} onOpen={() => setView({ docId: id, from: e.from, to: e.to, title: `메모 · ${title}`, entry: e })} />
          ))}
        </ul>
      )}
      {view && <Lines v={view} onClose={() => setView(null)} />}
    </section>
  );
}

/** Home: write a note right away, or reopen a recent one. */
export function NotesStrip({ onNew, onOpen, onAll, creating }: { onNew: () => void; onOpen: (id: string) => void; onAll: () => void; creating: boolean }) {
  const { list } = useNoteList("", null, 3);
  const now = useNow();
  return (
    <section aria-labelledby="home-notes" className="mx-auto max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
      <div className="flex items-center justify-between gap-4">
        <h1 id="home-notes" className="text-3xl font-semibold tracking-tight sm:text-4xl">메모</h1>
        <button
          onClick={onNew}
          disabled={creating}
          className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}새 메모
        </button>
      </div>
      {list && !list.length && <p className="mt-8 border-t border-border pt-5 text-sm text-muted-foreground">아직 작성한 메모가 없어요.</p>}
      {!!list?.length && (
        <div className="mt-8">
          <div className="flex items-center justify-between gap-4 pb-3">
            <h2 className="text-sm font-semibold">최근 메모</h2>
            <button onClick={onAll} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              모두 보기
            </button>
          </div>
          <ul className="divide-y divide-border border-y border-border">
          {list.map((n) => (
            <li key={n.id} className="min-w-0">
              <button onClick={() => onOpen(n.id)} className="block w-full rounded-md px-2.5 py-3.5 text-left hover:bg-accent/60">
                <div className={`truncate text-sm font-medium ${n.title.trim() ? "" : "text-muted-foreground"}`}>{noteTitle(n.title)}</div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {ago(n.updatedAt, now)}
                  {n.snippet ? ` · ${n.snippet.text}` : ""}
                </div>
              </button>
            </li>
          ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Notes matching the header search, shown above the other results. */
export function NoteHits({ q, onOpen }: { q: string; onOpen: (id: string) => void }) {
  const { list } = useNoteList(q, null, 5);
  if (!list?.length) return null;
  return (
    <section aria-label="메모 검색 결과" className="mt-5 rounded-lg border border-border bg-card">
      <div className="flex items-center gap-1.5 border-b border-border px-4 py-2.5 text-sm font-semibold">
        <NotebookPen className="h-4 w-4 text-muted-foreground" />
        메모 <span className="font-normal text-muted-foreground">{list.length}개</span>
      </div>
      <ul className="divide-y divide-border">
        {list.map((n) => (
          <li key={n.id}>
            <button onClick={() => onOpen(n.id)} className="block w-full px-4 py-2.5 text-left hover:bg-accent/60">
              <div className="truncate text-sm font-medium">{noteTitle(n.title)}</div>
              {n.snippet && (
                <div className="truncate text-xs text-muted-foreground">
                  <span className="font-mono">{n.snippet.line}줄</span> {n.snippet.text}
                </div>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
