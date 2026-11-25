import { Orbit, ArrowLeft, Calendar, CalendarPlus, ExternalLink, FileText, HardDrive, Loader2, Tag, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { highlightAll } from "../../shared/match.ts";
import type { ItemDetail, Related, SavedMark } from "../../shared/types.ts";
import type { Seg } from "../../shared/match.ts";
import type { Place } from "./Sentence.tsx";
import { api, locateApi, similarApi, todosApi } from "../api.ts";
import { isoDay } from "./Calendar.tsx";
import { MarkList } from "./Marks.tsx";
import AttachNote from "./AttachNote.tsx";
import { fmtDate, KIND, Segs, Source } from "./ui.tsx";

const SOURCE_LABEL = { ocr: "이미지에서 읽은 글자 (OCR)", pdf: "PDF에서 뽑은 글자", page: "페이지 본문", note: "본문" } as const;

const PAGE = /-{6,}Page \((\d+)\) Break-{6,}/g;
const show = (t: string) => t.replace(PAGE, (_m, n) => `\n— ${+n + 1}쪽 끝 —\n`).replace(/\r\n?/g, "\n");

/** How an evidence link from a note matched today's original (shown above everything else). */
export interface ViewerNotice {
  tone: "ok" | "warn";
  /** "메모의 근거 링크" or "주소의 위치" */
  label: string;
  text: string;
  /** the words the note quoted, shown when they could not be highlighted as they were */
  quote?: string | null;
}

export default function Detail({
  id,
  docked = false,
  activeNoteId,
  q,
  place,
  notice,
  onClose,
  onMap,
  onCompare,
  onOpenNote,
}: {
  id: string;
  docked?: boolean;
  activeNoteId?: string | null;
  q: string;
  place?: Place | null;
  notice?: ViewerNotice | null;
  onClose: () => void;
  onMap?: (id: string) => void;
  onCompare?: (a: string, b: string) => void;
  onOpenNote?: (noteId: string) => void;
}) {
  const [d, setD] = useState<ItemDetail | null>(null);
  // exact range to highlight (from "문장으로 찾기" or a saved place), in the ORIGINAL text
  const [active, setActive] = useState<{ start: number; end: number; quote: string; line?: number; page?: number | null } | null>(
    place ? { start: place.hit.start, end: place.hit.end, quote: place.hit.quote, line: place.hit.line, page: place.hit.page } : null,
  );
  // a new place for the viewer that is already open (e.g. "원문에서 보기" from 비슷한 글 근거)
  useEffect(() => {
    if (place) setActive({ start: place.hit.start, end: place.hit.end, quote: place.hit.quote, line: place.hit.line, page: place.hit.page });
  }, [place]);
  const [raw, setRaw] = useState<{ text: string | null; revision: string } | null>(null);
  const [stale, setStale] = useState(false);
  const [marks, setMarks] = useState<SavedMark[]>([]);
  const [err, setErr] = useState("");
  const textRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setD(null);
    setErr("");
    api.item(id, q).then(
      (x) => {
        if (!live) return;
        setD(x);
        todosApi.opened(x.id, x.title); // open history, for "what did I look at before …"
      },
      (e) => live && setErr(e.message),
    );
    return () => {
      live = false;
    };
  }, [id, q]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    if (!docked) document.body.style.overflow = "hidden";
    return () => {
      removeEventListener("keydown", k);
      if (!docked) document.body.style.overflow = "";
    };
  }, [onClose, docked]);
  useEffect(() => {
    let live = true;
    locateApi.text(id).then(async (r) => {
      if (!live) return;
      setRaw(r);
      if (place) {
        // never paint an old range onto a changed document
        const ok = r.revision === place.revision && r.text?.slice(place.hit.start, place.hit.end) === place.hit.quote;
        setStale(!ok);
        if (!ok) setActive(null);
        else await locateApi.save({ itemId: id, start: place.hit.start, end: place.hit.end, quote: place.hit.quote, prefix: place.hit.prefix, suffix: place.hit.suffix }).catch(() => {});
      }
      locateApi.marks(id).then((m) => {
        if (!live) return;
        setMarks(m);
        // opened because a saved passage changed: show the new words right away
        const ch = !place && m.find((x) => x.status === "changed" && x.start != null);
        if (ch) setActive({ start: ch.start!, end: ch.end!, quote: ch.now || "", line: ch.line ?? undefined, page: ch.page });
      }, () => {});
    }, () => {});
    return () => {
      live = false;
    };
  }, [id, place]);
  const exact: Seg[] | null = useMemo(() => {
    if (!active || !raw?.text) return null;
    const t = raw.text;
    return [
      { t: show(t.slice(0, active.start)), hit: false },
      { t: t.slice(active.start, active.end).replace(/\r/g, ""), hit: true },
      { t: show(t.slice(active.end)), hit: false },
    ];
  }, [active, raw]);
  const segs = useMemo(() => exact ?? (d?.text ? highlightAll(d.text, q) : []), [exact, d, q]);
  useEffect(() => {
    // scroll only inside the text box, never the page (keeps the original in view)
    const box = textRef.current;
    const mk = box?.querySelector("mark");
    if (box && mk) box.scrollTop = Math.max(0, mk.offsetTop - box.clientHeight / 2);
    // on a phone the text box sits below the fold of the dialog: bring it into view too
    if (box && mk && exact && innerWidth < 1024) box.scrollIntoView({ block: "nearest" });
  }, [segs, d, exact]); // d: the box only exists once the document has loaded

  const page = active?.page ?? d?.passage?.page;
  const openHref = d?.original ? d.original + (d.kind === "pdf" && page ? `#page=${page}` : "") : null;

  return (
    <div role={docked ? "complementary" : "dialog"} aria-modal={docked ? undefined : true} aria-label={d?.title || "원본"} className={`${docked ? "w-[min(38vw,510px)] shrink-0 border-l border-border" : "fixed inset-0 z-40"} flex min-h-0 flex-col bg-background`}>
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-2 sm:px-3">
        <button onClick={onClose} className="rounded-md p-2 hover:bg-accent" aria-label="닫기">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{d?.title}</span>
        {onMap && d && !docked && (
          <button onClick={() => onMap(d.id)} className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm hover:bg-accent" title="지도에서 보기">
            <Orbit className="h-4 w-4" />
            <span className="hidden sm:inline">지도에서 보기</span>
          </button>
        )}
        {openHref && d!.where.state === "ok" && (
          <a
            href={openHref}
            target="_blank"
            rel="noreferrer"
            className="ml-2 inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
          >
            <ExternalLink className="h-4 w-4" />
            <span className="hidden sm:inline">{d!.kind === "link" ? "웹에서 열기" : "원본 열기"}</span>
          </a>
        )}
      </div>
      {notice?.tone === "warn" && (
        <p className="flex shrink-0 items-start gap-2 border-b border-hl/60 bg-hl/15 px-4 py-2 text-xs leading-relaxed lg:hidden" data-notice-strip>
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {notice.text}
        </p>
      )}
      {err && <p className="p-8 text-center text-sm text-bad">{err}</p>}
      {!d && !err && (
        <div className="grid flex-1 place-items-center text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      )}
      {d && (
        <div className={`flex min-h-0 flex-1 flex-col overflow-auto ${docked ? "" : "lg:flex-row lg:overflow-hidden"}`}>
          <div className={`relative flex shrink-0 items-center justify-center bg-page ${docked ? "order-2 border-y border-border p-4" : "min-h-[55vh] p-4 sm:p-8 lg:min-h-0 lg:flex-1"}`}>
            {d.where.state !== "ok" && (
              <div className="max-w-sm text-center text-sm text-muted-foreground">
                <p className="font-medium text-foreground">{d.where.state === "offline" ? "NAS 연결이 끊겨서 원본을 열 수 없어요" : "NAS에서 이 파일이 사라졌어요"}</p>
                <p className="mt-1">{d.where.state === "offline" ? "NAS가 다시 연결되면 열려요. 읽어 둔 글자는 오른쪽에 있어요." : "옮기거나 지운 것 같아요. 기록과 읽어 둔 글자는 남겨 뒀어요."}</p>
              </div>
            )}
            {d.where.state === "ok" && <>
            {d.kind === "image" && d.original && (
              <img src={d.original} alt={d.title} className="max-h-full max-w-full rounded shadow-lg ring-1 ring-black/10" />
            )}
            {d.kind === "pdf" && d.original && (
              <iframe title={d.title} src={openHref!} className={`w-full rounded bg-white ring-1 ring-black/10 ${docked ? "h-[48vh]" : "h-[70vh] shadow-lg lg:h-full"}`} />
            )}
            {d.kind === "link" &&
              (d.thumb ? (
                <img src={d.thumb} alt={d.title} className="max-h-full max-w-full rounded shadow-lg ring-1 ring-black/10" />
              ) : (
                <p className="text-sm text-muted-foreground">페이지 화면이 아직 없어요</p>
              ))}
            {d.kind === "file" && <p className="text-sm text-muted-foreground">이 형식은 아직 미리 볼 수 없어요. ‘원본 열기’로 열어 보세요.</p>}
            {d.kind === "text" && (
              <div ref={textRef} className="scroll-thin relative h-full max-h-[75vh] w-full max-w-2xl overflow-auto whitespace-pre-wrap rounded-lg bg-card p-6 text-[15px] leading-7 shadow-lg ring-1 ring-black/10 lg:max-h-full">
                <Segs segs={segs} />
              </div>
            )}
            </>}
          </div>
          <aside className={`scroll-thin w-full shrink-0 border-border ${docked ? "order-1" : "border-t lg:w-[380px] lg:overflow-auto lg:border-l lg:border-t-0"}`}>
            <div className="space-y-6 p-5">
              {!docked && <div>
                <h2 className="text-lg font-semibold tracking-tight">{d.title}</h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {d.tags.length ? (
                    d.tags.map((t) => (
                      <span key={t.name} className="rounded border border-border px-1.5 py-0.5 text-[11px]">
                        {t.name}
                      </span>
                    ))
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded border border-dashed border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      <Tag className="h-3 w-3" />
                      AI 분류 · 연결 전
                    </span>
                  )}
                </div>
              </div>}
              {notice && (
                <div role="status" data-notice={notice.tone} className={`rounded-lg border p-3 text-xs leading-relaxed ${notice.tone === "ok" ? "border-ok/40 bg-ok/5" : "border-hl/70 bg-hl/10"}`}>
                  <p className="flex items-start gap-2">
                    {notice.tone === "warn" && <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                    <span>
                      <b className="font-semibold">{notice.label}</b> · {notice.text}
                    </span>
                  </p>
                  {notice.quote && (
                    <p className="mt-2 whitespace-pre-line border-l-2 border-border pl-2 text-muted-foreground">
                      <span className="font-medium text-foreground">인용했던 문장</span>
                      {"\n"}
                      {notice.quote}
                    </p>
                  )}
                </div>
              )}
              {stale && (
                <p className="flex items-start gap-2 rounded-lg border border-hl/60 bg-hl/10 p-3 text-xs">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  찾은 뒤에 문서가 바뀌어서 그 위치를 칠하지 않았어요. 문장으로 다시 찾아 주세요.
                </p>
              )}
              {active && !stale && (
                <div className="rounded-lg border-l-[3px] border-hl bg-muted/60 p-3">
                  <div className="mb-1 text-xs font-medium text-muted-foreground">
                    {active.page ? `PDF ${active.page}쪽` : active.line ? `원문 ${active.line}줄` : "고른 원문"}
                  </div>
                  <p className="whitespace-pre-line text-sm leading-relaxed">
                    <mark>{active.quote.replace(/\r/g, "")}</mark>
                  </p>
                  {notice?.label !== "메모의 근거 링크" && raw?.text && raw.text.slice(active.start, active.end) && (
                    <AttachNote
                      itemId={d.id}
                      title={d.title}
                      revision={raw.revision}
                      hit={{ start: active.start, end: active.end, quote: raw.text.slice(active.start, active.end), page: active.page ?? null, line: active.line }}
                      activeNoteId={activeNoteId}
                      onOpenNote={onOpenNote}
                    />
                  )}
                </div>
              )}
              {d.passage && !active && (
                <div className="rounded-lg border-l-[3px] border-hl bg-muted/60 p-3">
                  <div className="mb-1 text-xs font-medium text-muted-foreground">
                    여기서 찾았어요{page ? ` · ${page}쪽` : ""}
                  </div>
                  <p className="text-sm leading-relaxed">
                    <Segs segs={d.passage.segs} />
                  </p>
                </div>
              )}
              <details open={!docked} className={docked ? "rounded-lg border border-border" : ""}>
                <summary className="cursor-pointer px-3 py-2 text-sm text-muted-foreground">자료 정보와 도구</summary>
                <div className="space-y-5 px-3 pb-3 pt-2">
              {marks.length > 0 && <MarkList marks={marks} onShow={(r) => (setStale(false), setActive(r))} onChanged={setMarks} />}
              <MakeTodo id={d.id} title={d.title} />
              {onCompare && <RelatedDocs id={d.id} onCompare={(other) => onCompare(d.id, other)} />}
              <div>
                <div className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground">정보</div>
                <div className="space-y-3.5">
                  <Row icon={<Calendar className="h-4 w-4" />} a={`${fmtDate(d.createdAt)} ${d.where.type === "nas" ? "수정" : "넣음"}`} b={new Date(d.createdAt).toLocaleString("ko-KR")} />
                  <Row icon={<FileText className="h-4 w-4" />} a={KIND[d.kind].label} b={d.fileName || d.url || "—"} />
                  <Row icon={<HardDrive className="h-4 w-4" />} a={<Source item={d} />} b={d.where.detail + (d.where.type === "nas" ? " · 읽기 전용" : "")} />
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground">AI 요약</div>
                <p className="text-sm leading-relaxed text-muted-foreground">{d.summary || "AI 연결 전이라 요약이 없어요"}</p>
              </div>
              {d.kind !== "text" && (
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground">
                    {d.textSource ? SOURCE_LABEL[d.textSource] : "읽어낸 글자"}
                  </div>
                  {d.text ? (
                    <div ref={textRef} className="scroll-thin relative max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-[13px] leading-6">
                      <Segs segs={segs} />
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">{d.processing ? "아직 읽는 중이에요" : "읽어낸 글자가 없어요"}</p>
                  )}
                </div>
              )}
                </div>
              </details>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function Row({ icon, a, b }: { icon: React.ReactNode; a: React.ReactNode; b: string }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-sm">{a}</div>
        <div className="break-all text-xs leading-relaxed text-muted-foreground">{b}</div>
      </div>
    </div>
  );
}

/** Turn this file into a to-do on the calendar, linked back to it. */
function MakeTodo({ id, title }: { id: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState(title);
  const [date, setDate] = useState(isoDay(new Date()));
  const [time, setTime] = useState("");
  const [msg, setMsg] = useState("");
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent">
        <CalendarPlus className="h-3.5 w-3.5" />
        할 일 만들기
        {msg && <span className="text-ok">· {msg}</span>}
      </button>
    );
  return (
    <form
      className="space-y-2 rounded-lg border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        todosApi.add({ title: t.trim(), date, time: time || null, itemId: id, itemTitle: title }).then(
          () => {
            setOpen(false);
            setMsg(`${+date.slice(5, 7)}월 ${+date.slice(8, 10)}일에 넣었어요`);
          },
          (er) => setMsg(er.message),
        );
      }}
    >
      <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.nativeEvent.isComposing && e.preventDefault()} aria-label="할 일" className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm" />
      <div className="flex gap-2">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required aria-label="날짜" className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-xs" />
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="시간 (선택)" className="h-8 w-24 rounded-md border border-border bg-background px-2 text-xs" />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="h-8 rounded-md px-3 text-xs hover:bg-accent">취소</button>
        <button disabled={!t.trim()} className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-40">캘린더에 넣기</button>
      </div>
    </form>
  );
}

/** Documents the map links to this one; "비슷한 글" opens the paragraphs behind the link. */
function RelatedDocs({ id, onCompare }: { id: string; onCompare: (other: string) => void }) {
  const [rel, setRel] = useState<Related[] | null>(null);
  useEffect(() => {
    let live = true;
    similarApi.related(id).then((r) => live && setRel(r), () => live && setRel([]));
    return () => {
      live = false;
    };
  }, [id]);
  if (!rel?.length) return null;
  return (
    <section aria-label="이어진 자료">
      <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
        <Orbit className="h-3 w-3" />
        지도에서 이어진 자료
      </div>
      <div className="space-y-0.5">
        {rel.map((r) => (
          <button
            key={r.node.id}
            onClick={() => onCompare(r.node.id)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
            title={r.type === "same" ? "같은 파일" : "어떤 문단이 비슷한지 보기"}
          >
            <span className="min-w-0 flex-1 truncate">{r.node.title}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground">{r.type === "same" ? "같은 파일" : `비슷한 글 ${r.score} · 근거`}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
