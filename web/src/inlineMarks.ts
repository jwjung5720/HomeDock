import type { Root, RootContent } from "mdast";

import { legacyMark } from "../shared/legacyMarks.ts";

/** Old ReFind decoration wrappers render as their content, like a new Markdown export. */
export function remarkInlineMarks() {
  function convert(nodes: RootContent[]): RootContent[] {
    const output: RootContent[] = [];
    const stack: { mark: NonNullable<ReturnType<typeof legacyMark>>; open: RootContent; children: RootContent[] }[] = [];
    const current = () => stack.at(-1)?.children ?? output;
    for (const node of nodes) {
      if ("children" in node) node.children = convert(node.children) as typeof node.children;
      if (node.type === "html") {
        const mark = legacyMark(node.value);
        if (mark) { stack.push({ mark, open: node, children: [] }); continue; }
        const scope = stack.at(-1);
        if (scope && node.value === `</${scope.mark}>`) {
          stack.pop();
          current().push(...scope.children);
          continue;
        }
      }
      current().push(node);
    }
    while (stack.length) {
      const scope = stack.pop()!;
      current().push(scope.open, ...scope.children);
    }
    return output;
  }
  return (root: Root) => { root.children = convert(root.children); };
}
