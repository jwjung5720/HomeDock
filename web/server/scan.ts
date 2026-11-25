// Look through a saved item's text for dated to-dos and store them as suggestions.
import { findTodos } from "./dates.ts";
import type { Store } from "./db.ts";
import { kkJson, textOf, toItem, type KK } from "./karakeep.ts";

export async function scanItem(c: KK, store: Store, id: string, now = new Date()): Promise<number> {
  const b = await kkJson(c, `/bookmarks/${id}?includeContent=true`);
  const title = toItem(b).title;
  const found = findTodos(textOf(b).text, new Date(b.createdAt), now);
  for (const f of found) store.addSuggestion({ itemId: id, itemTitle: title, ...f });
  store.markScanned(id);
  return found.length;
}

/** Items saved before this feature existed (or while the server was down). */
export async function backfill(c: KK, store: Store, isNasPiece: (id: string) => boolean = () => false) {
  const data = await kkJson(c, "/bookmarks?limit=100&sortOrder=desc");
  let n = 0;
  // NAS files are scanned by the NAS indexer from their full text, not piece by piece
  for (const b of data.bookmarks) if (!isNasPiece(b.id) && !store.wasScanned(b.id)) n += await scanItem(c, store, b.id);
  return n;
}
