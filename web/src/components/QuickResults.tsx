import { useEffect, useRef, useState } from "react";
import { BookOpen, NotebookPen, Search } from "lucide-react";
import { api, notesApi, projectsApi, type ProjectHit } from "../api";
import type { Evidence, Item } from "../../shared/types";
import type { NoteSummary } from "../../shared/notes";
import { looksLikeQuestion } from "../../shared/question";
import { AskRow, QuickAnswer, runAsk, type Asked } from "./QuickAnswer";
import { KIND, Segs } from "./ui";

type Store="자료"|"메모"|"프로젝트 문서";

export default function QuickResults({query,openNote,openItem,openDoc,besideNote,ai,openEvidence}:{query:string;openNote:(id:string)=>void;openItem:(it:Item)=>void;openDoc:(d:ProjectHit)=>void;besideNote?:boolean;ai?:boolean;openEvidence?:(e:Evidence)=>void}) {
  // which of the three stores could not be searched: "no results" is only said when all three answered
  const [result,setResult]=useState<{query:string;items:Item[];notes:NoteSummary[];docs:ProjectHit[];failed:Store[]}|null>(null);
  const [attempt,setAttempt]=useState(0);
  const [retrying,setRetrying]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    const timer=setTimeout(async()=>{
      const [items,notes,docs]=await Promise.allSettled([api.items(query,abort.signal),notesApi.list(query,{limit:5,signal:abort.signal}),projectsApi.search(query,abort.signal)]);
      if(abort.signal.aborted)return;
      const failed=([["자료",items],["메모",notes],["프로젝트 문서",docs]] as const).filter(([,r])=>r.status==="rejected").map(([n])=>n);
      setResult({query,items:items.status==="fulfilled"?items.value.slice(0,8):[],notes:notes.status==="fulfilled"?notes.value.notes:[],docs:docs.status==="fulfilled"?docs.value.docs:[],failed});
      setRetrying(false);
    },attempt?0:200);
    return ()=>{clearTimeout(timer);abort.abort()};
  },[query,attempt]);
  useEffect(()=>setRetrying(false),[query]);
  // an AI answer is asked for only by picking "AI에게 묻기" (never while typing); it belongs to the text it was asked with
  const [asked,setAsked]=useState<Asked|null>(null);
  const live=useRef(query);live.current=query;
  const ask=()=>void runAsk(query,a=>{if(live.current===a.query)setAsked(a)});
  const answer=ai&&openEvidence&&asked?.query===query?asked:null;
  const askRow=ai&&openEvidence&&!answer?<AskRow onAsk={ask}/>:null;
  // a question or a description puts the row first; plain search words keep the results first
  const asking=looksLikeQuestion(query);
  if(result?.query!==query)return <p role="status" className="desk-quick-msg">검색 중…</p>;
  return <div className="desk-quick" onKeyDown={e=>{
    if(!["ArrowDown","ArrowUp"].includes(e.key))return;
    const buttons=Array.from(e.currentTarget.querySelectorAll("button"));
    const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();if(i===0&&e.key==="ArrowUp")e.currentTarget.closest("form")?.querySelector("input")?.focus();
    else buttons[Math.max(0,Math.min(buttons.length-1,i+(e.key==="ArrowDown"?1:-1)))]?.focus();
  }}>
    {answer&&<QuickAnswer asked={answer} onRetry={ask} onOpen={openEvidence!}/>}
    {asking&&askRow}
    {result.notes.map(n=><button type="button" data-recent key={n.id} onClick={()=>openNote(n.id)}><NotebookPen size={16}/><span><b>{n.title||"제목 없는 메모"}</b><small>{n.snippet?.text}</small></span></button>)}
    {result.items.map(it=>{const Icon=KIND[it.kind].Icon;return <button type="button" data-recent data-source-id={it.id} key={it.id} onClick={()=>openItem(it)}><Icon size={16}/><span><b>{it.title}</b><small>{it.passage?<Segs segs={it.passage.segs}/>:it.where.label}</small></span></button>})}
    {result.docs.map(d=><button type="button" data-recent data-doc-id={d.docId} key={d.docId} onClick={()=>openDoc(d)}><BookOpen size={16}/><span><b>{d.path}</b><small>{d.project} · 프로젝트 문서{d.match?` · ${d.match.line}줄 ${d.match.text}`:""}</small></span></button>)}
    {result.failed.length>0 && <p role="alert" className="desk-quick-fail">
      {result.failed.length===3?"자료·메모·프로젝트 문서를 모두":result.failed.join("·")+"를"} 검색하지 못했어요{result.failed.length<3?". 나머지 결과는 위에 있어요":""}.
      <button type="button" disabled={retrying} onClick={()=>{setRetrying(true);setAttempt(a=>a+1)}}>{retrying?"다시 찾는 중…":"다시 시도"}</button>
    </p>}
    {!result.failed.length&&!result.items.length&&!result.notes.length&&!result.docs.length&&<p>일치하는 자료가 없어요.</p>}
    {!asking&&askRow}
    <button type="submit" data-recent className="desk-quick-all"><Search size={16}/><span><b>모든 결과 보기</b><small>{besideNote?"쓰던 메모 옆에 결과 목록을 열어요 · Enter":"결과 목록·지도·원문을 한 탭에서 · Enter"}</small></span></button>
  </div>;
}
