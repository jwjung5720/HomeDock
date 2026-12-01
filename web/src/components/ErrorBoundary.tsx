import { Component, type ReactNode } from "react";

/**
 * The last line of defence: a render error (or a code file that disappeared with an update) shows a short notice
 * with a way back instead of a blank page. Memos are saved as you type, so reloading loses nothing written.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(error); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const update = /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(error.message);
    return (
      <div role="alert" className="grid h-full place-items-center bg-background p-6 text-foreground">
        <div className="max-w-sm text-center">
          <h1 className="text-xl font-semibold">{update ? "새 버전이 나왔어요" : "화면을 그리다 문제가 생겼어요"}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {update ? "새로고침하면 새 버전으로 이어서 쓸 수 있어요." : "새로고침해 보세요. 쓰던 메모는 저장돼 있어요."}
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground" onClick={() => location.reload()}>새로고침</button>
            {!update && <button type="button" className="rounded-md border border-border px-4 py-2 text-sm" onClick={() => { location.hash = "#view=home"; location.reload(); }}>홈으로</button>}
          </div>
        </div>
      </div>
    );
  }
}
