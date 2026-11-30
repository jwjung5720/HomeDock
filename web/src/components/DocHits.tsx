import { useEffect, useState } from "react";
import { BookOpen } from "lucide-react";
import { projectsApi, type ProjectHit } from "../api";

/** Project documents matching the search, above the full results (Ctrl K lists them too, so Enter keeps them). */
export default function DocHits({ q, onOpen }: { q: string; onOpen: (d: ProjectHit) => void }) {
  const [docs, setDocs] = useState<{ q: string; docs: ProjectHit[] } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    projectsApi.search(q, abort.signal).then((r) => setDocs({ q, docs: r.docs.slice(0, 5) }), () => {});
    return () => abort.abort();
  }, [q]);
  if (!docs || docs.q !== q || !docs.docs.length) return null;
  return (
    <section aria-label="프로젝트 문서 검색 결과" className="mt-8">
      <h2 className="border-b border-border pb-2 text-sm font-semibold text-muted-foreground">프로젝트 문서 {docs.docs.length}</h2>
      <ul className="-mx-2 sm:-mx-3">
        {docs.docs.map((d) => (
          <li key={d.docId}>
            <button onClick={() => onOpen(d)} className="flex w-full min-w-0 items-center gap-3 rounded px-2 py-2 text-left hover:bg-accent sm:px-3">
              <BookOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base">{d.path}</span>
                <span className="block truncate text-sm text-muted-foreground">{d.project}{d.match ? ` · ${d.match.line}줄 ${d.match.text}` : ""}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
