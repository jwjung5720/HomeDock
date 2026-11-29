// The desk's draft (quick note text and title) in localStorage, per browser tab like memo drafts: another tab
// saving or clearing its desk never empties this one. A new tab picks up what a closed tab (or the old shared
// keys) left, so text typed before closing the tab or the browser still comes back.
import { tab } from "./notesClient.ts";

const BASE = { body: "refind-quick-note", title: "refind.desk-title" } as const;
type Kind = keyof typeof BASE;
const own = (k: Kind) => `${BASE[k]}:${tab.id}`;

const store = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();

let claimed = false;
/** once per page: if this tab has no desk draft, take over the one a closed tab left (the old shared keys first) */
function claim() {
  if (claimed || !store) return;
  claimed = true;
  try {
    if (store.getItem(own("body")) !== null || store.getItem(own("title")) !== null) return;
    const owners = new Set<string>();
    for (const k of Object.keys(store))
      for (const b of Object.values(BASE)) {
        if (k === b) owners.add("");
        else if (k.startsWith(b + ":")) owners.add(k.slice(b.length + 1));
      }
    const from = [...owners].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : 0)).find((o) => o !== tab.id && (o === "" || !tab.alive(o)));
    if (from === undefined) return;
    for (const b of Object.values(BASE)) {
      const k = from ? `${b}:${from}` : b;
      const v = store.getItem(k);
      if (v !== null) store.setItem(`${b}:${tab.id}`, v);
      store.removeItem(k);
    }
  } catch {}
}

export function readDesk(k: Kind): string {
  claim();
  try {
    return store?.getItem(own(k)) ?? "";
  } catch {
    return "";
  }
}
export function writeDesk(k: Kind, v: string) {
  try {
    if (v) store?.setItem(own(k), v);
    else store?.removeItem(own(k));
  } catch {}
}
