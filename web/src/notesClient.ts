// The page's note syncs, a React hook for one of them, and "send what is unsaved" when the page goes away.
import { useEffect, useSyncExternalStore } from "react";
import { notesApi } from "./api.ts";
import { NoteSyncs, type NoteSync, type SyncState } from "./noteSync.ts";

const storage = (() => {
  try {
    return window.localStorage; // unsaved text survives closing the tab or the browser (not only a reload)
  } catch {
    return null;
  }
})();
export const syncs = new NoteSyncs({ api: notesApi, drafts: storage });

addEventListener("pagehide", () => syncs.all().forEach((s) => s.sendBeacon()));
// another tab or the app itself may have saved a note in the meantime
addEventListener("focus", () => syncs.all().forEach((s) => void s.refresh()));

const LOADING: SyncState = { status: "loading", note: null, draft: null, error: "", conflict: null, restored: false, retryIn: null };

export function useNoteSync(id: string | null): [SyncState, NoteSync | null] {
  const s = id ? syncs.get(id) : null;
  const state = useSyncExternalStore(
    (f) => (s ? s.subscribe(f) : () => {}),
    () => (s ? s.state : LOADING),
  );
  useEffect(() => {
    if (!s) return;
    s.load().then(
      () => s.refresh(),
      () => {},
    );
  }, [s]);
  return [state, s];
}

/** "방금", "5분 전", "어제 14:02", "11월 3일" */
export function ago(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  const s = Math.max(0, (now - t) / 1000);
  if (s < 45) return "방금";
  if (s < 3600) return `${Math.round(s / 60)}분 전`;
  const d = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const today = new Date(now);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(today) - startOf(d)) / 864e5);
  if (days === 0) return `오늘 ${hm}`;
  if (days === 1) return `어제 ${hm}`;
  return d.getFullYear() === today.getFullYear() ? `${d.getMonth() + 1}월 ${d.getDate()}일` : `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}
