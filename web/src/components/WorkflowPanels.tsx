import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EvidenceRef } from "../../shared/evidence.ts";
import type { ContextEntry, ContextResponse, EvidenceBoard, EvidenceCard, HiddenSource, NamedWorkspace, WorkspaceState } from "../../shared/workflow.ts";
import type { BodyEditor } from "../bodyEditor.ts";
import { workflowApi } from "../api.ts";

const message = (error:unknown) => error instanceof Error ? error.message : "다시 시도해 주세요";
type OpenEvidence = (ref:EvidenceRef,page?:number|null) => void;
export type BoardDraft = EvidenceRef & { page?:number|null };
const date = (ms:number) => new Date(ms).toLocaleString("ko-KR");

export function WorkflowDialog({label,onClose,children}:{label:string;onClose:()=>void;children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="rf-workflow-dialog" aria-label={label}
    onCancel={event=>{event.preventDefault();onClose()}} onKeyDown={event=>{if(event.key==="Escape")event.stopPropagation()}}>
    <header><h2>{label}</h2><button className="rf-icon" aria-label="닫기" onClick={onClose}><X size={17}/></button></header>
    <div className="rf-workflow-body">{children}</div>
  </dialog>;
}
export function WorkspaceSessions({snapshot,restore}:{snapshot:()=>WorkspaceState;restore:(s:WorkspaceState)=>Promise<void>}) {
  const [rows,setRows] = useState<NamedWorkspace[]>([]);
  const [name,setName] = useState("");
  const [renaming,setRenaming] = useState<string|null>(null);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState("");
  async function run(task:()=>Promise<unknown>,refresh=true) {
    setBusy(true);
    setError("");
    try {
      await task();
      if (refresh) setRows(await workflowApi.sessions());
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  useEffect(()=>{void run(async()=>{})},[]);
  return <>
    <form className="rf-workflow-row" onSubmit={event=>{
      event.preventDefault();
      if (!name.trim()) return;
      void run(async()=>{
        if (renaming) await workflowApi.rename(renaming,name);
        else await workflowApi.save(name,snapshot());
        setName("");setRenaming(null);
      });
    }}>
      <input aria-label="작업 이름" placeholder="작업 이름" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>
      <button disabled={busy||!name.trim()}>{renaming?"이름 저장":"현재 작업 저장"}</button>
      {renaming&&<button type="button" onClick={()=>{setRenaming(null);setName("")}}>취소</button>}
    </form>
    {error&&<p role="alert">{error}</p>}
    {!busy&&!error&&!rows.length&&<p>저장한 작업이 없어요.</p>}
    {rows.map(row=><div className="rf-workflow-row" key={row.id}>
      <div className="rf-workflow-title"><strong>{row.name}</strong><small>{row.workspace.tabs.length}개 탭 · {date(row.updatedAt)}</small></div>
      <button disabled={busy} onClick={()=>void run(()=>restore(row.workspace),false)}>재개</button>
      <button disabled={busy} onClick={()=>{setRenaming(row.id);setName(row.name)}}>이름 변경</button>
      <button disabled={busy} onClick={()=>void run(()=>workflowApi.removeSession(row.id))}>삭제</button>
    </div>)}
  </>;
}

export function EvidenceBoards({draft,onOpen,onSaved}:{draft?:BoardDraft;onOpen:OpenEvidence;onSaved?:()=>void}) {
  const [boards,setBoards] = useState<EvidenceBoard[]>([]);
  const [id,setId] = useState("");
  const [cards,setCards] = useState<EvidenceCard[]>([]);
  const [name,setName] = useState("");
  const [comment,setComment] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  async function run(task:()=>Promise<unknown>) {
    setBusy(true);setError("");
    try { await task(); } catch(e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  useEffect(()=>{
    let current = true;
    workflowApi.boards().then(rows=>{
      if (!current) return;
      setBoards(rows);
      setId(rows[0]?.id??"");
    },e=>{if(current)setError(message(e))});
    return ()=>{current=false};
  },[]);
  useEffect(()=>{
    let current=true;
    setCards([]);
    if(id) workflowApi.cards(id).then(rows=>{if(current)setCards(rows)},e=>{if(current)setError(message(e))});
    return ()=>{current=false};
  },[id]);
  async function changeCard(task:()=>Promise<void>) {
    await run(async()=>{ await task();setCards(await workflowApi.cards(id)); });
  }
  return <>
    {draft && <blockquote>{draft.quote || (draft.page ? `${draft.page}쪽 원문 참조` : "원본 이미지 참조")}</blockquote>}
    <div className="rf-workflow-row">
      <label>보드 <select value={id} aria-label="근거 보드 선택" onChange={e=>setId(e.target.value)} disabled={busy||!boards.length}>
        {!boards.length&&<option value="">보드 없음</option>}{boards.map(board=><option value={board.id} key={board.id}>{board.name}</option>)}
      </select></label>
    </div>
    <form className="rf-workflow-row" onSubmit={e=>{
      e.preventDefault();
      if (!name.trim()) return;
      void run(async()=>{
        const board=await workflowApi.newBoard(name);
        setBoards(old=>[board,...old]);setId(board.id);setName("");
      });
    }}>
      <input aria-label="새 보드 이름" placeholder="새 보드 이름" value={name} maxLength={80} onChange={e=>setName(e.target.value)}/>
      <button disabled={busy||!name.trim()}>보드 만들기</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {draft ? <form className="rf-workflow-row" onSubmit={e=>{
      e.preventDefault();
      if (!id)return;
      void run(async()=>{await workflowApi.addCard(id,{...draft,comment});onSaved?.()});
    }}>
      <input aria-label="코멘트" placeholder="코멘트 (선택)" value={comment} maxLength={2000} onChange={e=>setComment(e.target.value)}/>
      <button disabled={busy||!id}>근거 저장</button>
    </form> : <>
      {id&&!cards.length&&!error&&<p>모은 근거가 없어요. 메모나 원문에서 문장을 선택하고 근거에 추가하세요.</p>}
      {cards.map((card,index)=><article key={card.id} className="rf-workflow-entry">
        <div className="rf-workflow-row">
          <strong className="rf-workflow-title">{card.title}{card.page ? ` · ${card.page}쪽` : ""}</strong>
          <button disabled={busy} onClick={()=>onOpen(card.anchor,card.page)}>원문 열기</button>
        </div>
        {card.status&&card.status!=="current"&&<small>{({
          changed:"원문 수정됨",unresolved:"원문 위치 확인 불가",missing:"원본 없음",offline:"NAS 오프라인",unavailable:"원문 연결 실패",
        })[card.status]}</small>}
        <blockquote>{card.anchor.quote ?? (card.page ? `${card.page}쪽 원문 참조` : "원본 이미지 참조")}</blockquote>
        <form className="rf-workflow-row" onSubmit={e=>{
          e.preventDefault();
          const value=String(new FormData(e.currentTarget).get("comment")??"");
          void changeCard(()=>workflowApi.editCard(card.id,{comment:value}));
        }}>
          <input name="comment" aria-label={card.title+" 코멘트"} defaultValue={card.comment} maxLength={2000}/>
          <button disabled={busy}>코멘트 저장</button>
        </form>
        <div className="rf-workflow-row">
          <button aria-label="위로" disabled={busy||index===0} onClick={()=>void changeCard(()=>workflowApi.editCard(card.id,{direction:-1}))}><ArrowUp size={14}/></button>
          <button aria-label="아래로" disabled={busy||index===cards.length-1} onClick={()=>void changeCard(()=>workflowApi.editCard(card.id,{direction:1}))}><ArrowDown size={14}/></button>
          <button disabled={busy} onClick={()=>void changeCard(()=>workflowApi.removeCard(card.id))}>보드에서 빼기</button>
        </div>
      </article>)}
    </>}
  </>;
}

export function WorkContext({noteId,exclude,onOpen,onMap}:{noteId:string;exclude?:string|null;onOpen:OpenEvidence;onMap:(id:string)=>void}) {
  const [selection,setSelection] = useState("");
  const [data,setData] = useState<ContextResponse|null>(null);
  const [hidden,setHidden] = useState<HiddenSource[]|null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(false);
  const [tick,setTick] = useState(0);
  const [paused,setPaused] = useState(()=>localStorage.getItem("refind-context-paused")==="1");
  useEffect(()=>{
    const selected = () => {
      const el = document.querySelector<BodyEditor>("main .cm-content");
      if (el && document.activeElement === el)
        setSelection(el.value.slice(el.selectionStart,el.selectionEnd).trim().slice(0,1500));
    };
    selected();
    document.addEventListener("selectionchange",selected);
    return ()=>document.removeEventListener("selectionchange",selected);
  },[noteId]);
  useEffect(()=>{
    if (paused) return;
    setLoading(true);setError("");
    const controller = new AbortController();
    const timer = setTimeout(()=>{
      workflowApi.context(noteId,selection,controller.signal,exclude).then(result=>{
        if(!controller.signal.aborted){setData(result);setLoading(false)}
      },e=>{
        if(!controller.signal.aborted){setError(message(e));setLoading(false)}
      });
    },600);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[noteId,selection,tick,paused,exclude]);
  const listHidden = () => workflowApi.hidden().then(setHidden,e=>setError(message(e)));
  function entry(row:ContextEntry) {
    return <article className="rf-workflow-entry" key={row.item.id}>
      <strong>{row.item.title}</strong><small>{row.item.where.label} · {row.matched.join(", ")}</small>
      <blockquote>{row.snippet}</blockquote>
      <div className="rf-workflow-row"><button onClick={()=>onOpen(row.anchor)}>원문 열기</button>
        <button onClick={()=>onMap(row.item.id)}>지도에서 찾기</button></div>
    </article>;
  }
  return <div className="rf-workflow-body">
    <div className="rf-workflow-row">
      <label><input type="checkbox" checked={!paused} onChange={e=>{setPaused(!e.target.checked);localStorage.setItem("refind-context-paused",e.target.checked?"0":"1")}}/> 자동 추천</label>
      <button onClick={()=>hidden?setHidden(null):void listHidden()}>{hidden?"숨김 목록 닫기":"숨긴 자료"}</button>
    </div>
    {error&&<p role="alert">{error} <button onClick={()=>setTick(x=>x+1)}>다시 확인</button></p>}
    {hidden&&(!hidden.length?<p>숨긴 자료가 없어요.</p>:hidden.map(row=><div className="rf-workflow-row" key={row.id}>
      <span className="rf-workflow-title">{row.title}</span><small>{row.until?date(row.until)+"까지":"계속 숨김"}</small>
      <button onClick={()=>void workflowApi.unhide(row.id).then(()=>{setTick(x=>x+1);return listHidden()},e=>setError(message(e)))}>숨김 해제</button>
    </div>))}
    {!paused&&loading&&<p role="status">원문에서 관련 구절을 찾는 중이에요.</p>}
    {!paused&&!loading&&data?.partial&&<p>Karakeep 연결이 끊겨 메모와 NAS만 확인했어요.</p>}
    {!paused&&!loading&&!error&&data?.related.length===0&&!data.older&&<p>관련 구절이 있는 자료를 찾지 못했어요.</p>}
    {!paused&&!loading&&data?.related.map(entry)}
    {!paused&&!loading&&data?.older&&<section>
      <h3>예전에 저장한 관련 자료</h3>
      {entry(data.older)}
      <div className="rf-workflow-row">{([["지금은 필요 없음",false],["다시 표시 안 함",true]] as const).map(([label,forever])=><button key={label} onClick={()=>void workflowApi.hide(data.older!.item.id,forever).then(()=>{
        setData(before=>before?{...before,older:null}:null);
        if(hidden)void listHidden();
      },e=>setError(message(e)))}>{label}</button>)}</div>
    </section>}
  </div>;
}
