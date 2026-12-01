import { useEffect, useRef, useState } from "react";
import { GlobalWorkerOptions, TextLayer, getDocument, type PDFDocumentProxy } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";

GlobalWorkerOptions.workerSrc = worker;

/**
 * The PDF drawn by pdf.js with a selectable text layer, so a passage can be chosen right on the page (drag with a
 * mouse, long-press on a phone) and quoted. Pages are drawn as they come into view; `page` scrolls to a page.
 * `onPick` gets the selected words and the page they are on.
 */
export default function PdfReader({ url, page, onPick, onPages }: {
  url: string; page?: number | null; onPick: (text: string, page: number) => void; onPages?: (n: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [width, setWidth] = useState(800);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    setDoc(null); setError("");
    const task = getDocument({ url, isEvalSupported: false });
    task.promise.then(async (d) => {
      if (!live) return;
      const first = await d.getPage(1);
      const v = first.getViewport({ scale: 1 });
      setRatio(v.height / v.width);
      setDoc(d);
      onPages?.(d.numPages);
    }).catch((e: Error) => { if (live) setError(e.message || "PDF를 열지 못했어요"); }); // also after unmount (worker terminated)
    return () => { live = false; task.destroy().catch(() => {}); };
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  // closing a PDF while pdf.js is still loading it rejects promises inside pdf.js that nobody can await:
  // that is the expected end of the load, not an error to show
  useEffect(() => {
    const quiet = (e: PromiseRejectionEvent) => { if (/Worker was terminated|Worker was destroyed|Transport destroyed/.test(String(e.reason?.message ?? e.reason))) e.preventDefault(); };
    addEventListener("unhandledrejection", quiet);
    return () => { setTimeout(() => removeEventListener("unhandledrejection", quiet), 2000); };
  }, []);

  // the page width follows the pane (up to a comfortable reading width)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.min(920, Math.max(280, el.clientWidth - 32))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || !page) return;
    box.current?.querySelector<HTMLElement>(`[data-pdf-page="${page}"]`)?.scrollIntoView({ block: "start" });
  }, [doc, page]);

  // a finished selection inside one page becomes a pick
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const done = () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? "";
      if (!sel || text.length < 2 || !el.contains(sel.anchorNode)) return;
      const pageEl = (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest<HTMLElement>("[data-pdf-page]");
      if (pageEl) onPick(text, Number(pageEl.dataset.pdfPage));
    };
    const later = () => setTimeout(done, 0);
    el.addEventListener("mouseup", later);
    el.addEventListener("touchend", later);
    el.addEventListener("keyup", later);
    return () => { el.removeEventListener("mouseup", later); el.removeEventListener("touchend", later); el.removeEventListener("keyup", later); };
  }, [onPick]);

  return (
    <div ref={box} className="rf-pdf scroll-thin" data-workflow-source-scroll>
      {error && <p className="rf-pdf-msg">PDF를 열지 못했어요. ‘원본 열기’로 브라우저에서 열어 보세요. ({error})</p>}
      {!doc && !error && <p className="rf-pdf-msg" role="status">PDF를 여는 중…</p>}
      {doc && Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} width={width} height={Math.round(width * ratio)} />)}
    </div>
  );
}

function PdfPage({ doc, n, width, height }: { doc: PDFDocumentProxy; n: number; width: number; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(n <= 2);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let live = true;
    let layer: TextLayer | null = null;
    const el = ref.current!;
    void doc.getPage(n).then(async (p) => {
      if (!live) return;
      const base = p.getViewport({ scale: 1 });
      const viewport = p.getViewport({ scale: width / base.width });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const text = document.createElement("div");
      text.className = "textLayer";
      el.replaceChildren(canvas, text);
      el.style.setProperty("--scale-factor", String(viewport.scale));
      el.style.setProperty("--user-unit", "1");
      el.style.setProperty("--total-scale-factor", String(viewport.scale));
      await p.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }).promise;
      if (!live) return;
      layer = new TextLayer({ textContentSource: p.streamTextContent(), container: text, viewport });
      await layer.render();
    }).catch(() => { /* a page that fails to draw stays blank; the rest still work */ });
    return () => { live = false; layer?.cancel(); };
  }, [near, doc, n, width]);
  return <div ref={ref} className="rf-pdf-page" data-pdf-page={n} style={{ width, height }} aria-label={`${n}쪽`} />;
}
