import { useEffect, useState } from "react";
import { BookOpen, NotebookPen, Search } from "lucide-react";
import { api, notesApi, projectsApi, type ProjectHit } from "../api";
import type { Item } from "../../shared/types";
import type { NoteSummary } from "../../shared/notes";
import { KIND, Segs } from "./ui";

export default function QuickResults({query,openNote,openItem,openDoc}:{query:string;openNote:(id:string)=>void;openItem:(it:Item)=>void;openDoc:(d:ProjectHit)=>void}) {
  const [result,setResult]=useState<{query:string;items:Item[];notes:NoteSummary[];docs:ProjectHit[];error:boolean}|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    const timer=setTimeout(async()=>{
      const [items,notes,docs]=await Promise.allSettled([api.items(query,abort.signal),notesApi.list(query,{limit:5,signal:abort.signal}),projectsApi.search(query,abort.signal)]);
      if(!abort.signal.aborted)setResult({query,items:items.status==="fulfilled"?items.value.slice(0,8):[],notes:notes.status==="fulfilled"?notes.value.notes:[],docs:docs.status==="fulfilled"?docs.value.docs:[],error:items.status==="rejected"||notes.status==="rejected"});
    },200);
    return ()=>{clearTimeout(timer);abort.abort()};
  },[query]);
  if(result?.query!==query)return <p role="status" className="desk-quick-msg">검색 중…</p>;
  return <div className="desk-quick" onKeyDown={e=>{
    if(!["ArrowDown","ArrowUp"].includes(e.key))return;
    const buttons=Array.from(e.currentTarget.querySelectorAll("button"));
    const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();if(i===0&&e.key==="ArrowUp")e.currentTarget.closest("form")?.querySelector("input")?.focus();
    else buttons[Math.max(0,Math.min(buttons.length-1,i+(e.key==="ArrowDown"?1:-1)))]?.focus();
  }}>
    {result.notes.map(n=><button type="button" data-recent key={n.id} onClick={()=>openNote(n.id)}><NotebookPen size={16}/><span><b>{n.title||"제목 없는 메모"}</b><small>{n.snippet?.text}</small></span></button>)}
    {result.items.map(it=>{const Icon=KIND[it.kind].Icon;return <button type="button" data-recent data-source-id={it.id} key={it.id} onClick={()=>openItem(it)}><Icon size={16}/><span><b>{it.title}</b><small>{it.passage?<Segs segs={it.passage.segs}/>:it.where.label}</small></span></button>})}
    {result.docs.map(d=><button type="button" data-recent data-doc-id={d.docId} key={d.docId} onClick={()=>openDoc(d)}><BookOpen size={16}/><span><b>{d.path}</b><small>{d.project} · 프로젝트 문서{d.match?` · ${d.match.line}줄 ${d.match.text}`:""}</small></span></button>)}
    {result.error && <p role="alert">일부 저장소를 검색하지 못했어요.</p>}
    {!result.error&&!result.items.length&&!result.notes.length&&!result.docs.length&&<p>일치하는 자료가 없어요.</p>}
    <button type="submit" data-recent className="desk-quick-all"><Search size={16}/><span><b>모든 결과 보기</b><small>결과 목록·지도·원문을 한 탭에서 · Enter</small></span></button>
  </div>;
}
