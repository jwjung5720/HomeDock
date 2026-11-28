import { useState } from "react";
import { ArrowUpRight, FilePenLine, ScanText } from "lucide-react";
import { QuickNote } from "./Home";

export default function DeskDraft({onNew,creating,search}:{onNew:(body?:string)=>Promise<boolean>;creating:boolean;search:()=>void}) {
  const [date] = useState(()=>new Date().toLocaleDateString("ko-KR",{year:"numeric",month:"long",day:"numeric"}));
  return <section className="desk-draft">
    <div className="desk-path"><FilePenLine size={15}/> 작업 공간 <span>/</span> 작성 데스크</div>
    <div className="desk-manuscript"><div className="desk-dateline"><span>{date}</span><i/></div>
      <h1>무제 메모</h1>
      <QuickNote onNew={onNew} creating={creating}/>
      <button className="desk-lookup" onClick={search}><ScanText size={17}/> 참고할 원문 찾기 <ArrowUpRight size={14}/></button>
    </div>
  </section>;
}
