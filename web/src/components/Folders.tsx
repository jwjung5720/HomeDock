import { ChevronRight, File, FileText, Folder, FolderOpen, HardDrive, Image as ImageIcon, NotebookText, RefreshCw, Search, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FolderFile, FolderView, Item, NasStatus } from "../../shared/types.ts";
import { nasApi } from "../api.ts";
import { fmtDate, LoadFailed } from "./ui.tsx";

import { ResultRow } from "./ResultCard.tsx";

const FICON = { pdf: FileText, image: ImageIcon, text: NotebookText, other: File };
const STATE: Record<FolderFile["state"], string> = { indexed: "", pending: "정리 중", unsupported: "정리 전 · 아직 못 읽는 형식", failed: "읽기 실패", missing: "사라짐" };
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`);

/** NAS folders, read in place (tree and file list). */
export default function Folders({ status, statusError, refreshStatus, loc, setLoc, onOpen }: { status: NasStatus | null; statusError: string; refreshStatus: () => void; loc: { root: string; dir: string } | null; setLoc: (l: { root: string; dir: string }) => void; onOpen: (id: string, match?: { query: string; page: number | null }) => void }) {
  const roots = status?.roots || [];
  const cur = loc && roots.some((r) => r.name === loc.root) ? loc : roots[0] ? { root: roots[0].name, dir: "" } : null;
  const [view, setView] = useState<(FolderView & { tree: string[]; writable?: boolean }) | null>(null);
  const [err, setErr] = useState("");
  const [scanError, setScanError] = useState("");
  const [startingScan, setStartingScan] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [uploadMessage, setUploadMessage] = useState("");
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [uploadRevision, setUploadRevision] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const [filter, setFilter] = useState("");
  const request = useRef(0);
  const wasScanning = useRef(false);
  const [scope, setScope] = useState<"folder" | "nas">("folder");
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ query: string; items: Item[]; more: boolean; error?: string } | null>(null);
  useEffect(() => {
    if (!query || scope !== "nas") return;
    const controller = new AbortController();
    nasApi.search(query, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ query, ...data }); },
      (error) => { if (!controller.signal.aborted) setResult({ query, items: [], more: false, error: error.message }); },
    );
    return () => controller.abort();
  }, [query, scope, attempt]);

  const load = useCallback(() => {
    if (!cur) return;
    const pending = ++request.current;
    nasApi.folder(cur.root, cur.dir).then(
      (v) => {
        if (pending !== request.current) return;
        setView(v);
        setErr("");
      },
      (e) => { if (pending === request.current) setErr(e.message); },
    );
  }, [cur?.root, cur?.dir]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setErr(""); load(); }, [load, uploadRevision]);
  const scanning = !!status?.working;
  useEffect(() => {
    const finished = wasScanning.current && !scanning;
    wasScanning.current = scanning;
    if (finished) load();
    if (!scanning) return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [scanning, load]);
  const lastScan = status?.roots.find((root) => root.name === cur?.root)?.lastScan;
  useEffect(() => { if (lastScan) load(); }, [lastScan, load]);
  const scan = async () => {
    if (startingScan || status?.working) return;
    setScanError("");
    setStartingScan(true);
    try {
      await nasApi.scan();
      refreshStatus();
    } catch (error) {
      setScanError((error as Error).message);
    } finally {
      setStartingScan(false);
    }
  };
  useEffect(() => { setFilter(""); setScope("folder"); setQuery(""); }, [cur?.root, cur?.dir]);

  if (!status && statusError) return <LoadFailed className="m-8" what="NAS 연결 상태를" err={statusError} onRetry={refreshStatus}/>;
  if (!status) return <p role="status" className="p-8 text-sm text-muted-foreground">NAS 연결을 확인하는 중…</p>;
  if (!status.configured)
    return (
      <div className="mx-auto max-w-xl p-10 text-sm text-muted-foreground">
        <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">NAS</h1>
        <p className="mt-3">아직 연결한 NAS 폴더가 없어요. 서버 설정(web/.env.local)의 <code className="rounded bg-muted px-1">NAS_ROOTS</code>에 폴더를 적으면 여기에 보여요. 원본은 옮기거나 고치지 않고 읽기만 해요.</p>
      </div>
    );
  if (!cur) return null;
  const rs = roots.find((r) => r.name === cur.root)!;
  const crumbs = cur.dir ? cur.dir.split("/") : [];
  const folder = view?.root === cur.root && view.dir === cur.dir ? view : null;
  const nameQuery = (scope === "folder" ? filter.trim() : "").normalize("NFC").toLowerCase();
  const matchesName = (name: string) => name.normalize("NFC").toLowerCase().includes(nameQuery);
  const dirs = folder?.dirs.filter((dir) => matchesName(dir.name)) ?? [];
  const files = folder?.files.filter((file) => matchesName(file.name)) ?? [];
  const noteCopies = folder?.noteCopies?.filter(matchesName) ?? [];
  const folderLabel = [cur.root, ...crumbs].join(" / ");
  const canUpload = rs.online && folder?.writable === true && scope === "folder" && !uploadProgress;
  const uploadFiles = async (selected: File[]) => {
    if (!canUpload || uploading.current || !selected.length) return;
    uploading.current = true;
    setUploadMessage("");
    setUploadErrors([]);
    let saved = 0;
    const failures: string[] = [];
    try {
      for (const [index, file] of selected.entries()) {
        setUploadProgress(`${folderLabel} · ${index + 1}/${selected.length} 올리는 중…`);
        try {
          await nasApi.upload(cur.root, cur.dir, file);
          saved++;
        } catch (error) {
          failures.push(`${file.name} · ${(error as Error).message}`);
        }
      }
      if (saved) {
        setUploadMessage(`${folderLabel}에 ${saved}개 저장했어요. 목록에 새 파일을 반영하는 중이에요.`);
        refreshStatus();
        setUploadRevision((revision) => revision + 1);
      }
      setUploadErrors(failures);
    } finally {
      uploading.current = false;
      setUploadProgress("");
    }
  };

  return (
    <div className="folders flex h-full min-h-0" aria-label="NAS 파일 탐색기">
      <nav className="folder-tree scroll-thin hidden w-60 shrink-0 overflow-auto border-r border-border bg-background p-2 lg:block" aria-label="폴더 트리">
        {roots.map((r) => (
          <div key={r.name}>
            <TreeBtn on={cur.root === r.name && !cur.dir} depth={0} label={r.name} icon={<HardDrive className="h-4 w-4 text-muted-foreground" />} onClick={() => setLoc({ root: r.name, dir: "" })} extra={!r.online ? <span className="text-xs text-bad">끊김</span> : null} />
            {cur.root === r.name &&
              (folder?.tree || [])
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

      <section className="folder-main relative flex min-w-0 flex-1 flex-col bg-background"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = canUpload ? "copy" : "none";
          setDraggingFiles(canUpload);
        }}
        onDragLeave={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node) || !event.currentTarget.contains(next)) setDraggingFiles(false);
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDraggingFiles(false);
          if (!canUpload) return;
          if (Array.from(event.dataTransfer.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
            setUploadMessage("");
            setUploadErrors(["폴더를 열고 그 안의 파일을 선택해 올려 주세요."]);
            return;
          }
          void uploadFiles(Array.from(event.dataTransfer.files));
        }}>
        {draggingFiles && <div className="pointer-events-none absolute inset-2 z-20 grid place-content-center gap-2 rounded-lg border-2 border-dashed border-primary bg-background/95 px-5 text-center">
          <Upload className="mx-auto h-7 w-7 text-primary" aria-hidden="true" />
          <p className="font-semibold">이 폴더에 파일 놓기</p>
          <p className="break-all text-sm text-muted-foreground">{folderLabel}</p>
        </div>}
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
          <input type="file" multiple hidden ref={fileInput} onChange={(event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void uploadFiles(selected);
          }} />
          {folder?.writable === false ?
            <span className="shrink-0 px-2 text-xs text-muted-foreground">{folder.noteCopies ? "메모 사본" : "읽기 전용 폴더"}</span> :
            <button type="button" className="rf-chip-btn flex shrink-0 items-center gap-1.5" disabled={!canUpload}
              title="현재 NAS 폴더에 새 파일 추가" onClick={() => fileInput.current?.click()}>
              <Upload size={14} aria-hidden="true" />파일 넣기
            </button>}
          <button onClick={() => void scan()} disabled={startingScan || !!status.working} title="지금 다시 읽기" aria-label="지금 다시 읽기" className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent">
            <RefreshCw className={`h-4 w-4 ${startingScan || status.working ? "animate-spin" : ""}`} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          {roots.length > 1 && <select value={cur.root} aria-label="NAS 저장소 선택" className="rf-chip-btn lg:hidden" onChange={(event) => setLoc({root: event.target.value, dir: ""})}>
            {roots.map((root) => <option key={root.name}>{root.name}</option>)}
          </select>}
          <form className="flex min-w-0 flex-wrap items-center gap-2" role="search" aria-label="NAS 검색" onSubmit={(event) => {
            event.preventDefault();
            if (scope !== "nas") return;
            const text = filter.trim();
            setResult(null);
            setQuery(text);
            if (text) setAttempt((n) => n + 1);
          }}>
            <select aria-label="NAS 검색 범위" className="rf-chip-btn" value={scope} onChange={(event) => {
              setScope(event.target.value === "nas" ? "nas" : "folder");
              setFilter(""); setQuery(""); setResult(null);
            }}><option value="folder">현재 폴더 이름</option><option value="nas">전체 NAS 본문</option></select>
            <label className="flex min-w-0 items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm text-muted-foreground">
              <Search size={15} aria-hidden="true"/>
              <input type="search" className="min-w-0 bg-transparent text-foreground" value={filter} maxLength={300} onChange={(event) => {
                setFilter(event.target.value);
                if (!event.target.value) setQuery("");
              }} onKeyDown={(event) => { if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault(); }}
                aria-label={scope === "folder" ? "현재 NAS 폴더 이름 검색" : "전체 NAS 파일명과 본문 검색"}
                placeholder={scope === "folder" ? "파일·폴더 이름" : "파일명 또는 본문"}/>
            </label>
            {scope === "nas" && <button type="submit" className="rf-chip-btn">검색</button>}
          </form>
        </div>
        {!rs.online && (
          <p className="border-b border-border bg-bad/5 px-4 py-2 text-xs text-bad" title={rs.error || ""}>
            NAS 연결이 끊겼어요. 목록과 읽어 둔 글자는 그대로 있고, 원본만 열 수 없어요. 다시 연결되면 자동으로 이어져요.
          </p>
        )}
        {statusError && <LoadFailed className="m-3" what="NAS 연결 상태를" err={statusError} onRetry={refreshStatus}/>}
        {scanError && <LoadFailed className="m-3" what="NAS 새로고침을" err={scanError} onRetry={() => void scan()}/>}
        {err && <LoadFailed className="m-3" what="폴더를" err={err} onRetry={load}/>}
        {(uploadProgress || uploadMessage) && <p role="status" className="border-b border-border px-4 py-2 text-xs">{uploadProgress || uploadMessage}</p>}
        {!!uploadErrors.length && <ul role="alert" className="max-h-28 overflow-auto border-b border-border px-4 py-2 text-xs text-bad">
          {uploadErrors.map((error, index) => <li key={index}>{error}</li>)}
        </ul>}

        {query && scope === "nas" ? <div className="scroll-thin min-h-0 flex-1 overflow-auto p-4" aria-label="전체 NAS 검색 결과">
          <h2 className="mb-3 text-sm font-semibold">“{query}” · 전체 NAS</h2>
          {result?.query !== query && <p role="status" className="text-sm text-muted-foreground">검색 중…</p>}
          {result?.query === query && <>
            {result.error && <LoadFailed what="NAS 검색 결과를" err={result.error} onRetry={() => { setResult(null); setAttempt((n) => n + 1); }}/>}
            {!result.error && !result.items.length && <p className="text-sm text-muted-foreground">색인된 NAS 자료에서 일치하는 파일이 없어요.</p>}
            {result.items.map((item) => <ResultRow key={item.id} item={item} tell={item.where.detail} page={item.passage?.page}
              onOpen={() => onOpen(item.id, { query, page: item.passage?.page ?? null })}/>)}
            {result.more && <p className="mt-3 text-sm text-muted-foreground">관련 자료 100개를 표시했어요. 더 구체적인 단어로 좁혀 보세요.</p>}
          </>}
        </div> : <>
        <div className="grid h-9 shrink-0 folder-cols items-center gap-4 border-b border-border px-4 text-xs text-muted-foreground">
          <span>이름</span>
          <span className="folder-wide">상태</span>
          <span className="folder-wide">수정한 날</span>
          <span className="text-right">크기</span>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-auto">
          {dirs.map((d) => (
            <button key={d.path} onClick={() => setLoc({ root: cur.root, dir: d.path })} className="grid h-11 w-full folder-cols items-center gap-4 px-4 text-left text-sm hover:bg-accent/60">
              <span className="flex min-w-0 items-center gap-2.5">
                <Folder className="h-4 w-4 shrink-0 fill-sky-500/70 text-sky-600" />
                <span className="truncate">{d.name}</span>
              </span>
              <span className="folder-wide" />
              <span className="folder-wide" />
              <span className="text-right text-xs text-muted-foreground">{d.count !== undefined ? `${d.count}개` : ""}</span>
            </button>
          ))}
          {files.map((f) => {
            const I = FICON[f.kind];
            const st = STATE[f.state];
            return (
              <button
                key={f.id}
                onClick={() => onOpen(f.id)}
                className="grid h-11 w-full folder-cols items-center gap-4 px-4 text-left text-sm hover:bg-accent/60"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <I className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className={`truncate ${f.state === "missing" ? "text-muted-foreground line-through" : ""}`}>{f.name}</span>
                </span>
                <span className={`folder-wide truncate text-xs ${f.state === "failed" || f.state === "missing" ? "text-bad" : "text-muted-foreground"}`}>
                  {st || (f.textLen ? `글자 ${f.textLen.toLocaleString()}자` : "글자 없음")}
                </span>
                <span className="folder-wide text-xs text-muted-foreground">{fmtDate(f.mtime)}</span>
                <span className="text-right text-xs tabular-nums text-muted-foreground">{size(f.size)}</span>
              </button>
            );
          })}
          {noteCopies.map((name) => (
            <a key={name} href={"/api/nas/note-copy?" + new URLSearchParams({ root: cur.root, name })}
              target="_blank" rel="noopener noreferrer" aria-label={name} title="저장한 메모 사본 열기"
              className="grid h-11 w-full folder-cols items-center gap-4 px-4 text-sm hover:bg-accent/60">
              <span className="flex min-w-0 items-center gap-2.5"><NotebookText className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{name}</span></span>
              <span className="folder-wide text-xs text-muted-foreground">메모 사본</span><span className="folder-wide" /><span />
            </a>
          ))}
          {!folder && !err && <p role="status" className="p-10 text-center text-sm text-muted-foreground">폴더를 불러오는 중…</p>}
          {folder && !dirs.length && !files.length && !noteCopies.length && <p className="p-10 text-center text-sm text-muted-foreground">{nameQuery ? "이름이 일치하는 파일이나 폴더가 없어요." : "빈 폴더예요"}</p>}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-3 border-t border-border px-4 text-xs text-muted-foreground">
          <span>
            폴더 {dirs.length}개 · 파일 {files.length + noteCopies.length}개
          </span>
          <span className="ml-auto hidden sm:inline">
            읽음 {(rs.indexed + (rs.waiting ?? 0)).toLocaleString()} / {rs.files.toLocaleString()}
            {rs.waiting ? ` · ${rs.waiting.toLocaleString()}개는 Karakeep에 다시 올리는 중` : ""}
            {rs.lastScan ? ` · ${new Date(rs.lastScan).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} 확인` : ""}
          </span>
        </div>
        </>}
      </section>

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
