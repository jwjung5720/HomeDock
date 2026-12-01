import { Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, captureText } from "../api.ts";
import type { Job } from "../../shared/types.ts";

const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
/** Capture into the existing library without leaving the current workspace. */
export default function AddDialog({ onClose, onAdded, selectedText }: { onClose: () => void; onAdded: (jobs:Job[]) => void; selectedText?:string }) {
  const [url, setUrl] = useState("");
  const [text,setText] = useState(selectedText??"");
  const [textMode,setTextMode] = useState(!!selectedText);
  const [comment,setComment] = useState("");
  const [over, setOver] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const popup = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    popup.current?.showModal();
    urlRef.current?.focus();
  }, []);

  async function files(list: File[]) {
    if (pending.current || !list.length) return;
    pending.current = true;
    setErr("");
    setBusy(true);
    const errs: string[] = [];
    const accepted:Job[] = [];
    try {
      for (const file of list) {
        try {
          if(file.size>50*1024*1024)throw new Error("50 MB 이하 파일을 골라 주세요");
          const job = await api.addFile(file,requestId(),comment);
          if (job.state === "failed") throw new Error(job.step);
          accepted.push(job);
        } catch (e) {
          errs.push(`${file.name}: ${(e as Error).message}`);
        }
      }
      if (accepted.length) onAdded(accepted);
      if (errs.length) setErr(errs.join("\n"));
      else onClose();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function link() {
    if (pending.current || !(textMode ? text.trim() : url.trim())) return;
    pending.current = true;
    setErr("");
    setBusy(true);
    try {
      const job = textMode ? await captureText(text,"",requestId(),comment) : await api.addUrl(url,requestId(),comment);
      if (job.state === "failed" && !job.bookmarkId) throw new Error(job.step);
      onAdded([job]);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog ref={popup} aria-label="자료 넣기" className="m-auto w-[calc(100%-32px)] max-w-md rounded-lg border border-border bg-card text-foreground shadow-2xl backdrop:bg-black/40"
      onCancel={(event) => { event.preventDefault(); if (!pending.current) onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
      onClick={(event) => { if (event.target === event.currentTarget && !pending.current) onClose(); }}>
      <div className="p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">자료 넣기</h2>
          <button disabled={busy} onClick={onClose} className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent" aria-label="닫기">
            <X className="h-4 w-4" />
          </button>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (e.dataTransfer.files.length) void files(Array.from(e.dataTransfer.files));
          }}
          className={`mt-4 grid w-full place-items-center gap-2 rounded-lg border-2 border-dashed px-4 py-10 text-center text-sm text-muted-foreground ${over ? "border-foreground bg-accent" : "border-border"}`}
        >
          <Upload className="h-6 w-6" />
          <span>파일이나 스크린샷을 끌어다 놓거나 눌러서 고르세요</span>
          <span className="text-xs">이미지 · PDF · TXT · MD · 파일당 50 MB</span>
        </button>
        <input ref={fileRef} type="file" multiple hidden accept="image/*,application/pdf,.txt,.md,.markdown" onChange={(e) => { const chosen = Array.from(e.target.files ?? []); e.target.value = ""; void files(chosen); }} />
        <div className="mt-3 flex gap-2">
          <button className="rf-chip-btn" aria-pressed={!textMode} onClick={()=>setTextMode(false)}>링크</button>
          <button className="rf-chip-btn" aria-pressed={textMode} onClick={()=>setTextMode(true)}>텍스트</button>
        </div>
        <input aria-label="저장 이유" value={comment} maxLength={120} onChange={e=>setComment(e.target.value)} placeholder="왜 저장하나요? (선택)" className="mt-2 w-full rounded border border-border bg-background px-3 py-2 text-sm"/>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void link();
          }}
        >
          {textMode ? <textarea aria-label="저장할 텍스트" value={text} onChange={e=>setText(e.target.value)} maxLength={50000}
            className="min-h-24 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm" placeholder="저장할 글을 붙여넣으세요" /> : <input
            ref={urlRef}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.nativeEvent.isComposing && e.preventDefault()}
            aria-label="저장할 링크"
            placeholder="또는 링크 붙여넣기"
            className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-foreground/15"
          />}
          <button disabled={busy} className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
            넣기
          </button>
        </form>
        {err && <p role="alert" className="mt-3 whitespace-pre-line text-xs text-bad">{err}</p>}
        <p className="mt-3 text-xs text-muted-foreground">넣으면 글자를 읽어 검색되게 해요. 진행 상황은 오른쪽 아래에 보여요.</p>
      </div>
    </dialog>
  );
}
