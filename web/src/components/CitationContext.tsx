import { useEffect, useState } from "react";
import { checkEvidence, evidenceNotice, type EvidenceRef } from "../../shared/evidence.ts";
import { locateApi } from "../api.ts";

type Preview = { message: string; before?: string; passage?: string; after?: string; location?: string };

export default function CitationContext({ citation }: { citation: EvidenceRef }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { itemId, start, end, quote, revision } = citation;
  useEffect(() => {
    const controller = new AbortController();
    setPreview(null);
    setError("");
    const ref = {itemId, start, end, quote, revision};
    locateApi.text(itemId, controller.signal).then(({text, revision: current}) => {
      if (controller.signal.aborted) return;
      const check = checkEvidence(text, current, ref);
      const notice = evidenceNotice(check, ref);
      if ("hit" in check) {
        const hit = check.hit;
        setPreview({
          message: check.status === "same" ? "저장 당시와 같은 원문" : notice?.text ?? "",
          before: hit.prefix, passage: hit.quote.slice(0, 600) + (hit.quote.length > 600 ? "…" : ""), after: hit.suffix,
          location: hit.page ? hit.page + "쪽" : hit.line + "줄",
        });
      } else setPreview({message: notice?.text ?? "원문을 확인할 수 없어요."});
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [itemId, start, end, quote, revision, attempt]);
  return <span role="status" className="my-2 block rounded-md border-l-2 border-primary/50 bg-muted/50 p-3 text-sm">
    {error ? <><span>{error}</span> <button type="button" className="underline" onClick={() => setAttempt(n => n + 1)}>다시 확인</button></> :
      !preview ? "원문 확인 중…" : <>
        <span className="block text-xs text-muted-foreground">{preview.location && preview.location + " · "}{preview.message}</span>
        {preview.passage && <span className="mt-1 block whitespace-pre-wrap break-words">{preview.before}<mark>{preview.passage}</mark>{preview.after}</span>}
      </>}
  </span>;
}
