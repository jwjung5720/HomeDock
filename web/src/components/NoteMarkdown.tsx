import Markdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

export default function NoteMarkdown(props: Options) {
  return <Markdown {...props} remarkPlugins={[remarkGfm]} />;
}
