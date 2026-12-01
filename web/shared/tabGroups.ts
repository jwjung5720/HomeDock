export const tabColors = { blue: "파랑", violet: "보라", green: "초록", orange: "주황", pink: "분홍" } as const;
export type TabColor = keyof typeof tabColors;
export type TabGroup = { id: string; name: string; color: TabColor; collapsed: boolean };
type Groupable = { key: string; group?: string };

export function readTabGroups(value: unknown): TabGroup[] {
  const found = new Set<string>();
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!raw || typeof raw.id !== "string" || found.has(raw.id) || typeof raw.name !== "string" ||
      !Object.hasOwn(tabColors, raw.color) || typeof raw.collapsed !== "boolean") return [];
    found.add(raw.id);
    return [{id:raw.id, name:raw.name.slice(0,32).trim() || "그룹", color:raw.color, collapsed:raw.collapsed}];
  });
}

export function tabLanes<T extends Groupable>(tabs: T[], groups: TabGroup[], active: string) {
  const byGroup = new Map(groups.map((g) => [g.id,g]));
  const displayed = new Set<string>();
  const lanes: {group?: TabGroup; tabs: T[]; visible: T[]}[] = [];
  for (const tab of tabs) {
    const group = tab.group ? byGroup.get(tab.group) : undefined;
    if (!group) { lanes.push({tabs:[tab],visible:[tab]}); continue; }
    if (displayed.has(group.id)) continue;
    displayed.add(group.id);
    const members = tabs.filter((t) => t.group === group.id);
    lanes.push({group,tabs:members,visible:group.collapsed ? members.filter((t) => t.key === active) : members});
  }
  return lanes;
}

export function moveWorkspaceTab<T extends Groupable>(tabs: T[], from: string, to: string) {
  if (from === to) return tabs;
  const index = tabs.findIndex((t) => t.key === to);
  const item = tabs.find((t) => t.key === from);
  if (!item || index < 0) return tabs;
  const target = tabs[index];
  const next = tabs.filter((t) => t.key !== from);
  const group = target.group;
  const moved = {...item};
  if (group) moved.group = group;
  else delete moved.group;
  next.splice(index, 0, moved);
  return next;
}

export const TAB_INSTANCE = /^[a-f0-9]{16}$/;
export function resourceTabKey(note: string | null, source: string | null, instance?: string | null): string | null {
  const base = source ? "source:" + source : note ? "note:" + note : null;
  return base && instance && TAB_INSTANCE.test(instance) ? base + "~" + instance : base;
}

export function isResourceTab(tab: { key?: unknown; note?: unknown; source?: unknown; instance?: unknown } | null): boolean {
  const key = resourceTabKey(typeof tab?.note === "string" ? tab.note : null, typeof tab?.source === "string" ? tab.source : null, typeof tab?.instance === "string" ? tab.instance : null);
  return key !== null && key === tab?.key;
}
