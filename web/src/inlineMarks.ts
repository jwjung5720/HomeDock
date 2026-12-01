import type { Root, RootContent } from "mdast";

export const textColors = { red: "빨강", blue: "파랑", green: "초록", violet: "보라" } as const;
export type TextColor = keyof typeof textColors;

type InlineMark = { name: "u" | "mark" | "span"; className?: string };

export function openingMark(raw: string): InlineMark | null {
  if (raw === "<u>") return { name: "u", className: "rf-md-underline" };
  if (raw === "<mark>") return { name: "mark", className: "rf-md-highlight" };
  const color = raw.match(/^<span data-refind-color="(red|blue|green|violet)">$/)?.[1];
  return color ? { name: "span", className: "rf-md-color-" + color } : null;
}

/** Only ReFind's three inline formats become elements. Other embedded HTML stays inert. */
export function remarkInlineMarks() {
  function convert(nodes: RootContent[]): RootContent[] {
    const output: RootContent[] = [];
    const stack: { mark: InlineMark; open: RootContent; children: RootContent[] }[] = [];
    const current = () => stack.at(-1)?.children ?? output;
    for (const node of nodes) {
      if ("children" in node) node.children = convert(node.children) as typeof node.children;
      if (node.type === "html") {
        const mark = openingMark(node.value);
        if (mark) { stack.push({ mark, open: node, children: [] }); continue; }
        const scope = stack.at(-1);
        if (scope && node.value === `</${scope.mark.name}>`) {
          stack.pop();
          current().push({
            type: "strong",
            data: { hName: scope.mark.name, hProperties: { className: scope.mark.className } },
            children: scope.children,
          } as RootContent);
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
