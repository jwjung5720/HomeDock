import { describe, expect, it } from "vitest";
import { classifyNoteLink } from "../shared/noteLink.ts";

describe("classifyNoteLink (B5)", () => {
  it("allows evidence links, note links, and http(s) URLs", () => {
    expect(classifyNoteLink("#open=nas:1&at=0-5&rev=r1")?.kind).toBe("evidence");
    expect(classifyNoteLink("#view=notes&note=n" + "a".repeat(20))).toEqual({
      kind: "note",
      id: "n" + "a".repeat(20),
      href: "#view=notes&note=n" + "a".repeat(20),
    });
    expect(classifyNoteLink("https://example.org/docs")).toEqual({ kind: "external", href: "https://example.org/docs" });
    expect(classifyNoteLink("http://127.0.0.1:5180/")).toEqual({ kind: "external", href: "http://127.0.0.1:5180/" });
  });

  it("blocks javascript:, data:, file:, and arbitrary relative/hash URLs", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:void(0)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "#view=notes&note=bad",
      "/api/notes",
      "",
    ]) {
      expect(classifyNoteLink(bad), bad).toBeNull();
    }
  });
});
