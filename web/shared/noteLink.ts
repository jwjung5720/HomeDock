import { parseEvidenceHash, type EvidenceRef } from "./evidence.ts";

export type SafeLink =
  | { kind: "evidence"; ref: EvidenceRef; href: string }
  | { kind: "note"; id: string; href: string }
  | { kind: "external"; href: string };

/** Only allow in-app evidence/note links and http(s) URLs across all activation paths (click, Ctrl/Cmd+click, keyboard). */
export function classifyNoteLink(href: string): SafeLink | null {
  const ref = href.startsWith("#") ? parseEvidenceHash(href) : null;
  if (ref) return { kind: "evidence", ref, href };
  const note = href.match(/^#view=notes&note=(n[0-9a-f]{20})$/);
  if (note) return { kind: "note", id: note[1], href };
  if (/^https?:\/\//i.test(href)) return { kind: "external", href };
  return null;
}
