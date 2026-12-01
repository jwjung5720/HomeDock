// One file stored in two places (uploaded to the library and also on the NAS) is one document to the person:
// lists show it once, at the better-ranked place, and say where else it is.

/**
 * Keep the first item of every group that shares a file key (content hash); later ones are dropped and their place
 * labels are added to the kept item's `copies`. Items without a key are always kept.
 */
export function collapseCopies<T extends { copies?: string[] }>(items: readonly T[], keyOf: (item: T) => string | null, place: (item: T) => string): T[] {
  const kept = new Map<string, T>();
  const out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (!key) { out.push(item); continue; }
    const first = kept.get(key);
    if (!first) { const copy = { ...item }; kept.set(key, copy); out.push(copy); continue; }
    const label = place(item);
    if (label !== place(first) && !first.copies?.includes(label)) first.copies = [...(first.copies ?? []), label];
  }
  return out;
}
