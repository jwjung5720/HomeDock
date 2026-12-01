import { Orbit, ArrowLeft, CalendarPlus, ExternalLink, Loader2, TriangleAlert } from "lucide-react";
import CitedIn from "./CitedIn.tsx";
import PdfReader from "./PdfReader.tsx";
import { findPdfSelection } from "../../shared/pdfQuote.ts";
import { hitAt } from "../../shared/locate.ts";
import AiSummaryBox from "./AiSummary.tsx";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkInlineMarks } from "../inlineMarks.ts";
import { classifyNoteLink } from "../../shared/noteLink.ts";
import type { EvidenceRef } from "../../shared/evidence.ts";
import ResourceTextEditor from "./ResourceTextEditor.tsx";
import { textFormat, TEXT_EDIT_LIMIT } from "../../shared/textResource.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { findPassage, highlightAll, pdfPageCount, passagePlace } from "../../shared/match.ts";
import type { ItemDetail, Related, SavedMark } from "../../shared/types.ts";
import type { Seg } from "../../shared/match.ts";
import type { Place } from "./Sentence.tsx";
import { api, locateApi, similarApi, todosApi } from "../api.ts";
import { isoDay } from "./Calendar.tsx";
import { MarkList } from "./Marks.tsx";
import AttachNote from "./AttachNote.tsx";
import { DuplicateReview, SourceWatch } from "./SourceWorkflows.tsx";
import type { BoardDraft } from "./WorkflowPanels.tsx";
import { toast } from "./Toast.tsx";
import { fmtDate, KIND, placeLabel, Segs, Source, useMedia } from "./ui.tsx";

const SOURCE_LABEL = { ocr: "이미지에서 읽은 글자 (OCR)", pdf: "PDF에서 뽑은 글자", page: "페이지 본문", note: "본문" } as const;

const PAGE = /-{6,}Page \((\d+)\) Break-{6,}/g;
const show = (t: string) => t.replace(PAGE, (_m, n) => `\n— ${+n + 1}쪽 끝 —\n`).replace(/\r\n?/g, "\n");
/** past this, the document itself needs the room: info and tools stay folded until asked for */
const LONG_PAGES = 5;
const LONG_CHARS = 20_000;

/** How an evidence link from a note matched today's original (shown above everything else). */
export interface ViewerNotice {
  tone: "ok" | "warn";
  /** "메모의 근거 링크" or "주소의 위치" */
  label: string;
  text: string;
  /** the words the note quoted, shown when they could not be highlighted as they were */
  quote?: string | null;
}

/** Where a word search found the item (page or line), so the viewer opens there instead of at the first match. */
export interface OpenHint {
  query?: string;
  page: number | null;
  line: number | null;
}

