import { ChevronRight, File, FileText, Folder, FolderOpen, HardDrive, Image as ImageIcon, Lock, NotebookText, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { FolderFile, FolderView, ItemDetail, NasStatus } from "../../shared/types.ts";
import { api, nasApi } from "../api.ts";
import { fmtDate, Segs } from "./ui.tsx";

const FICON = { pdf: FileText, image: ImageIcon, text: NotebookText, other: File };
const STATE: Record<FolderFile["state"], string> = { indexed: "", pending: "정리 중", unsupported: "정리 전 · 아직 못 읽는 형식", failed: "읽기 실패", missing: "사라짐" };
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`);

/** NAS folders, read in place (Synology File Station layout: tree · list · preview). */
export default function Folders({ status, loc, setLoc, onOpen }: { status: NasStatus | null; loc: { root: string; dir: string } | null; setLoc: (l: { root: string; dir: string }) => void; onOpen: (id: string) => void }) {
  const roots = status?.roots || [];
  const cur = loc && roots.some((r) => r.name === loc.root) ? loc : roots[0] ? { root: roots[0].name, dir: "" } : null;
  const [view, setView] = useState<(FolderView & { tree: string[] }) | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!cur) return;
    nasApi.folder(cur.root, cur.dir).then(
      (v) => {
        setView(v);
        setErr("");
      },
      (e) => setErr(e.message),
    );
  }, [cur?.root, cur?.dir]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  // refresh while indexing runs
  useEffect(() => {
    if (!status?.working) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [status?.working, load]);
  useEffect(() => setSel(null), [cur?.root, cur?.dir]);

  if (!status) return null;
  if (!status.configured)
    return (
      <div className="mx-auto max-w-xl p-10 text-sm text-muted-foreground">
        <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">폴더</h1>
        <p className="mt-3">아직 연결한 NAS 폴더가 없어요. 서버 설정(web/.env.local)의 <code className="rounded bg-muted px-1">NAS_ROOTS</code>에 폴더를 적으면 여기에 보여요. 원본은 옮기거나 고치지 않고 읽기만 해요.</p>
      </div>
    );
  if (!cur) return null;
  const rs = roots.find((r) => r.name === cur.root)!;
  const crumbs = cur.dir ? cur.dir.split("/") : [];

  return (
    <div className="flex h-full min-h-0">
      <nav className="scroll-thin hidden w-60 shrink-0 overflow-auto border-r border-border bg-background p-2 lg:block" aria-label="폴더 트리">
        {roots.map((r) => (
          <div key={r.name}>
            <TreeBtn on={cur.root === r.name && !cur.dir} depth={0} label={r.name} icon={<HardDrive className="h-4 w-4 text-muted-foreground" />} onClick={() => setLoc({ root: r.name, dir: "" })} extra={!r.online ? <span className="text-xs text-bad">끊김</span> : null} />
            {cur.root === r.name &&
              (view?.tree || [])
                .filter((d) => {
                  // top-level folders, plus the children of every folder on the open path
                  const parent = d.split("/").slice(0, -1).join("/");
                  return !parent || cur.dir === parent || cur.dir.startsWith(parent + "/");
                })
                .map((d) => {
                  const open = cur.dir === d || cur.dir.startsWith(d + "/");
                  const I = open ? FolderOpen : Folder;
                  return <TreeBtn key={d} on={cur.dir === d} depth={d.split("/").length} label={d.split("/").pop()!} icon={<I className="h-4 w-4 text-muted-foreground" />} onClick={() => setLoc({ root: r.name, dir: d })} />;
                })}
          </div>
        ))}
      </nav>

      <section className="flex min-w-0 flex-1 flex-col bg-background">
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-3 text-sm">
          <nav className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden" aria-label="경로">
            <button onClick={() => setLoc({ root: cur.root, dir: "" })} className={`shrink-0 truncate rounded px-1.5 py-1 ${crumbs.length ? "text-muted-foreground hover:bg-accent" : "font-medium"}`}>
              NAS · {cur.root}
            </button>
            {crumbs.map((c, i) => (
              <span key={i} className="flex min-w-0 items-center">
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <button onClick={() => setLoc({ root: cur.root, dir: crumbs.slice(0, i + 1).join("/") })} className={`truncate rounded px-1.5 py-1 ${i === crumbs.length - 1 ? "font-medium" : "text-muted-foreground hover:bg-accent"}`}>
                  {c}
                </button>
              </span>
            ))}
          </nav>
          <span className="hidden shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground sm:inline-flex" title="원본을 옮기거나 고치거나 지우지 않아요">
            <Lock className="h-3 w-3" />
            읽기 전용
          </span>
          <button onClick={() => nasApi.scan().then(load)} title="지금 다시 읽기" aria-label="지금 다시 읽기" className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent">
            <RefreshCw className={`h-4 w-4 ${status.working ? "animate-spin" : ""}`} />
          </button>
        </div>
        {!rs.online && (
          <p className="border-b border-border bg-bad/5 px-4 py-2 text-xs text-bad" title={rs.error || ""}>
            NAS 연결이 끊겼어요. 목록과 읽어 둔 글자는 그대로 있고, 원본만 열 수 없어요. 다시 연결되면 자동으로 이어져요.
          </p>
        )}
        {err && <p className="p-4 text-sm text-bad">{err}</p>}
        <div className="grid h-9 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border px-4 text-xs text-muted-foreground sm:grid-cols-[minmax(0,1fr)_150px_84px_72px]">
          <span>이름</span>
          <span className="hidden sm:block">상태</span>
          <span className="hidden sm:block">수정한 날</span>
          <span className="text-right">크기</span>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-auto">
          {view?.dirs.map((d) => (
            <button key={d.path} onClick={() => setLoc({ root: cur.root, dir: d.path })} className="grid h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 text-left text-sm hover:bg-accent/60 sm:grid-cols-[minmax(0,1fr)_150px_84px_72px]">
              <span className="flex min-w-0 items-center gap-2.5">
                <Folder className="h-4 w-4 shrink-0 fill-sky-500/70 text-sky-600" />
                <span className="truncate">{d.name}</span>
              </span>
              <span className="hidden sm:block" />
              <span className="hidden sm:block" />
              <span className="text-right text-xs text-muted-foreground">{d.count}개</span>
            </button>
          ))}
          {view?.files.map((f) => {
            const I = FICON[f.kind];
            const st = STATE[f.state];
            return (
              <button
                key={f.id}
                onClick={() => (innerWidth < 1280 ? onOpen(f.id) : setSel(f.id))}
                onDoubleClick={() => onOpen(f.id)}
                className={`grid h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 text-left text-sm sm:grid-cols-[minmax(0,1fr)_150px_84px_72px] ${sel === f.id ? "bg-accent" : "hover:bg-accent/60"}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <I className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className={`truncate ${f.state === "missing" ? "text-muted-foreground line-through" : ""}`}>{f.name}</span>
                </span>
                <span className={`hidden truncate text-xs sm:block ${f.state === "failed" || f.state === "missing" ? "text-bad" : "text-muted-foreground"}`}>
                  {st || (f.textLen ? `글자 ${f.textLen.toLocaleString()}자` : "글자 없음")}
                </span>
                <span className="hidden text-xs text-muted-foreground sm:block">{fmtDate(f.mtime)}</span>
                <span className="text-right text-xs tabular-nums text-muted-foreground">{size(f.size)}</span>
              </button>
            );
          })}
          {view && !view.dirs.length && !view.files.length && <p className="p-10 text-center text-sm text-muted-foreground">빈 폴더예요</p>}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-3 border-t border-border px-4 text-xs text-muted-foreground">
          <span>
            폴더 {view?.dirs.length ?? 0}개 · 파일 {view?.files.length ?? 0}개
          </span>
          <span className="ml-auto hidden sm:inline">
            읽음 {(rs.indexed + (rs.waiting ?? 0)).toLocaleString()} / {rs.files.toLocaleString()}
            {rs.waiting ? ` · ${rs.waiting.toLocaleString()}개는 Karakeep에 다시 올리는 중` : ""}
            {rs.lastScan ? ` · ${new Date(rs.lastScan).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} 확인` : ""}
          </span>
        </div>
      </section>

      <aside className="scroll-thin hidden w-80 shrink-0 overflow-auto border-l border-border bg-background xl:block">
        {sel ? <Preview id={sel} onOpen={onOpen} /> : <p className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground">파일을 고르면 미리보기와 읽어 둔 글자가 보여요</p>}
      </aside>
    </div>
  );
}

