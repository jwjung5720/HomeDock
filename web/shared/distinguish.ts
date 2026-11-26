import type { Item } from "./types.ts";

/** Titles that read the same once numbers, punctuation, spacing and a file extension are ignored. */
export const titleKey = (title: string) =>
  title
    .normalize("NFC")
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/, "")
    .replace(/[\s\d_\-–—.,()[\]{}·:;'"!?~/\\]+/g, "");

type Distinguishable = Pick<Item, "id" | "title" | "fileName" | "url" | "createdAt" | "where">;

function parts(it: Distinguishable): string[] {
  if (it.where.type === "nas") return it.where.detail.split(/[\\/]+/).filter(Boolean);
  if (it.where.type === "web" && (it.url || it.where.detail)) return (it.url || it.where.detail).replace(/^[a-z]+:\/\//i, "").split("/").filter(Boolean);
  return it.fileName ? [it.fileName] : [];
}

const stamp = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * For results whose titles look alike, the shortest tail of the path (or address, or file name) that tells them apart.
 * Results with a title of their own get nothing, so the list stays quiet unless there is something to tell apart.
 */
export function distinguish(items: readonly Distinguishable[]): Map<string, string> {
  const groups = new Map<string, Distinguishable[]>();
  for (const it of items) {
    const k = titleKey(it.title);
    if (!k) continue;
    const g = groups.get(k);
    if (g) {
      if (!g.some((x) => x.id === it.id)) g.push(it);
    } else groups.set(k, [it]);
  }
  const out = new Map<string, string>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const ps = g.map(parts);
    const longest = Math.max(0, ...ps.map((p) => p.length));
    let labels = ps.map((p) => p.join("/"));
    for (let k = 1; k <= longest; k++) {
      const tails = ps.map((p) => p.slice(-k).join("/"));
      if (new Set(tails).size === tails.length) {
        labels = tails;
        break;
      }
    }
    // the path can't tell them apart (copies kept in ReFind, the same address saved twice): fall back to when
    const unique = new Set(labels).size === labels.length && labels.every(Boolean);
    g.forEach((it, i) => out.set(it.id, unique ? labels[i] : [labels[i], stamp(it.createdAt)].filter(Boolean).join(" · ")));
  }
  return out;
}
