import { Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api.ts";

/** Drop files or paste a link. No title or memo to fill in. */
export default function AddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [url, setUrl] = useState("");
  const [over, setOver] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    urlRef.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);

  async function files(list: FileList | File[]) {
    setErr("");
    setBusy(true);
    const errs: string[] = [];
    for (const f of Array.from(list)) {
      try {
        await api.addFile(f);
      } catch (e) {
        errs.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(false);
    onAdded();
    if (errs.length) setErr(errs.join("\n"));
    else onClose();
  }
  async function link() {
    if (!url.trim()) return;
    setErr("");
    setBusy(true);
    try {
      await api.addUrl(url);
      onAdded();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="자료 넣기" className="w-full max-w-md rounded-lg border border-border bg-card p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">자료 넣기</h2>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent" aria-label="닫기">
            <X className="h-4 w-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (e.dataTransfer.files.length) void files(e.dataTransfer.files);
          }}
          className={`mt-4 grid w-full place-items-center gap-2 rounded-lg border-2 border-dashed px-4 py-10 text-center text-sm text-muted-foreground ${over ? "border-foreground bg-accent" : "border-border"}`}
        >
          <Upload className="h-6 w-6" />
          <span>파일이나 스크린샷을 끌어다 놓거나 눌러서 고르세요</span>
          <span className="text-xs">이미지 · PDF · TXT · MD</span>
        </button>
        <input ref={fileRef} type="file" multiple hidden accept="image/*,application/pdf,.txt,.md,.markdown" onChange={(e) => e.target.files && files(e.target.files)} />
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void link();
          }}
        >
          <input
            ref={urlRef}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.nativeEvent.isComposing && e.preventDefault()}
            placeholder="또는 링크 붙여넣기"
            className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-foreground/15"
          />
          <button disabled={busy} className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
            넣기
          </button>
        </form>
        {err && <p className="mt-3 whitespace-pre-line text-xs text-bad">{err}</p>}
        <p className="mt-3 text-xs text-muted-foreground">넣으면 글자를 읽어 검색되게 해요. 진행 상황은 오른쪽 아래에 보여요.</p>
      </div>
    </div>
  );
}
