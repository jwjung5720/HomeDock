import { lineDiff } from "../../shared/lineDiff.ts";
import { BookOpen, History, ListTodo, ListTree, Loader2, RefreshCw, Terminal, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { SnapshotLines } from "../../shared/notes.ts";
import { LOG_STATE_TEXT, logState, type DocCard, type LinesResponse, type LogView, type ProjectDocs, type ProjectsResponse } from "../../shared/projects.ts";
import { notesApi, projectsApi } from "../api.ts";

export const short = (rev: string | null) => (rev ? rev.slice(0, 8) : "—");
export const time = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
};
const EXCLUDED: Record<string, string> = {
  hidden: "숨김",
  symlink: "심볼릭 링크",
  sensitiveName: "설정·자격 증명·개인 자료 이름",
  secretLike: "키·토큰으로 보이는 내용",
  badName: "쓸 수 없는 이름",
  tooLarge: "1 MB 넘음",
  notUtf8: "UTF-8 아님",
  unreadable: "읽기 실패",
  limit: "2,000개 넘음",
};

/** what to show in the line viewer: current lines, optionally next to one logged MCP read */
export type View = { docId: string; from: number; to: number; title: string; entry: LogView | null };

export default function Projects({ open }: { open?: { docId: string; project: string; path: string; from: number; to: number; at: number } | null } = {}) {
  const [ps, setPs] = useState<ProjectsResponse | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [docs, setDocs] = useState<ProjectDocs | null>(null);
  const [log, setLog] = useState<LogView[] | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<View | null>(null);
  useEffect(() => {
    if (!open) return;
    setSel(open.project);
    setView({ docId: open.docId, from: open.from, to: open.to, title: open.path, entry: null });
  }, [open?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    projectsApi.list().then(
      (r) => {
        setPs(r);
        const first = r.projects.find((p) => p.available);
        setSel((s) => s ?? first?.name ?? null);
      },
      (e) => setErr(e.message),
    );
  }, []);
  const loadDocs = useCallback(() => {
    if (!sel) return;
    setErr("");
    setDocs(null);
    projectsApi.docs(sel).then(setDocs, (e) => setErr(e.message));
  }, [sel]);
  useEffect(loadDocs, [loadDocs]);
  // the read log changes whenever Claude reads: poll while this screen is open
  useEffect(() => {
    if (!sel) return;
    let stop = false;
    const tick = () => projectsApi.log(sel).then((l) => !stop && setLog(l), () => {});
    tick();
    const t = setInterval(tick, 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [sel]);

  if (!ps && !err)
    return (
      <div className="grid place-items-center py-24 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  if (ps && !ps.configured) return <Register error={ps.error} />;

  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 pt-8 sm:px-12 sm:pt-12">
      <p className="mb-1 text-sm text-muted-foreground">자료</p>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-3xl font-bold tracking-tight sm:text-4xl">프로젝트 문서</h1>
        {ps?.projects.map((p) => (
          <button
            key={p.name}
            disabled={!p.available}
            title={p.problem ?? undefined}
            onClick={() => setSel(p.name)}
            className={`h-8 rounded-md border px-3 text-sm ${sel === p.name ? "border-foreground/30 bg-background font-medium shadow-sm" : "border-border text-muted-foreground hover:text-foreground"} disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {p.name}
            {!p.available && " · 사용 불가"}
          </button>
        ))}
        <button onClick={loadDocs} title="다시 읽기" aria-label="다시 읽기" className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent">
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>
      {ps?.projects.some((p) => !p.available) && (
        <p className="mt-2 text-xs text-bad">{ps.projects.filter((p) => !p.available).map((p) => `${p.name}: ${p.problem}`).join(" · ")}</p>
      )}
      {err && <p className="mt-4 rounded-lg border border-bad/40 bg-bad/5 p-4 text-sm text-bad">{err}</p>}

      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-label="문서">
          {!docs && !err && (
            <div className="grid place-items-center py-16 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          )}
          {docs && (
            <>
              <p className="text-sm text-muted-foreground">
                Markdown {docs.docs.length}개
                {Object.entries(docs.excluded).length > 0 &&
                  ` · 제외 ${Object.entries(docs.excluded)
                    .map(([k, n]) => `${EXCLUDED[k] ?? k} ${n}`)
                    .join(", ")}`}
              </p>
              {!docs.docs.length && <p className="py-12 text-center text-sm text-muted-foreground">이 폴더에 읽을 수 있는 .md/.markdown 문서가 없어요.</p>}
              <div className="mt-3 grid gap-4 xl:grid-cols-2">
                {docs.docs.map((d) => (
                  <Card key={d.docId} d={d} open={(from, to, title) => setView({ docId: d.docId, from, to, title, entry: null })} />
                ))}
              </div>
            </>
          )}
        </section>
        <aside aria-label="Claude 조회 기록" className="lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <History className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-sm font-medium">Claude가 읽은 줄</h2>
              <span className="ml-auto text-xs text-muted-foreground">MCP read_lines 기록</span>
            </div>
            <ul className="scroll-thin max-h-[70vh] divide-y divide-border overflow-auto">
              {!log && <li className="p-4 text-center text-xs text-muted-foreground">불러오는 중</li>}
              {log && !log.length && (
                <li className="p-4 text-xs leading-relaxed text-muted-foreground">
                  아직 기록이 없어요. Claude Code에서 refind-docs MCP로 문서를 읽으면 언제 어느 문서의 몇 줄을 읽었는지가 여기에 나타나요. 본문과 질문은 기록하지 않아요.
                </li>
              )}
              {log?.map((e) => (
                <LogRow key={e.id} e={e} onOpen={() => setView({ docId: e.docId, from: e.from, to: e.to, title: e.path ?? e.docId, entry: e })} />
              ))}
            </ul>
          </div>
        </aside>
      </div>
      {view && <Lines v={view} onClose={() => setView(null)} />}
    </div>
  );
}

export function LogRow({ e, onOpen }: { e: LogView; onOpen: () => void }) {
  const st = logState(e);
  const tone = st === "same" ? "bg-ok/10 text-ok" : "bg-bad/10 text-bad";
  return (
    <li>
      <button onClick={onOpen} disabled={st === "gone"} className="w-full px-4 py-3 text-left hover:bg-accent disabled:cursor-default disabled:hover:bg-transparent">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{time(e.at)}</span>
          <span className={`rounded px-1.5 py-0.5 font-medium ${tone}`}>{LOG_STATE_TEXT[st].badge}</span>
        </div>
        <div className="mt-1 truncate font-mono text-xs" title={e.path ?? e.docId}>
          {e.path ?? e.docId}
        </div>
        <div className="mt-0.5 font-mono text-xs text-muted-foreground">
          {e.from}–{e.to}줄 · rev {short(e.revision)}
          {st === "changed" && ` → 지금 ${short(e.currentRevision)}`}
          {st === "stale" && ` (그때 ${/^n[0-9a-f]{20}$/.test(e.docId) ? "메모" : "파일"} ${short(e.staleAgainst)})`}
        </div>
      </button>
    </li>
  );
}

function Card({ d, open }: { d: DocCard; open: (from: number, to: number, title: string) => void }) {
  const [more, setMore] = useState(false);
  const toc = more ? d.toc : d.toc.slice(0, 8);
  const at = (line: number, label: string) => open(line, Math.min(d.lineCount, line + 24), `${d.path} · ${label}`);
  return (
    <article className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <BookOpen className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate font-mono" title={d.path}>
          {d.path}
        </span>
        <span className="ml-auto shrink-0 font-mono tabular-nums">
          {d.lineCount}줄 · rev {short(d.revision)}
        </span>
      </div>
      <h3 className="mt-2 font-medium">
        <button onClick={() => open(1, Math.min(d.lineCount, 40), d.path)} className="text-left hover:underline">
          {d.title}
        </button>
      </h3>
      {d.description ? (
        <button onClick={() => at(d.description!.line, "설명")} className="mt-1 block text-left text-sm text-muted-foreground hover:text-foreground">
          {d.description.text}
        </button>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">첫 설명 문단이 없어요.</p>
      )}
      {d.toc.length > 0 && (
        <div className="mt-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ListTree className="h-3.5 w-3.5" /> 목차
          </div>
          <ul className="mt-1 space-y-0.5 text-sm">
            {toc.map((h) => (
              <li key={h.line} style={{ paddingLeft: (h.level - 1) * 12 }}>
                <button onClick={() => at(h.line, h.text)} className="flex w-full gap-2 text-left hover:underline">
                  <span className="w-9 shrink-0 text-right font-mono text-xs leading-5 text-muted-foreground">{h.line}</span>
                  <span className="min-w-0 truncate">{h.text}</span>
                </button>
              </li>
            ))}
          </ul>
          {d.toc.length > 8 && (
            <button onClick={() => setMore((x) => !x)} className="mt-1 pl-11 text-xs text-muted-foreground underline underline-offset-2">
              {more ? "접기" : `${d.toc.length - 8}개 더`}
            </button>
          )}
        </div>
      )}
      <div className="mt-3">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <ListTodo className="h-3.5 w-3.5" /> TODO {d.todos.length}
          {d.done > 0 && <span className="font-normal">· 완료 {d.done}</span>}
        </div>
        {d.todos.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-sm">
            {d.todos.map((t) => (
              <li key={t.line}>
                <button onClick={() => at(t.line, "TODO")} className="flex w-full gap-2 text-left hover:underline">
                  <span className="w-9 shrink-0 text-right font-mono text-xs leading-5 text-muted-foreground">{t.line}</span>
                  <span className="min-w-0 truncate">{t.text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

/**
 * Current lines of a file or note. Next to a logged read, they are only called "what Claude read" when the revision still matches.
 * For a note, ReFind keeps the body of each revision Claude read, so a changed note also shows the exact lines read then.
 */
export function Lines({ v, onClose }: { v: View; onClose: () => void }) {
  const [r, setR] = useState<LinesResponse | null>(null);
  const [err, setErr] = useState("");
  const [then, setThen] = useState<SnapshotLines | null>(null);
  useEffect(() => {
    let live = true;
    setR(null);
    setErr("");
    setThen(null);
    projectsApi.lines(v.docId, v.from, v.to).then(
      (x) => live && setR(x),
      (e) => live && setErr(e.message),
    );
    // what Claude received then: ReFind keeps it for notes only (project file contents are never stored)
    if (v.entry && v.entry.kind === "note" && v.entry.status === "ok")
      notesApi.snapshot(v.docId, v.entry.revision, v.entry.from, v.entry.to).then(
        (x) => live && setThen(x),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [v]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  // decide with the revision actually served now, not the one the log list saw a moment ago
  const st = v.entry ? logState({ ...v.entry, currentRevision: r ? r.revision : v.entry.currentRevision }) : null;
  const read = st ? LOG_STATE_TEXT[st].linesAreRead : false;
  // a changed note whose read body ReFind kept: show what Claude received, then today's lines
  const kept = st === "changed" && then && then.revision === v.entry?.revision ? then : null;
  const isNote = v.entry?.kind === "note" || v.docId.startsWith("n");
  const [both, setBoth] = useState(false);
  const diff = kept && r ? lineDiff(kept.lines, r.lines) : null;
  const changes = diff ? diff.filter((x) => x.kind !== "same").length : 0;
  const banner = kept ? `조회한 뒤 ${isNote ? "메모" : "파일"}가 바뀌었어요. 아래는 Claude가 읽은 당시 줄(ReFind 보관본)과 지금의 같은 범위를 비교한 거예요.` : st ? LOG_STATE_TEXT[st].banner : "";
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-3" onClick={onClose}>
      <div role="dialog" aria-label="원문 줄" className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border border-border bg-background shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span className="min-w-0 flex-1 truncate font-mono text-sm" title={v.title}>
            {v.title}
          </span>
          <button onClick={onClose} aria-label="닫기" className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent">
            <X className="h-4 w-4" />
          </button>
        </div>
        {v.entry && st && (
          <div className={`flex gap-2 border-b px-4 py-2.5 text-sm ${read ? "border-ok/30 bg-ok/5" : "border-bad/30 bg-bad/5 text-bad"}`} data-state={st}>
            {!read && <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />}
            <div>
              <p>{banner}</p>
              <p className="mt-0.5 font-mono text-xs opacity-80">
                조회 {time(v.entry.at)} · {v.entry.from}–{v.entry.to}줄 · 읽은 버전 {short(v.entry.revision)}
                {r && ` · 지금 버전 ${short(r.revision)}`}
              </p>
            </div>
          </div>
        )}
        {diff && !both && (
          <div className="flex min-h-0 flex-1 flex-col" data-block="diff">
            <div className="flex items-center gap-2 px-4 pt-3 text-xs font-medium text-muted-foreground">
              <span className="flex-1">바뀐 부분 · {changes ? `${diff.filter((x) => x.kind === "del").length}줄 빠짐 · ${diff.filter((x) => x.kind === "add").length}줄 생김` : "이 범위의 글자는 같아요 (다른 곳이 바뀌었어요)"}</span>
              <button onClick={() => setBoth(true)} className="rounded px-2 py-1 hover:bg-accent hover:text-foreground">따로 보기</button>
            </div>
            <pre className="scroll-thin m-4 mt-2 flex-1 overflow-auto rounded-md border border-border p-3 font-mono text-xs leading-5">
              {diff.map((x, i) => (
                <div key={i} className={`flex gap-3 ${x.kind === "del" ? "bg-bad/10 text-bad line-through decoration-bad/40" : x.kind === "add" ? "bg-ok/10 text-ok" : ""}`}>
                  <span className="w-8 shrink-0 select-none text-right text-muted-foreground">{x.then ?? ""}</span>
                  <span className="w-8 shrink-0 select-none text-right text-muted-foreground">{x.now ?? ""}</span>
                  <span className="w-3 shrink-0 select-none">{x.kind === "del" ? "−" : x.kind === "add" ? "+" : ""}</span>
                  <span className="whitespace-pre-wrap break-all">{x.text}</span>
                </div>
              ))}
            </pre>
          </div>
        )}
        {kept && (!diff || both) && (
          <div className="flex max-h-[42vh] min-h-0 shrink-0 flex-col" data-block="read">
            <div className="px-4 pt-3 text-xs font-medium text-muted-foreground">
              Claude가 읽은 당시 줄 · {kept.from}–{kept.to}줄 · rev {short(kept.revision)} · 보관본
            </div>
            <LineBox lines={kept.lines} read />
          </div>
        )}
        {err && <p className="m-4 rounded-lg border border-bad/40 bg-bad/5 p-3 text-sm text-bad">{kept ? `지금 메모에서 같은 줄을 읽지 못했어요: ${err}` : err}</p>}
        {!r && !err && (
          <div className="grid place-items-center py-16 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        )}
        {r && (!diff || both) && (
          <>
            <div className="px-4 pt-3 text-xs font-medium text-muted-foreground" data-block="now">
              {read ? "Claude가 읽은 줄" : v.entry?.kind === "note" || v.docId.startsWith("n") ? "지금 메모의 줄" : "지금 파일의 줄"} · {r.from}–{r.to}줄 / {r.lineCount}줄 · rev {short(r.revision)}
              {r.clamped && " · 한 번에 200줄까지"}
            </div>
            <LineBox lines={r.lines} read={read} />
          </>
        )}
      </div>
    </div>
  );
}

function LineBox({ lines, read }: { lines: { n: number; text: string; cut?: true }[]; read: boolean }) {
  return (
    <pre
      className={`scroll-thin m-4 mt-2 flex-1 overflow-auto rounded-md border p-3 font-mono text-xs leading-5 ${read ? "border-border bg-muted/40" : "border-dashed border-bad/40 bg-background text-foreground/70"}`}
    >
      {lines.map((l) => (
        <div key={l.n} className="flex gap-3">
          <span className="w-10 shrink-0 select-none text-right text-muted-foreground">{l.n}</span>
          <span className="whitespace-pre-wrap break-all">
            {l.text}
            {l.cut && <span className="text-muted-foreground"> …(긴 줄 잘림)</span>}
          </span>
        </div>
      ))}
    </pre>
  );
}

function Register({ error }: { error: string | null }) {
  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-8 sm:px-12 sm:pt-12">
      <p className="mb-1 text-sm text-muted-foreground">자료</p>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">프로젝트를 먼저 등록해 주세요</h1>
      {error && <p className="mt-4 rounded-lg border border-bad/40 bg-bad/5 p-3 text-sm text-bad">{error}</p>}
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        ReFind는 직접 등록한 프로젝트 폴더의 <code>.md</code>·<code>.markdown</code> 파일만 읽어요. 홈 폴더 전체나 그 위 폴더, 시스템 폴더는 등록할 수 없고, 웹 화면에서는 폴더를 추가하지
        않아요. 이 PC의 터미널에서 등록해 주세요.
      </p>
      <div className="mt-5 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Terminal className="h-4 w-4" /> 1. 폴더 등록 (web 폴더에서)
        </div>
        <pre className="mt-2 overflow-auto rounded bg-muted/60 p-3 font-mono text-xs">npm run project -- add 이름 /프로젝트/폴더/절대경로</pre>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
          <li>숨김 파일·폴더, 심볼릭 링크, 1 MB 넘는 파일, UTF-8이 아닌 파일은 읽지 않아요.</li>
          <li>이름에 설정·자격 증명·개인 자료로 보이는 말(credential, secret, token, private, personal, config, settings, env, 개인, 비밀, 설정, 일기 …)이 있으면 빼요.</li>
          <li>개인 키나 API 토큰처럼 보이는 내용이 있는 파일도 통째로 빼요.</li>
          <li>파일은 읽기만 하고 내용·권한을 바꾸지 않아요.</li>
        </ul>
      </div>
      <div className="mt-4 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Terminal className="h-4 w-4" /> 2. Claude Code에 MCP 연결 (로컬 stdio)
        </div>
        <pre className="mt-2 overflow-auto rounded bg-muted/60 p-3 font-mono text-xs">{"npm run build\nclaude mcp add refind-docs -- node <web 폴더>/build/server/mcp.js"}</pre>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          도구는 search_docs(검색)와 read_lines(줄 읽기) 두 개예요. Claude가 읽은 언제 어느 문서의 몇 줄을 읽었는지가 이 화면에 나타나고, 본문과 질문은 기록하지 않아요.
        </p>
      </div>
    </div>
  );
}
