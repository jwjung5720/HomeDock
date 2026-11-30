import { describe, expect, it } from "vitest";
import { taskShortcut } from "../shared/taskShortcut.ts";

describe("taskShortcut", () => {
  it("turns [] or [ ] at a line start into a task, keeping indent and the rest", () => {
    expect(taskShortcut("[] ", 3)).toEqual({ value: "- [ ] ", caret: 6 });
    expect(taskShortcut("메모\n  [ ] 뒤", 9)).toEqual({ value: "메모\n  - [ ] 뒤", caret: 11 });
  });
  it("leaves [] inside a sentence, and an existing task, alone", () => {
    expect(taskShortcut("배열 [] ", 6)).toBeNull();
    expect(taskShortcut("- [ ] ", 6)).toBeNull();
  });
});
