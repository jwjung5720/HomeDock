// Earlier versions of a memo (kept in notes.db: one per sitting, and before a big cut or a restore).
// Pick one to see what going back would change, then restore it; the restore itself can be undone.
import { History, Loader2, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bodyDiff } from "../../shared/lineDiff.ts";
import { noteTitle, type NoteVersionInfo } from "../../shared/notes.ts";
import { notesApi } from "../api.ts";
import { ago, syncs } from "../notesClient.ts";
import { toast } from "./Toast.tsx";

const REASON: Record<NoteVersionInfo["reason"], string> = {
  time: "그 전에 쓰던 상태",
  cut: "한꺼번에 많이 지우기 전",
  restore: "되돌리기 전",
  replace: "닫힌 탭의 글로 바꾸기 전",
};

/** what the note is on screen now (the draft, so the last second of typing counts) */
const live = (id: string) => syncs.peek(id)?.state.draft ?? null;

/** go back to version `vid`; returns the version that holds what was replaced (to undo) and whether it applied directly */
async function restore(id: string, vid: number): Promise<{ undo: number | null; applied: boolean }> {
  const s = syncs.get(id);
  await s.flush(); // what is still being typed is saved first, so it is the thing kept (and the base of the restore)
  const note = s.state.note;
  if (s.state.status !== "saved" || !note) throw new Error("메모를 먼저 저장해야 되돌릴 수 있어요");
  const gen = s.editGeneration;
  try {
    const r = await notesApi.restoreVersion(id, vid, note.version);
    const applied = s.adopt(r.note, gen);
    return { undo: r.undo, applied };
  } catch (e) {
    void s.refresh(); // changed elsewhere: show that version instead of a stale one
    throw e;
  }
}

