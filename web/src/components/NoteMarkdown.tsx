import { createContext, useContext, useState, type ComponentProps } from "react";
import Markdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkInlineMarks } from "../inlineMarks.ts";
import { parseEvidenceHash, type EvidenceRef } from "../../shared/evidence.ts";
import CitationContext from "./CitationContext.tsx";

type Navigation = {
  onOpenNote: (id: string) => void;
  onOpenEvidence: (ref: EvidenceRef) => void;
};
const NoteNavigation = createContext<Navigation | null>(null);

function NoteLink({href, children}: ComponentProps<"a">) {
  const nav = useContext(NoteNavigation);
  const [expanded, setExpanded] = useState(false);
  const ref = href?.startsWith("#") && parseEvidenceHash(href);
  const note = href?.match(/^#view=notes&note=(n[0-9a-f]{20})$/);
  if (ref && nav) return <span>
    <a href={href} onClick={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      nav.onOpenEvidence(ref);
    }}>{children}</a>
    <button type="button" aria-expanded={expanded} className="ml-2 min-h-8 rounded px-2 text-xs text-muted-foreground hover:bg-accent"
      onClick={() => setExpanded(v => !v)}>{expanded ? "문맥 접기" : "문맥 보기"}</button>
    {expanded && <CitationContext citation={ref}/>}
  </span>;
  return <a href={href} onClick={event => {
    if (note && nav && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
      event.preventDefault();
      nav.onOpenNote(note[1]);
    }
  }}>{children}</a>;
}

/**
 * A line break in the memo stays a line break in the preview (as the writer typed it, like Notion), instead of
 * Markdown's rule that joins single lines into one paragraph.
 */
type MdNode = { type: string; value?: string; children?: MdNode[] };
function lineBreaks() {
  const walk = (n: MdNode) => {
    if (!n.children) return;
    n.children = n.children.flatMap((c) => {
      if (c.type !== "text" || !c.value?.includes("\n")) return (walk(c), [c]);
      return c.value.split("\n").flatMap((v, i) => (i ? [{ type: "break" }, { type: "text", value: v }] : [{ type: "text", value: v }]));
    });
  };
  return (tree: MdNode) => walk(tree);
}

export default function NoteMarkdown({onOpenNote, onOpenEvidence, components, ...props}: Options & Navigation) {
  return <NoteNavigation.Provider value={{onOpenNote,onOpenEvidence}}>
    <Markdown {...props} components={{...components, a: NoteLink}} remarkPlugins={[remarkGfm, lineBreaks, remarkInlineMarks]} />
  </NoteNavigation.Provider>;
}
