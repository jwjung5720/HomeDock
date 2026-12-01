import { describe, expect, it } from "vitest";
import { undoSelection } from "@codemirror/commands";
import { safeHistoryKeymap } from "../src/markdownEditing.ts";

describe("editor history keys", () => {
  it("Ctrl+U never undoes what was just typed", () => {
    const u = safeHistoryKeymap.filter((b) => b.key === "Mod-u");
    expect(u).toHaveLength(1);
    expect(u[0].run).not.toBe(undoSelection);
    expect(u[0].run!({} as never)).toBe(true); // handled (so the browser does not open the page source), changes nothing
    expect(safeHistoryKeymap.some((b) => b.key === "Mod-Shift-u")).toBe(false);
  });
  it("keeps undo and redo", () => {
    expect(safeHistoryKeymap.some((b) => b.key === "Mod-z")).toBe(true);
    expect(safeHistoryKeymap.some((b) => b.key === "Mod-y" || b.key === "Mod-Shift-z")).toBe(true);
  });
});
