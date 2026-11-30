import { describe, expect, it } from "vitest";
import { taskShortcut } from "../shared/taskShortcut.ts";

describe("taskShortcut", () => {
  it("turns [] or [ ] at a line start into a task, keeping indent and the rest", () => {
    expect(taskShortcut("[] ", 3)).toEqual({ value: "- [ ] ", caret: 6 });
    expect(taskShortcut("메모\n  [ ] 뒤", 9)).toEqual({ value: "메모\n  - [ ] 뒤", caret: 11 });
  });
  it("leaves [] inside a sentence, an existing task, and fenced code blocks alone (B7)", () => {
    expect(taskShortcut("배열 [] ", 6)).toBeNull();
    expect(taskShortcut("- [ ] ", 6)).toBeNull();
    const inFence = "```ts\n[] ";
    expect(taskShortcut(inFence, inFence.length)).toBeNull();
    const inTilde = "~~~\n  [ ] ";
    expect(taskShortcut(inTilde, inTilde.length)).toBeNull();
    const afterFence = "```ts\nconst a = [];\n```\n[] ";
    expect(taskShortcut(afterFence, afterFence.length)).toEqual({
      value: "```ts\nconst a = [];\n```\n- [ ] ",
      caret: afterFence.length + 3,
    });
  });
});
