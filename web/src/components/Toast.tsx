// Short messages at the bottom of the screen, some with one action ("실행 취소"). Anyone can raise one with toast().
import { useEffect, useState } from "react";

type Toast = { id: number; text: string; action?: { label: string; run: () => void | Promise<void> }; ms: number };
let next = 1;
export function toast(text: string, action?: Toast["action"], ms = action ? 6000 : 3000) {
  dispatchEvent(new CustomEvent<Toast>("refind:toast", { detail: { id: next++, text, action, ms } }));
}

export default function Toaster() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    const add = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail;
      setList((l) => [...l.slice(-2), t]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.ms);
    };
    addEventListener("refind:toast", add);
    return () => removeEventListener("refind:toast", add);
  }, []);
  if (!list.length) return null;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4">
      {list.map((t) => (
        <div key={t.id} className="pointer-events-auto flex max-w-[min(560px,100%)] items-center gap-3 rounded-lg bg-[#232c3b] px-4 py-2.5 text-sm text-white shadow-lg">
          <span className="min-w-0 break-words">{t.text}</span>
          {t.action && (
            <button className="shrink-0 rounded px-2 py-1 font-semibold text-[#9fbaff] hover:bg-white/10"
              onClick={async () => { setList((l) => l.filter((x) => x.id !== t.id)); await t.action!.run(); }}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