export default function NoteHistory({ id, onClose }: { id: string; onClose: () => void }) {
  const [list, setList] = useState<NoteVersionInfo[] | null>(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState<number | null>(null);
  const [text, setText] = useState<{ id: number; title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const now = Date.now();

  useEffect(() => {
    notesApi.versions(id).then(
      (r) => {
        setList(r.versions);
        if (r.versions[0]) setPick(r.versions[0].id);
      },
      (e) => setErr((e as Error).message),
    );
  }, [id]);
  useEffect(() => {
    if (pick === null) return;
    let on = true;
    setText(null);
    notesApi.version(id, pick).then((v) => on && setText(v), (e) => on && setErr((e as Error).message));
    return () => {
      on = false;
    };
  }, [id, pick]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const modals = Array.from(document.querySelectorAll('[aria-modal="true"]'));
      if (modals.length && modals[modals.length - 1] !== box.current) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab" && box.current) {
        const focusable = Array.from(box.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    addEventListener("keydown", k, true);
    box.current?.querySelector<HTMLElement>("[data-pick]")?.focus();
    return () => removeEventListener("keydown", k, true);
  }, [onClose, list]);

  const cur = live(id);
  // from today's note to the picked version: red lines would go, green lines would come back
  const diff = useMemo(() => (text && cur && text.id === pick ? bodyDiff(cur.body, text.body) : null), [text, cur?.body, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const gone = diff?.filter((x) => x.kind === "del").length ?? 0;
  const back = diff?.filter((x) => x.kind === "add").length ?? 0;
  const titleChanged = !!text && !!cur && text.title !== cur.title;
  const same = !!text && !!cur && !titleChanged && text.body === cur.body;
  const picked = list?.find((v) => v.id === pick);

  const go = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      const { undo, applied } = await restore(id, picked.id);
      const when = ago(picked.at);
      onClose();
      if (!applied) {
        toast("되돌리는 동안 새로 쓴 글이 있어 충돌 화면에서 고를 수 있어요");
      } else {
        toast(`${when} 버전으로 되돌렸어요`, undo === null ? undefined : {
          label: "실행 취소",
          run: async () => {
            try {
              const undone = await restore(id, undo);
              toast(undone.applied ? "되돌리기 전으로 돌아왔어요" : "실행 취소하는 동안 새로 쓴 글이 있어 충돌 화면에서 고를 수 있어요");
            } catch (e) {
              toast(`돌아가지 못했어요: ${(e as Error).message}`);
            }
          },
        });
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // on the page body: the editor pane is its own stacking layer, and the dock would cover a dialog left inside it
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-3" onClick={onClose}>
      <div ref={box} role="dialog" aria-modal="true" aria-label="이전 버전" onClick={(e) => e.stopPropagation()}
        className="flex h-[min(85vh,760px)] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-background text-foreground shadow-xl">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <History className="h-4 w-4 text-muted-foreground" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">이전 버전 · {noteTitle(cur?.title ?? "")}</h2>
          <button onClick={onClose} aria-label="닫기" className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent">
            <X className="h-4 w-4" />
          </button>
        </div>
        {err && <p role="alert" className="mx-4 mt-3 rounded-md border border-bad/40 bg-bad/5 px-3 py-2 text-sm text-bad">{err}</p>}
        {!list && !err && <div className="grid flex-1 place-items-center text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>}
        {list?.length === 0 && (
          <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
            <div className="max-w-sm space-y-2">
              <p className="text-foreground">아직 보관된 이전 버전이 없어요.</p>
              <p>쓰다가 10분 넘게 쉬고 다시 고치면 그 전 상태를, 한꺼번에 많이 지우면 지우기 전 상태를 이 PC의 메모 파일에 남겨요. 메모마다 최근 30개까지.</p>
            </div>
          </div>
        )}
        {list && list.length > 0 && (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <ul aria-label="버전 목록" className="scroll-thin max-h-48 shrink-0 overflow-auto border-b border-border p-2 md:max-h-none md:w-64 md:border-b-0 md:border-r">
              {list.map((v) => (
                <li key={v.id}>
                  <button data-pick={v.id === pick ? "" : undefined} aria-current={v.id === pick} onClick={() => setPick(v.id)}
                    className={`w-full rounded-md px-3 py-2 text-left hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${v.id === pick ? "bg-accent" : ""}`}>
                    <span className="block text-sm font-medium">{ago(v.at, now)}</span>
                    <span className="block text-xs text-muted-foreground">{REASON[v.reason]} · {v.lines}줄</span>
                    {v.title !== (cur?.title ?? "") && <span className="block truncate text-xs text-muted-foreground">제목: {noteTitle(v.title)}</span>}
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 text-xs text-muted-foreground">
                {!text ? <span>불러오는 중…</span> : same ? <span>지금 메모와 같아요</span> : (
                  <>
                    <span>되돌리면</span>
                    {gone > 0 && <span className="text-bad">{gone}줄 빠짐</span>}
                    {back > 0 && <span className="text-ok">{back}줄 돌아옴</span>}
                    {titleChanged && <span>제목 ‘{noteTitle(text.title)}’</span>}
                    {!diff && <span>(바뀐 곳이 너무 많아 줄 비교는 생략)</span>}
                  </>
                )}
                <span className="ml-auto">프로젝트는 그대로</span>
              </div>
              <pre data-block="version-diff" className="scroll-thin min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-5">
                {text && diff && diff.map((x, i) =>
                  x.kind === "skip" ? (
                    <div key={i} className="my-1 select-none text-center text-muted-foreground">⋯ 같은 줄 {x.count}개 ⋯</div>
                  ) : (
                    <div key={i} className={`flex gap-3 ${x.kind === "del" ? "bg-bad/10 text-bad line-through decoration-bad/40" : x.kind === "add" ? "bg-ok/10 text-ok" : ""}`}>
                      <span className="w-8 shrink-0 select-none text-right text-muted-foreground">{x.kind === "del" ? "" : x.now}</span>
                      <span className="w-3 shrink-0 select-none">{x.kind === "del" ? "−" : x.kind === "add" ? "+" : ""}</span>
                      <span className="whitespace-pre-wrap break-all">{x.text || " "}</span>
                    </div>
                  ),
                )}
                {text && !diff && <span className="whitespace-pre-wrap break-all">{text.body}</span>}
              </pre>
              <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
                <p className="mr-auto text-xs text-muted-foreground">지금 내용도 버전으로 남겨서, 되돌린 뒤에도 다시 돌아올 수 있어요.</p>
                <button disabled={!text} onClick={() => text && void navigator.clipboard.writeText(text.body).then(() => toast("이 버전의 본문을 복사했어요"))}
                  className="h-9 rounded-md border border-border px-3 text-sm hover:bg-accent disabled:opacity-50">본문 복사</button>
                <button disabled={!text || same || busy} onClick={() => void go()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}이 버전으로 되돌리기
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
