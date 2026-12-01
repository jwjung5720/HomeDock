import { ArrowUp, MessageCircle, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CHAT_QUESTION_MAX, responseLines, type ChatEvent, type ChatMode } from "../../shared/chat.ts";
import type { Evidence } from "../../shared/types.ts";
import { AnswerText } from "./AskHeader.tsx";

type Turn = {
  question: string;
  text: string;
  sources: Evidence[];
  phase: "waiting" | "search" | "answering" | "done" | "stopped" | "error";
  error?: string;
};

const modes = { general: "일반 질문", library: "내 자료 찾기" } as const;

export default function AiChat({ configured, onOpen }: { configured: boolean; onOpen: (source: Evidence) => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ChatMode>("library");
  const [threads, setThreads] = useState<Record<ChatMode, Turn[]>>({ general: [], library: [] });
  const [draft, setDraft] = useState("");
  const [running, setRunning] = useState(false);
  const request = useRef<AbortController | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const turns = threads[mode];

  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (!open) return;
    atBottom.current = true;
    if (matchMedia("(max-width: 767px)").matches) panel.current?.focus();
    else (configured ? input.current : panel.current)?.focus();
  }, [open]); // availability changes must not interrupt someone already reading or typing
  useLayoutEffect(() => {
    if (open && atBottom.current && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [open, turns]);
  useEffect(() => {
    if (!open || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const resize = () => {
      panel.current?.style.setProperty("--chat-viewport", viewport.height + "px");
      panel.current?.style.setProperty("--chat-keyboard", Math.max(0, innerHeight - viewport.height - viewport.offsetTop) + "px");
    };
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    resize();
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, [open]);

  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) requestAnimationFrame(() => launcher.current?.focus());
  };

  const send = async (question: string, retry = false) => {
    if (!configured || request.current || !question.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setRunning(true);
    atBottom.current = true;
    const previous = retry ? turns.slice(0, -1) : turns;
    const context = previous.filter((t) => t.phase === "done" && t.text).slice(-2).map((t) => ({
      question: t.question.slice(0, 360), answer: t.text.slice(0, 540),
    }));
    const replace = (next: Turn[]) => setThreads((state) => ({ ...state, [mode]: next }));
    let turn: Turn = { question, text: "", sources: [], phase: "waiting" };
    const patch = (update: Partial<Turn>) => {
      turn = { ...turn, ...update };
      replace([...previous, turn]);
    };
    patch({});
    if (!retry) setDraft("");
    try {
      const r = await fetch("/api/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, question, context }), signal: controller.signal,
      });
      if (!r.ok || !r.body) {
        const reply = await r.json().catch(() => ({}));
        throw new Error(reply.error || "AI 챗에 연결하지 못했어요.");
      }
      for await (const line of responseLines(r.body)) {
        if (!line.trim()) continue;
        controller.signal.throwIfAborted();
        const event = JSON.parse(line) as ChatEvent;
        if (event.type === "status") patch({ phase: "search" });
        if (event.type === "sources") patch({ sources: event.sources, phase: "answering" });
        if (event.type === "delta") patch({ text: turn.text + event.text, phase: "answering" });
        if (event.type === "done") patch({ phase: "done", text: event.text });
        if (event.type === "error") throw new Error(event.message);
      }
      if (turn.phase !== "done") throw new Error("응답 연결이 중간에 끊겼어요.");
    } catch (e) {
      if (controller.signal.aborted) patch({ phase: "stopped" });
      else patch({ phase: "error", error: e instanceof TypeError || e instanceof SyntaxError ? "응답을 읽지 못했어요." : (e as Error).message });
    } finally {
      request.current = null;
      setRunning(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft.trim());
  };
  const showSource = (source: Evidence) => {
    close(false);
    onOpen(source);
  };

  return createPortal(open ? (
    <section ref={panel} tabIndex={-1} id="refind-ai-chat" role="dialog" aria-labelledby="refind-ai-chat-title" className="rf-chat"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.stopPropagation(); close(); } }}>
      <header className="rf-chat-head">
        <MessageCircle size={17} aria-hidden />
        <h2 id="refind-ai-chat-title">AI 챗</h2>
        <span>Gemini</span>
        <button type="button" aria-label="새 대화" title="새 대화" disabled={running || !turns.length} onClick={() => {
          setThreads((s) => ({ ...s, [mode]: [] }));
          setDraft("");
          input.current?.focus();
        }}><RotateCcw size={16} /></button>
        <button type="button" aria-label="AI 챗 닫기" title="닫기" onClick={() => close()}><X size={19} /></button>
      </header>
      <div className="rf-chat-modes" role="group" aria-label="답변 범위">
        {(Object.keys(modes) as ChatMode[]).map((m) => <button type="button" key={m} aria-pressed={mode === m} disabled={running} onClick={() => {
          atBottom.current = true;
          setMode(m);
        }}>{modes[m]}</button>)}
      </div>
      <div ref={transcript} className="rf-chat-log" role="region" aria-label="대화"
        onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36; }}>
        {!configured && <p className="rf-chat-empty" role="status">Gemini 연결이 필요해요.</p>}
        {configured && !turns.length && <p className="rf-chat-empty">{mode === "library" ? "기억나는 단서로 자료함이나 NAS에 질문해 보세요." : "궁금한 걸 물어보세요."}</p>}
        {turns.map((t, i) => (
          <article className="rf-chat-turn" key={i}>
            <p className="rf-chat-question">{t.question}</p>
            {t.sources.length > 0 && <ul className="rf-chat-sources" aria-label="원문 후보">
              {t.sources.map((source) => <li key={source.n}>
                <button type="button" onClick={() => showSource(source)}>
                  <span>[{source.n}] {source.item.title}</span>
                  <small>{source.page ? `${source.page}쪽` : source.line ? `${source.line}줄` : "원문"} · {source.quote}</small>
                </button>
              </li>)}
            </ul>}
            {t.text && <p className="rf-chat-answer">{t.phase === "done" && t.sources.length
              ? <AnswerText text={t.text} byN={new Map(t.sources.map((s) => [s.n, s]))} onOpen={showSource} /> : t.text}</p>}
            {(!t.text || t.phase === "stopped") && ["waiting", "search", "answering", "stopped"].includes(t.phase) &&
              <p className="rf-chat-state" role="status">{t.phase === "stopped" ? "응답을 중지했어요." : t.phase === "search" ? "자료를 찾는 중…" : "답변을 기다리는 중…"}</p>}
            {t.error && <p className="rf-chat-state" role="alert">{t.error}</p>}
            {!running && i === turns.length - 1 && (t.phase === "stopped" || t.phase === "error") &&
              <button type="button" className="rf-chat-retry" onClick={() => void send(t.question, true)}>다시 시도</button>}
          </article>
        ))}
      </div>
      <form className="rf-chat-composer" onSubmit={submit}>
        <div className="rf-chat-input">
          <textarea ref={input} aria-label="AI 질문" value={draft} maxLength={CHAT_QUESTION_MAX} rows={2} disabled={!configured}
            placeholder={mode === "library" ? "기억나는 단서를 적으세요" : "질문을 입력하세요"} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }} />
          {running
            ? <button type="button" aria-label="응답 중지" title="응답 중지" onClick={() => request.current?.abort()}><Square size={16} /></button>
            : <button type="submit" aria-label="질문 보내기" title="질문 보내기" disabled={!configured || !draft.trim()}><ArrowUp size={20} /></button>}
        </div>
        <p>{mode === "library" ? "질문·최근 문답·찾은 발췌를 Google Gemini에 보내요." : "질문과 최근 문답만 Google Gemini에 보내요."}</p>
      </form>
    </section>
  ) : (
    <button ref={launcher} type="button" className="rf-chat-launch" aria-label="AI 챗 열기" title="AI 챗 (자료에 근거해 답해요)" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <MessageCircle size={19} aria-hidden /><span>AI 챗</span>
    </button>
  ), document.body);
}