export default function Detail({
  id,
  docked = false,
  onIdentify, passive=false,
  activeNoteId,
  deskCite,
  onOpenNoteAt,
  q,
  place,
  hint,
  notice,
  onClose,
  onMap,
  onCompare,
  onOpenNote,
  onCopyToNote,
  onOpenEvidence,
  onGone,
  onEvidenceBoard, onOpenRelated, onPage,
}: {
  /** the item no longer exists (deleted, or a stale tab or link): the app closes it instead of showing a dead page */
  onGone?: () => void;
  onEvidenceBoard?: (draft:BoardDraft)=>void;
  onPage?: (page:number)=>void;
  onOpenRelated?: (id:string)=>void;
  id: string;
  docked?: boolean;
  passive?: boolean;
  onIdentify?: (id:string,title:string,kind:ItemDetail["kind"])=>void;
  activeNoteId?: string | null;
  /** the desk draft is beside this source: quote into it (see AttachNote) */
  deskCite?: (md: string) => Promise<string>;
  /** open a memo beside this source at a line (a paragraph that cites it) */
  onOpenNoteAt?: (noteId: string, line: number) => void;
  q: string;
  place?: Place | null;
  hint?: OpenHint | null;
  notice?: ViewerNotice | null;
  onClose: () => void;
  onMap?: (id: string) => void;
  onCompare?: (a: string, b: string) => void;
  onOpenNote?: (noteId: string) => void;
  onCopyToNote?: (text: string, title: string) => Promise<boolean>;
  onOpenEvidence?: (ref: EvidenceRef) => void;
}) {
  const [tall, setTall] = useState(false);
  const [d, setD] = useState<ItemDetail | null>(null);
  const [reloadKey, setReloadKey] = useState(0); // bumped after a scanned PDF was read by OCR
  // exact range to highlight (from "문장으로 찾기" or a saved place), in the ORIGINAL text
  const [active, setActive] = useState<{ start: number; end: number; quote: string; line?: number; page?: number | null } | null>(
    place ? { start: place.hit.start, end: place.hit.end, quote: place.hit.quote, line: place.hit.line, page: place.hit.page } : null,
  );
  // a new place for the viewer that is already open (e.g. "원문에서 보기" from 비슷한 글 근거)
  useEffect(() => {
    if (place) setActive({ start: place.hit.start, end: place.hit.end, quote: place.hit.quote, line: place.hit.line, page: place.hit.page });
  }, [place]);
  const [raw, setRaw] = useState<{ text: string | null; revision: string } | null>(null);
  const [plain, setPlain] = useState(false);
  const [copying, setCopying] = useState(false);
  const [editorSelection, setEditorSelection] = useState<{ start: number; end: number } | null>(null);
  const format = d?.kind === "text" ? textFormat(d.fileName ?? d.title) : null;
  const showMarkdown = format === "markdown" && !plain && !place && !active && !q && !hint?.query && !hint?.line;
  const storedTextFile = !passive && !!format && d?.where.type === "stored" && !id.startsWith("nas:");
  const fitsEditor = useMemo(() => typeof raw?.text === "string" && new TextEncoder().encode(raw.text).byteLength <= TEXT_EDIT_LIMIT, [raw?.text]);
  const editable = storedTextFile && fitsEditor;
  const editorTarget = useMemo(() => {
    if (!raw?.text) return null;
    if (active && raw.text.slice(active.start, active.end) === active.quote) return { from: active.start, to: active.end };
    const query = hint?.query ?? q;
    let at = 0;
    let line = 1;
    let found: { from: number; to: number; distance: number } | null = null;
    for (const segment of query ? highlightAll(raw.text, query) : []) {
      if (segment.hit) {
        const distance = Math.abs(line - (hint?.line ?? 1));
        if (!found || distance < found.distance) found = { from: at, to: at + segment.t.length, distance };
        if (distance === 0) break;
      }
      at += segment.t.length;
      line += segment.t.match(/\n/g)?.length ?? 0;
    }
    if (found) return found;
    if (!hint?.line) return null;
    const lines = raw.text.split("\n");
    if (hint.line > lines.length) return null;
    const from = lines.slice(0, hint.line - 1).reduce((length, row) => length + row.length + 1, 0);
    return { from, to: from + lines[hint.line - 1].replace(/\r$/, "").length };
  }, [raw, active, hint?.line, hint?.query, q]);
  const [stale, setStale] = useState(false);
  const [marks, setMarks] = useState<SavedMark[]>([]);
  const [err, setErr] = useState("");
  const activeQuote = useRef<HTMLParagraphElement>(null), passageQuote = useRef<HTMLParagraphElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  // dragging over the original's text picks what to quote
  const pickText = useMemo(() => (raw?.text && !showMarkdown && !editable ? { box: textRef, text: raw.text } : undefined), [raw?.text, showMarkdown, editable]);
  const editorPick = editable && raw?.text && editorSelection ? { text: raw.text, range: editorSelection } : undefined;
  const [toolsOpen, setToolsOpen] = useState(false);
  const backRef = useRef<HTMLButtonElement>(null);
  // wide screens show the original and its info side by side; phones and the docked pane get one column
  const wide = useMedia("(min-width: 1024px)");
  const split = wide && !docked;
  // keyboard users land on "돌아가기"; going back returns focus to the result that was opened (App)
  useEffect(() => {if(!passive)backRef.current?.focus({ preventScroll: true });}, [passive]);
  useEffect(() => {
    let live = true;
    setD(null);
    setErr("");
    api.item(id, q).then(
      (x) => {
        if (!live) return;
        setD(x);
        onIdentify?.(x.id,x.title,x.kind);
        void todosApi.opened(x.id, x.title).catch(() => {}); // open history ("what did I look at before …"); a failed write must not break opening
      },
      (e) => { if (!live) return; if ((e as { status?: number }).status === 404 && onGone) onGone(); else setErr(e.message); },
    );
    return () => {
      live = false;
    };
  }, [id, q, onIdentify, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if(passive)return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    addEventListener("keydown", k);
    if (!docked) document.body.style.overflow = "hidden";
    return () => {
      removeEventListener("keydown", k);
      if (!docked) document.body.style.overflow = "";
    };
  }, [onClose, docked, passive]);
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
  }, [id, place, reloadKey]);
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
  // word search: the match nearest the line (or PDF page) the result pointed at, otherwise the first one
  const target = useMemo(() => {
    const want = hint?.line ? { by: "line" as const, n: hint.line } : hint?.page ? { by: "page" as const, n: hint.page } : null;
    if (exact || !want) return 0;
    let line = 1;
    let page = 1;
    let k = -1;
    let best = 0;
    let gap = Infinity;
    for (const s of segs) {
      if (s.hit) {
        k++;
        const g = Math.abs((want.by === "line" ? line : page) - want.n);
        if (g < gap) {
          gap = g;
          best = k;
        }
      }
      for (let i = s.t.indexOf("\n"); i >= 0; i = s.t.indexOf("\n", i + 1)) line++;
      for (const m of s.t.matchAll(PAGE)) page = Number(m[1]) + 2; // the marker ends page n+1
    }
    return best;
  }, [segs, exact, hint]);
  useEffect(() => {
    // scroll only inside the text box, never the page (keeps the original in view)
    const box = textRef.current;
    const all = box ? [...box.querySelectorAll("mark")] : [];
    const mk = all[target] ?? all[0];
    all.forEach((m) => m.removeAttribute("data-current"));
    if (!box || !mk) return;
    mk.setAttribute("data-current", "");
    box.scrollTop = Math.max(0, mk.offsetTop - box.clientHeight / 2);
  }, [segs, d, target, split, toolsOpen]); // the box only exists once the document has loaded, moves with the layout, and is hidden while the tools are folded

  // A result may carry a more specific page (for example, an AI citation)
  // than the passage independently chosen by the detail request.
  const page = active?.page ?? hint?.page ?? d?.passage?.page ?? null;
  // the search's matched sentence; after a reload (only the query and page are in the address) found again in the text
  const found = d?.passage ?? (hint?.query && raw?.text ? findPassage(raw.text, hint.query) : null);
  const passage = found && (page === null || found.page === page) ? found : null;
  const openHref = d?.original ? d.original + (d.kind === "pdf" && page ? `#page=${page}` : "") : null;
  const pages = d?.kind === "pdf" ? pdfPageCount(raw?.text ?? d.text) ?? 0 : 0;
  const long = !!d && ((d.kind === "pdf" && pages >= LONG_PAGES) || (d.text?.length ?? 0) > LONG_CHARS);
  // the place shown in the bar / side panel
  const at = active ? placeLabel({ page: active.page, line: active.page ? null : active.line }) : placeLabel({ page, line: page ? null : hint?.line });

  // a NAS PDF whose text layer is empty (scanned): offered OCR right above the page, not only in the folded tools
  const needsOcr = !!(d && raw && d.id.startsWith("nas:") && d.kind === "pdf" && !d.processing && !(raw.text || "").replace(/-{6,}Page \(\d+\) Break-{6,}/g, "").trim());
  const place_ = (compact: boolean) => {
    const box = compact ? "" : "rounded-lg border-l-[3px] border-hl bg-muted/60 p-3";
    const chip = "shrink-0 rounded bg-hl/30 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-foreground";
    return (
      <>
        {needsOcr && d && <OcrPdf id={d.id.slice(4)} onDone={() => { setReloadKey((k) => k + 1); setRaw(null); }} />}
        {notice && (
          <div role="status" data-notice={notice.tone} className={`rounded-lg border text-xs leading-relaxed ${compact ? "px-2.5 py-1.5" : "p-3"} ${notice.tone === "ok" ? "border-ok/40 bg-ok/5" : "border-hl/70 bg-hl/10"}`}>
            <p className="flex items-start gap-2">
              {notice.tone === "warn" && <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>
                <b className="font-semibold">{notice.label}</b> · {d?.kind === "pdf"
                  // the browser's PDF viewer can't be painted: say where the sentence is shown instead
                  ? notice.text.replace("그때 고른 위치를 칠했어요.", `그때 고른 문장은 바로 아래에 있어요${page ? ` (${page}쪽을 열었어요)` : ""}. PDF 화면 안에는 표시하지 못해요.`).replace(/에서 찾아 칠했어요\./, "에서 찾았어요. PDF 화면 안에는 표시하지 못해 바로 아래에 보여 드려요.")
                  : notice.text}
              </span>
            </p>
            {notice.quote && (
              <p className={`mt-2 whitespace-pre-line border-l-2 border-border pl-2 text-muted-foreground ${compact ? "line-clamp-3" : ""}`}>
                <span className="font-medium text-foreground">인용했던 문장</span>
                {"\n"}
                {notice.quote}
              </p>
            )}
          </div>
        )}
        {stale && (
          <p className={`flex items-start gap-2 rounded-lg border border-hl/60 bg-hl/10 text-xs ${compact ? "px-2.5 py-1.5" : "p-3"}`}>
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            찾은 뒤에 문서가 바뀌어서 그 위치를 칠하지 않았어요. 문장으로 다시 찾아 주세요.
          </p>
        )}
        {active && !stale && (
          <div className={box}>
            <div className={compact ? "flex items-start gap-2" : ""}>
              {compact ? (
                <span className={chip}>{at || "고른 원문"}</span>
              ) : (
                <div className="mb-1 text-xs font-medium text-muted-foreground">{at || "고른 원문"}</div>
              )}
              <p ref={activeQuote} className={`min-w-0 whitespace-pre-line text-sm leading-relaxed ${compact ? "line-clamp-2 flex-1" : ""}`}>
                <mark>{active.quote.replace(/\r/g, "")}</mark>
              </p>
            </div>
            {notice?.label !== "메모의 근거 링크" && raw?.text && raw.text.slice(active.start, active.end) && d && (
              <AttachNote
                itemId={d.id}
                title={d.title}
                revision={raw.revision}
                hit={{ start: active.start, end: active.end, quote: raw.text.slice(active.start, active.end), page: active.page ?? null, line: active.line }}
                activeNoteId={activeNoteId}
                onOpenNote={onOpenNote}
                desk={deskCite}
                pickFrom={activeQuote}
                pickText={pickText} editorPick={editorPick}
              />
            )}
          </div>
        )}
        {passage && !active && (
          <div className={box}>
            <div className={compact ? "flex items-start gap-2" : ""}>
              {compact ? (
                <span className={chip}>{at || "여기서 찾았어요"}</span>
              ) : (
                <div className="mb-1 text-xs font-medium text-muted-foreground">여기서 찾았어요{at ? ` · ${at}` : ""}</div>
              )}
              <p ref={passageQuote} className={`min-w-0 text-sm leading-relaxed ${compact ? "line-clamp-2 flex-1" : ""}`}>
                <Segs segs={passage.segs} />
              </p>
            </div>
            {/* the matched sentence can be quoted straight away (no need to pick the place again) */}
            {raw?.text && d && (() => {
              const at = passagePlace(raw.text, passage);
              return at && <AttachNote itemId={d.id} title={d.title} revision={raw.revision} hit={{ ...at, page: passage.page }} activeNoteId={activeNoteId} onOpenNote={onOpenNote} desk={deskCite} pickFrom={passageQuote} pickText={pickText} editorPick={editorPick} />;
            })()}
          </div>
        )}
        {!active && !passage && d?.kind === "pdf" && page !== null && at && (
          <div className={box}><span className={chip}>{at}</span></div>
        )}
      </>
    );
  };

  const viewer = d && (
    <>
      {d.where.state !== "ok" && (
        <div className="max-w-sm text-center text-sm text-muted-foreground">
          <p className="font-medium text-foreground">{d.where.state === "offline" ? "NAS 연결이 끊겨서 원본을 열 수 없어요" : "NAS에서 이 파일이 사라졌어요"}</p>
          <p className="mt-1">{d.where.state === "offline" ? `NAS가 다시 연결되면 열려요. 읽어 둔 글자는 ${split ? "오른쪽" : "아래 ‘자료 정보와 도구’"}에 있어요.` : "옮기거나 지운 것 같아요. 기록과 읽어 둔 글자는 남겨 뒀어요."}</p>
        </div>
      )}
      {d.where.state === "ok" && (
        <>
          {d.kind === "image" && d.original && <img src={d.original} alt={d.title} className="max-h-full max-w-full rounded object-contain shadow-lg ring-1 ring-black/10" />}
          {d.kind === "pdf" && d.original && <PdfReader url={d.original} page={page} onPick={pickPdf} />}
          {d.kind === "link" && (d.text ? (
            // reading mode first: the saved article text, with the page picture as a small header
            <div ref={textRef} className="scroll-thin relative h-full w-full overflow-auto px-5 py-6 sm:px-9">
              <article className="rf-web-reader">
                {d.thumb && <img src={d.thumb} alt="" className="rf-web-shot" />}
                {d.site && <p className="rf-web-site">{d.site}</p>}
                <h1>{d.title}</h1>
                <div className="rf-resource-document whitespace-pre-wrap break-words"><Segs segs={segs} /></div>
              </article>
            </div>
          ) : d.thumb ? (
            <img src={d.thumb} alt={d.title} className="max-h-full max-w-full rounded object-contain shadow-lg ring-1 ring-black/10" />
          ) : (
            <p className="text-sm text-muted-foreground">{d.processing ? "페이지를 읽는 중이에요" : "저장된 본문이 없어요. ‘웹에서 열기’로 원래 페이지를 보세요."}</p>
          ))}
          {d.kind === "file" && <p className="text-sm text-muted-foreground">이 형식은 아직 미리 볼 수 없어요. ‘원본 열기’로 열어 보세요.</p>}
          {d.kind === "text" && (editable && typeof raw?.text === "string" ?
            <ResourceTextEditor id={id} source={{text: raw.text, revision: raw.revision}} isMarkdown={format === "markdown"} plain={plain} target={editorTarget} onSelection={setEditorSelection}
              onLink={(href) => {
                const link = classifyNoteLink(href);
                if (link?.kind === "note") onOpenNote?.(link.id);
                if (link?.kind === "evidence") onOpenEvidence?.(link.ref);
                if (link?.kind === "external") window.open(link.href, "_blank", "noopener,noreferrer");
              }}
              onSaved={(version) => {
                setRaw(version);
                setEditorSelection(null);
                setD((previous) => previous ? { ...previous, text: version.text, passage: findPassage(version.text, q) } : null);
                setActive(null);
                if (place) setStale(true);
                locateApi.marks(id).then(setMarks, () => {});
              }}/> :
            <div ref={textRef} data-workflow-source-scroll className="scroll-thin relative h-full w-full overflow-auto px-5 py-5 sm:px-9">
              {showMarkdown ? <article className="rf-note-preview rf-resource-document"><Markdown remarkPlugins={[remarkGfm, remarkInlineMarks]}>{raw?.text ?? d.text ?? ""}</Markdown></article>
                : <div className="rf-resource-document whitespace-pre-wrap break-words text-base leading-8"><Segs segs={segs} /></div>}
            </div>
          )}
        </>
      )}
    </>
  );

  const tools = d && (
    <div className="space-y-5">
      {!split && (
        <div>
          <h2 className="break-keep text-base font-semibold leading-snug [overflow-wrap:anywhere]">{d.title}</h2>
          {onMap && (
            <button onClick={() => onMap(d.id)} className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent">
              <Orbit className="h-3.5 w-3.5" />
              주변 자료 탐색
            </button>
          )}
        </div>
      )}
      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm">
        <dt className="text-muted-foreground">날짜</dt>
        <dd title={new Date(d.createdAt).toLocaleString("ko-KR")}>{fmtDate(d.createdAt)} {d.where.type === "nas" ? "수정" : "넣음"}</dd>
        <dt className="text-muted-foreground">종류</dt>
        <dd>{KIND[d.kind].label}{d.kind === "pdf" && pages > 1 ? ` · ${pages}쪽` : ""}</dd>
        <dt className="text-muted-foreground">있는 곳</dt>
        <dd className="min-w-0">
          <Source item={d} className="max-w-full" />
          <span className="mt-0.5 block break-all text-xs text-muted-foreground">{d.where.detail}{d.where.type === "nas" ? " · 읽기 전용" : ""}</span>
        </dd>
        {d.fileName && d.fileName !== d.title && (
          <>
            <dt className="text-muted-foreground">파일 이름</dt>
            <dd className="break-all">{d.fileName}</dd>
          </>
        )}
        {d.tags.length > 0 && (
          <>
            <dt className="text-muted-foreground">태그</dt>
            <dd className="flex flex-wrap gap-1">
              {d.tags.map((t) => (
                <span key={t.name} className="rounded-sm bg-muted px-1.5 text-xs leading-5">{t.name}</span>
              ))}
            </dd>
          </>
        )}
      </dl>
      {d.summary && (
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted-foreground">요약</div>
          <p className="text-sm leading-relaxed">{d.summary}</p>
        </div>
      )}
      <AiSummaryBox id={d.id} hasText={!!(d.text || raw?.text)} />
      {marks.length > 0 && <MarkList marks={marks} onShow={(r) => (setStale(false), setActive(r))} onChanged={setMarks} />}
      <MakeTodo id={d.id} title={d.title} />
      {!passive && onOpenRelated && <DuplicateReview id={d.id} onOpen={onOpenRelated}/>}
      {!passive && <SourceWatch id={d.id} web={d.where.type==="web"}/>}
      {onCompare && <RelatedDocs id={d.id} onCompare={(other) => onCompare(d.id, other)} />}
      {d.kind !== "text" && !(d.kind === "link" && d.text) && (
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted-foreground">{d.textSource ? SOURCE_LABEL[d.textSource] : "읽어낸 글자"}</div>
          {d.text ? (
            <div ref={textRef} className="scroll-thin relative max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm leading-6">
              <Segs segs={segs} />
            </div>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{d.processing ? "아직 읽는 중이에요" : "읽어낸 글자가 없어요"}</p>
              {d.id.startsWith("nas:") && d.kind === "pdf" && !d.processing && !needsOcr && raw === null && <p className="mt-1 text-xs text-muted-foreground">원문 글자를 확인하는 중…</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
  function addBoardEvidence() {
    if (!onEvidenceBoard || !d || !raw) return;
    let range: { start:number; end:number } | null = editorSelection;
    const selection = window.getSelection();
    if (!range && raw.text && selection?.toString() && [textRef.current,activeQuote.current,passageQuote.current].some(el=>el?.contains(selection.anchorNode)&&el.contains(selection.focusNode))) {
      const quote = selection.toString();
      const first = raw.text.indexOf(quote);
      if (active?.quote === quote && raw.text.slice(active.start,active.end) === quote) range = active;
      else if (first >= 0 && raw.text.indexOf(quote,first+1) === -1) range = {start:first,end:first+quote.length};
      else { toast("선택한 글을 원문에서 하나로 확인하지 못했어요. 앞뒤 문장까지 골라 주세요."); return; }
    }
    if (!range && active) range=active;
    if (!range && raw.text && passage) range=passagePlace(raw.text,passage);
    const end = range ? Math.min(range.end,range.start+1000) : 0;
    const quote = range ? raw.text?.slice(range.start,end) || null : null;
    if (!quote && !(d.original && (d.kind==="pdf"||d.kind==="image"))) {toast("본문에서 근거로 저장할 문장을 먼저 선택해 주세요.");return;}
    onEvidenceBoard({itemId:d.id,start:range?.start??0,end,quote,revision:raw.revision,page});
  }

  // a passage chosen on the PDF page becomes the "고른 원문" (with its quote buttons), at its exact place in the text
  function pickPdf(selected: string, onPage: number) {
    if (!raw?.text) { toast("이 PDF의 글자를 아직 읽지 못해서 인용할 수 없어요."); return; }
    const r = findPdfSelection(raw.text, selected, onPage);
    if (!r) { toast("고른 글을 원문에서 한 곳으로 찾지 못했어요. 조금 더 길게 골라 보세요."); return; }
    const h = hitAt(raw.text, r.start, r.end);
    setStale(false);
    setActive({ start: r.start, end: r.end, quote: raw.text.slice(r.start, r.end), line: h.line, page: r.page });
  }

  const hasPlace = !!(notice || stale || active || passage || needsOcr || (d?.kind === "pdf" && page !== null));

  return (
    <div role={docked ? "complementary" : "dialog"} aria-label={d?.title || "원본"} data-tall={tall || undefined} className={`${docked ? "flex-1 min-w-0" : "fixed inset-0 z-40 rf-sheet"} flex min-h-0 flex-col bg-background`}>
      {/* on a phone the original rises from the bottom over the memo; the handle makes it full height and back */}
      {!docked && <button type="button" className="rf-sheet-handle" aria-label={tall ? "원문 줄여 보기" : "원문 크게 보기"} onClick={() => setTall((t) => !t)}><i /></button>}
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-2 sm:px-3">
        <button ref={backRef} onClick={onClose} className="inline-flex h-10 shrink-0 items-center gap-1 rounded-md pl-1.5 pr-2.5 text-sm font-medium hover:bg-accent" title="돌아가기 (Esc)">
          <ArrowLeft className="h-5 w-5" />
          돌아가기
        </button>
        <span className="line-clamp-2 min-w-0 flex-1 break-keep px-1 text-sm font-medium leading-tight [overflow-wrap:anywhere] sm:text-sm">{d?.title}</span>
        {d?.kind==="pdf" && onPage && <form className="flex shrink-0 items-center gap-1" onSubmit={event=>{
          event.preventDefault();
          const next=Number(new FormData(event.currentTarget).get("page"));
          if (Number.isInteger(next)&&next>0) {setActive(null);onPage(next);}
        }}>
          <input key={page} type="number" name="page" aria-label="PDF 쪽 번호" min={1} max={pages||10000} defaultValue={page??1} className="w-14 rounded border border-border bg-background px-1 py-1 text-xs"/>
          <button className="rf-chip-btn" type="submit">이동</button>
        </form>}
        {d && raw && onEvidenceBoard && <button className="rf-chip-btn" onMouseDown={event=>event.preventDefault()} onClick={addBoardEvidence}>근거에 추가</button>}
        {format === "markdown" && (editable || (!place && !active && !q && !hint?.query && !hint?.line)) && <button type="button" className="rf-chip-btn" aria-pressed={plain} onClick={() => setPlain(!plain)}>{plain ? "서식 보기" : "Markdown 원문"}</button>}
        {storedTextFile && raw?.text != null && !fitsEditor && <span className="text-xs text-muted-foreground">1MB 초과 · 읽기 전용</span>}
        {format && id.startsWith("nas:") && typeof raw?.text === "string" && onCopyToNote && <button type="button" disabled={copying}
          className="rf-chip-btn" title="NAS 원본은 읽기 전용이에요" onClick={async () => {
            setCopying(true);
            try { await onCopyToNote(raw.text!, d!.title.replace(/\.(md|markdown|txt)$/i, "")); }
            finally { setCopying(false); }
          }}>메모로 복사</button>}
        {onMap && d && (split || docked) && (
          <button onClick={() => onMap(d.id)} className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm hover:bg-accent" title="지도에서 보기">
            <Orbit className="h-4 w-4" />
            <span>주변 자료 탐색</span>
          </button>
        )}
        {openHref && d!.where.state === "ok" && (
          <a href={openHref} target="_blank" rel="noreferrer" title={d!.kind === "link" ? "웹에서 열기" : "원본 열기 (새 탭)"} aria-label={d!.kind === "link" ? "웹에서 열기" : "원본 열기"} className="ml-1 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 text-sm font-medium text-primary-foreground sm:px-3">
            <ExternalLink className="h-4 w-4" />
            <span className={docked ? "hidden" : "hidden sm:inline"}>{d!.kind === "link" ? "웹에서 열기" : "원본 열기"}</span>
          </a>
        )}
      </div>
      {d && onOpenNoteAt && <CitedIn itemId={d.id} onOpenAt={onOpenNoteAt} />}
      {err && <p className="p-8 text-center text-sm text-bad">{err}</p>}
      {!d && !err && (
        <div className="grid flex-1 place-items-center text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      )}
      {d && split && (
        <div className="flex min-h-0 flex-1">
          <div className={`relative flex min-w-0 flex-1 items-center justify-center ${(d.kind === "text" || (d.kind === "link" && !!d.text)) ? "bg-background" : "bg-page p-6 xl:p-8"}`}>{viewer}</div>
          <aside className="scroll-thin w-[380px] shrink-0 overflow-auto border-l border-border">
            <div className="space-y-6 p-5">
              <div>
                <h2 className="break-keep text-xl font-bold leading-snug tracking-tight [overflow-wrap:anywhere]">{d.title}</h2>
              </div>
              {hasPlace && <div className="space-y-3">{place_(false)}</div>}
              <details open={!long} onToggle={(e) => setToolsOpen(e.currentTarget.open)}>
                <summary className="cursor-pointer text-sm text-muted-foreground">자료 정보와 도구</summary>
                <div className="pt-4">{tools}</div>
              </details>
            </div>
          </aside>
        </div>
      )}
      {d && !split && (
        <>
          {hasPlace && <div className="scroll-thin max-h-[38%] shrink-0 space-y-2 overflow-auto border-b border-border bg-background px-3 py-2.5" data-place-bar>{place_(true)}</div>}
          <div className={`relative flex min-h-0 flex-1 items-center justify-center ${(d.kind === "text" || (d.kind === "link" && !!d.text)) ? "bg-background" : d.kind === "pdf" ? "bg-page p-1.5 sm:p-3" : "bg-page p-4"}`}>{viewer}</div>
          <details onToggle={(e) => setToolsOpen(e.currentTarget.open)} className="shrink-0 border-t border-border bg-background">
            <summary className="cursor-pointer px-4 py-2.5 text-sm text-muted-foreground">
              자료 정보와 도구
              <span className="ml-1 text-xs">· {KIND[d.kind].label}{d.kind === "pdf" && pages > 1 ? ` ${pages}쪽` : ""}</span>
            </summary>
            <div className="scroll-thin max-h-[50vh] overflow-auto px-4 pb-4 pt-1">{tools}</div>
          </details>
        </>
      )}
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
      <div className="mb-1.5 text-xs font-medium text-muted-foreground">
        비슷한 자료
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
            <span className="shrink-0 text-xs text-muted-foreground">{r.type === "same" ? "같은 파일" : `${Math.round(r.score * 100)}% 비슷 · 비교`}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** A scanned NAS PDF has no text layer: read its pages by OCR on request (slow on a small PC, so never automatic). */
function OcrPdf({ id, onDone }: { id: string; onDone: () => void }) {
  const [job, setJob] = useState<{ done: number; total: number; error: string | null; finished: boolean; later?: string } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(async () => {
      const j = await fetch(`/api/nas/ocr/${id}`).then((r) => r.json()).catch(() => null);
      if (!j) return;
      setJob(j);
      if (j.finished) { setBusy(false); if (!j.error) { toast(`${j.total}쪽의 글자를 인식했어요. 이제 찾고 인용할 수 있어요`); onDone(); } }
    }, 1500);
    return () => clearInterval(t);
  }, [busy, id, onDone]);
  const start = async () => {
    setErr("");
    const r = await fetch(`/api/nas/ocr/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    if (!r.ok) return setErr(((await r.json().catch(() => ({}))) as { error?: string }).error || `오류 ${r.status}`);
    setJob(null);
    setBusy(true);
  };
  return (
    <div className="mt-2 rounded-md border border-border p-2.5 text-sm">
      <p className="text-xs text-muted-foreground">스캔한 PDF 같아요. 쪽마다 글자를 인식하면 찾기·인용할 수 있어요 (최대 40쪽, 쪽마다 몇 초).</p>
      {busy ? <p role="status" className="mt-1.5 text-xs">{job?.total ? `${job.done}/${job.total}쪽 읽는 중…` : "준비 중…"}</p>
        : <button onClick={() => void start()} className="mt-1.5 inline-flex h-8 items-center rounded-md border border-border px-2.5 text-xs font-medium hover:bg-accent">글자 인식하기</button>}
      {job?.finished && job.error && <p className="mt-1 text-xs text-bad">{job.error}</p>}
      {job?.finished && !job.error && job.later && <p className="mt-1 text-xs text-muted-foreground">{job.later}</p>}
      {err && <p className="mt-1 text-xs text-bad">{err}</p>}
    </div>
  );
}
