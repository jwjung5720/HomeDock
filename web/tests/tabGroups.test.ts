import { describe, expect, it } from "vitest";
import { tabLanes, moveWorkspaceTab, readTabGroups } from "../shared/tabGroups.ts";

describe("workspace tab groups", () => {
  const group = { id: "project", name: "팀플", color: "blue" as const, collapsed: true };
  const a = { key: "a", group: group.id };
  const b = { key: "b" };
  const c = { key: "c", group: group.id };

  it("keeps a collapsed group's active tab reachable and collects its nonadjacent members", () => {
    const lanes = tabLanes([a,b,c], [group], "c");
    expect(lanes.map((l) => l.visible.map((t) => t.key))).toEqual([["c"], ["b"]]);
    expect(lanes[0].tabs).toEqual([a,c]);
  });
  it("moves a tab into the target group and can take a tab out", () => {
    expect(moveWorkspaceTab([a,b,c], "b", "a")).toEqual([{key:"b",group:group.id},a,c]);
    expect(moveWorkspaceTab([a,b,c], "a", "b")).toEqual([b,{key:"a"},c]);
  });
  it("loads only valid saved groups and ignores duplicate identifiers", () => {
    expect(readTabGroups([group, group, {...group,id:"x",color:"bad"}, null])).toEqual([group]);
    expect(readTabGroups(undefined)).toEqual([]);
  });
});
