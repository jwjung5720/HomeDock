// One menu of things to do with a memo, used by the side list (⋯ / right click) and the editor's 내보내기 button.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { noteFile } from "../../shared/noteFile.ts";
import { noteTitle, type NoteFolder } from "../../shared/notes.ts";
import { noteFoldersApi, notesApi } from "../api.ts";
import { syncs } from "../notesClient.ts";
import { toast } from "./Toast.tsx";

type Target = { name: string; saved: { ext: "txt" | "md"; path: string; savedAt: string }[] };
export type NoteMenuSection = "open" | "edit" | "export" | "nas" | "delete";

/** the memo as it is on screen (the draft, so the last second of typing is included) */
async function current(id: string) {
  const s = syncs.get(id);
  await s.load();
  const d = s.state.draft;
  if (!d) throw new Error("메모를 불러오지 못했어요");
  return { s, d };
}

export function downloadNote(title: string, body: string, ext: "txt" | "md") {
  const f = noteFile(title, body, ext);
  const url = URL.createObjectURL(new Blob([f.text], { type: ext === "txt" ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** to the trash, with "실행 취소" for a few seconds (and the trash in the side list for 30 days) */
export async function deleteNote(id: string, title: string) {
  const s = syncs.peek(id);
  if (s) await s.flush().catch(() => {}); // the trash keeps the last thing typed
  await notesApi.remove(id);
  syncs.forget(id);
  dispatchEvent(new CustomEvent("refind:note-deleted", { detail: id })); // tabs and lists drop it
  toast(`‘${noteTitle(title)}’ 메모를 휴지통으로 옮겼어요`, {
    label: "실행 취소",
    run: async () => {
      try {
        await notesApi.restore(id);
        dispatchEvent(new CustomEvent("refind:note-restored", { detail: id }));
        toast("메모를 되살렸어요");
      } catch (e) {
        toast(`되살리지 못했어요: ${(e as Error).message}`);
      }
    },
  });
  return true;
}

export default function NoteMenu({ id, title, at, sections = ["open", "edit", "export", "delete"], onClose, onOpen, onRename, folders, folderId, onMoveFolder }: {
  id: string; title: string; at: { x: number; y: number }; sections?: NoteMenuSection[];
  onClose: () => void; onOpen?: (id: string, newTab: boolean) => void; onRename?: () => void;
  folders?: NoteFolder[]; folderId?: string; onMoveFolder?: (id: string|null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [memoLinks, setMemoLinks] = useState(0);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const has = (s: NoteMenuSection) => sections.includes(s);

  useEffect(() => {
    if (has("export")) current(id).then(({ d }) => setMemoLinks(new Set(d.body.match(/#view=notes&note=n[0-9a-f]{20}/g) ?? []).size), () => {});
    if (has("export") || has("nas")) notesApi.nasTargets(id).then((r) => setTargets(r.targets), (e) => {
      setTargets([]);
      setMsg({ ok: false, text: (e as Error).message });
    });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // stay inside the window
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(at.x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(at.y, innerHeight - r.height - 8)) });
    el.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [at, targets]);
  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && onClose();
    addEventListener("pointerdown", away, true);
    return () => removeEventListener("pointerdown", away, true);
  }, [onClose]);

  const run = (label: string, fn: () => Promise<string | void>, close = true) => async () => {
    setBusy(label);
    setMsg(null);
    try {
      const done = await fn();
      if (done) setMsg({ ok: true, text: done });
      else if (close) onClose();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
    if ((e.target as HTMLElement).closest("select")) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const item = "flex w-full items-center rounded px-2.5 py-1.5 text-left text-sm hover:bg-accent focus:bg-accent focus:outline-none disabled:opacity-50";
  const head = "px-2.5 pb-0.5 pt-2 text-[11px] font-semibold text-muted-foreground";

  return (
    <div ref={box} role="menu" aria-label={`‘${noteTitle(title)}’ 메모`} onKeyDown={keys} style={{ left: pos.x, top: pos.y }}
      className="fixed z-50 w-64 rounded-lg border border-border bg-background p-1 text-foreground shadow-lg">
      {has("open") && onOpen && <button role="menuitem" className={item} onClick={() => { onOpen(id, true); onClose(); }}>새 탭에서 열기</button>}
      {has("edit") && <>
        {onRename && <button role="menuitem" className={item} onClick={() => { onClose(); onRename(); }}>이름 바꾸기<kbd className="ml-auto text-[11px] text-muted-foreground">F2</kbd></button>}
        {!!folders?.length && <label className="rf-folder-move">
          <span>폴더로 옮기기</span>
          <select aria-label="폴더로 옮기기" value={folderId ?? ""} disabled={!!busy} onChange={(e) => {
            const next = e.target.value || null;
            void run("folder", async () => {
              await noteFoldersApi.move(id,next);
              onMoveFolder?.(next);
              toast(next ? "메모를 폴더로 옮겼어요" : "메모를 폴더 밖으로 옮겼어요");
            })();
          }}>
            <option value="">폴더 없음</option>
            {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>}
        <button role="menuitem" className={item} disabled={!!busy} onClick={run("copy", async () => {
          const { d } = await current(id);
          const n = await notesApi.create({ title: `${d.title.trim() || noteTitle("")} 사본`.slice(0, 200), body: d.body, project: d.project, folderId });
          syncs.get(n.id).seed(n);
          onOpen?.(n.id, false);
        })}>복제</button>
        <button role="menuitem" className={item} onClick={run("link", async () => {
          await navigator.clipboard.writeText(`${location.origin}/#view=notes&note=${id}`);
          return "링크를 복사했어요. 다른 메모에 붙이면 이 메모로 이어져요";
        }, false)}>링크 복사</button>
      </>}
      {has("export") && <>
        <p className={head}>내 컴퓨터에 내려받기</p>
        <button role="menuitem" className={item} onClick={run("txt", async () => { const { d } = await current(id); downloadNote(d.title, d.body, "txt"); })}>텍스트 파일(.txt)로 저장</button>
        <button role="menuitem" className={item} onClick={run("md", async () => { const { d } = await current(id); downloadNote(d.title, d.body, "md"); })}>Markdown(.md)으로 저장</button>
        {memoLinks > 0 && <p className="px-2.5 pb-1 text-[11px] leading-snug text-muted-foreground">이 메모가 가리키는 다른 메모 {memoLinks}개는 파일에 이름만 남아요. 내용까지 보내려면 그 메모도 따로 내보내 주세요.</p>}
      </>}
      {(has("export") || has("nas")) && <>
        <p className={head}>NAS에 저장</p>
        {targets === null && <p className="px-2.5 py-1.5 text-xs text-muted-foreground">NAS 확인 중…</p>}
        {targets?.length === 0 && <p className="px-2.5 py-1.5 text-xs text-muted-foreground">쓸 수 있는 NAS가 없어요</p>}
        {targets?.map((t) => (
          <div key={t.name}>
            {(["md", "txt"] as const).map((ext) => (
              <button key={ext} role="menuitem" className={item} disabled={!!busy} onClick={run(t.name + ext, async () => {
                const { s } = await current(id);
                await s.flush(); // the NAS file is written from the saved note: send what is still typing first
                if (s.state.status !== "saved") throw new Error("메모를 먼저 저장해야 NAS에 쓸 수 있어요");
                const r = await notesApi.saveToNas(id, t.name, ext);
                setTargets((old) => old?.map((o) => o.name === t.name ? { ...o, saved: [{ ext, path: r.path, savedAt: new Date().toISOString() }, ...o.saved.filter((x) => x.ext !== ext)] } : o) ?? old);
                return `${r.replaced ? "고쳐 저장" : "저장"}했어요: ${r.path}`;
              }, false)}>
                {busy === t.name + ext ? "저장하는 중…" : `${t.name}에 .${ext}로 저장`}
              </button>
            ))}
            {t.saved.length > 0 && <p className="px-2.5 pb-1 text-[11px] leading-snug text-muted-foreground break-all">이미 저장됨: {t.saved.map((x) => x.path.split("/").pop()).join(", ")} (다시 저장하면 그 파일을 고쳐요)</p>}
          </div>
        ))}
      </>}
      {has("delete") && <>
        <div className="my-1 border-t border-border" />
        <button role="menuitem" title="휴지통으로 (30일 동안 되살릴 수 있어요)" className={`${item} text-bad`} disabled={!!busy} onClick={run("delete", async () => { await deleteNote(id, title); })}>휴지통으로<kbd className="ml-auto text-[11px] text-muted-foreground">Delete</kbd></button>
      </>}
      {msg && <p role="status" className={`mx-1 mb-1 mt-1 rounded px-2 py-1.5 text-xs break-all ${msg.ok ? "bg-ok/10 text-ok" : "bg-bad/10 text-bad"}`}>{msg.text}</p>}
    </div>
  );
}
