import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, FilePenLine, ScanText } from "lucide-react";
import { QuickNote } from "./Home";
import { readDesk, writeDesk } from "../deskStore";


export default function DeskDraft({onNew,creating,search}:{onNew:(body?:string,title?:string)=>Promise<boolean>;creating:boolean;search:()=>void}) {
  const [date] = useState(()=>new Date().toLocaleDateString("ko-KR",{year:"numeric",month:"long",day:"numeric"}));
  // the title of the note about to be written; kept for this tab like the body draft
  const [title,setTitle] = useState(()=>readDesk("title"));
  const ref = useRef<HTMLTextAreaElement>(null);
  const edit = (value:string) => {
    const one = value.replace(/[\r\n\t]+/g," ");
    setTitle(one);
    writeDesk("title",one);
  };
  // opening the desk on a computer: the caret is already in the text, ready to type (not on a phone, where it
  // would throw up the keyboard over the page)
  useEffect(() => {
    if (!matchMedia("(pointer: fine)").matches || (document.activeElement && document.activeElement !== document.body)) return;
    const el = document.getElementById("home-note") as HTMLTextAreaElement | null;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const create = async (body?:string) => {
    const ok = await onNew(body,title);
    if (ok) edit("");
    return ok;
  };
  return <section className="desk-draft">
    <div className="desk-path"><FilePenLine size={15}/> 작업 공간 <span>/</span> 작성 데스크</div>
    <div className="desk-manuscript"><div className="desk-dateline"><span>{date}</span><i/></div>
      <h1><textarea ref={ref} rows={1} value={title} placeholder="제목 (비워 두면 첫 줄로 지어요)" aria-label="메모 제목" className="desk-title"
        onChange={e=>edit(e.target.value)}
        onKeyDown={e=>{ if(e.key==="Enter"&&!e.nativeEvent.isComposing){ e.preventDefault(); document.getElementById("home-note")?.focus(); } }}/></h1>
      <QuickNote onNew={create} creating={creating}/>
      <button className="desk-lookup" onClick={search}><ScanText size={17}/> 참고할 원문 찾기 <ArrowUpRight size={14}/></button>
    </div>
  </section>;
}