function TreeBtn({ on, depth, label, icon, onClick, extra }: { on: boolean; depth: number; label: string; icon: React.ReactNode; onClick: () => void; extra?: React.ReactNode }) {
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm ${on ? "bg-accent font-medium" : "text-foreground/80 hover:bg-accent"}`} style={{ paddingLeft: 8 + depth * 14 }}>
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {extra}
    </button>
  );
}

function Preview({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const [d, setD] = useState<ItemDetail | null>(null);
  useEffect(() => {
    setD(null);
    api.item(id, "").then(setD, () => {});
  }, [id]);
  if (!d) return <p className="p-6 text-sm text-muted-foreground">불러오는 중…</p>;
  return (
    <div className="p-4">
      {d.thumb && d.where.state === "ok" ? (
        <img src={d.thumb} alt="" className="aspect-[4/3] w-full rounded-lg border border-border object-cover object-top" />
      ) : (
        <div className="grid aspect-[4/3] w-full place-items-center rounded-lg border border-border bg-muted text-muted-foreground">
          <File className="h-8 w-8" />
        </div>
      )}
      <h3 className="mt-4 break-all font-semibold leading-snug">{d.title}</h3>
      <p className="mt-1 break-all text-xs text-muted-foreground">{d.where.detail}</p>
      {d.text ? (
        <p className="mt-3 line-clamp-[10] whitespace-pre-line text-sm leading-6 text-muted-foreground">
          <Segs segs={[{ t: d.text.slice(0, 800), hit: false }]} />
        </p>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{d.processing ? "글자를 읽는 중이에요" : "읽어 둔 글자가 없어요"}</p>
      )}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={() => onOpen(d.id)} className="h-9 rounded-md border border-border text-sm hover:bg-accent">
          자세히
        </button>
        {d.original && d.where.state === "ok" ? (
          <a href={d.original} target="_blank" rel="noreferrer" className="grid h-9 place-items-center rounded-md bg-primary text-sm font-medium text-primary-foreground">
            원본 열기
          </a>
        ) : (
          <span className="grid h-9 place-items-center rounded-md bg-muted text-xs text-muted-foreground">원본 열 수 없음</span>
        )}
      </div>
    </div>
  );
}
