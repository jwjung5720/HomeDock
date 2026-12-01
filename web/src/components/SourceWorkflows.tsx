import { useState } from "react";
import type { DuplicateCandidate, WatchDiff, WatchStatus } from "../../shared/workflow.ts";
import { workflowApi } from "../api.ts";

const REASON = {bytes:"파일 내용 완전 동일",url:"같은 URL",similar:"내용 유사 · 검토 필요"};
const WATCH: Record<WatchStatus,string> = {
  checking:"확인 중",baseline:"기준 버전 저장",changed:"변경됨",unchanged:"변경 없음",offline:"NAS 오프라인",
  missing:"원본 없음",failed:"확인 실패", "extractor-changed":"추출 방식이 바뀌었어요",
};
const msg = (e:unknown)=>e instanceof Error?e.message:"다시 시도해 주세요";

export function DuplicateReview({id,onOpen}:{id:string;onOpen:(id:string)=>void}) {
  const [rows,setRows] = useState<DuplicateCandidate[]|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  async function run(work:()=>Promise<unknown>) {
    setBusy(true);setError("");
    try {await work();setRows(await workflowApi.duplicates(id));}
    catch(e){setError(msg(e))}
    finally{setBusy(false)}
  }
  return <section aria-label="중복 후보" className="rf-workflow-inline">
    <button disabled={busy} onClick={()=>rows?setRows(null):void run(async()=>{})}>{rows?"중복 후보 닫기":"중복 후보 보기"}</button>
    {busy&&<small role="status">후보 확인 중</small>}
    {error&&<p role="alert">{error}</p>}
    {rows?.length===0&&<p>중복 후보가 없어요.</p>}
    {rows?.map(row=><div className="rf-workflow-entry" key={row.node.id}>
      <small>{row.verdict==="distinct"?"서로 다른 자료":row.verdict==="later"?"검토 보류":row.verdict==="candidate"?"후보로 표시":REASON[row.reason]}</small>
      <button onClick={()=>onOpen(row.node.id)}>{row.node.title}</button>
      <label>판정 <select aria-label={row.node.title+" 중복 판정"} disabled={busy} value={row.verdict??""}
        onChange={e=>{const verdict=(e.target.value||null) as DuplicateCandidate["verdict"];void run(()=>workflowApi.reviewDuplicate(id,row.node.id,verdict))}}>
        <option value="">미판정</option><option value="candidate">중복 후보로 표시</option>
        <option value="distinct">서로 다른 자료</option><option value="later">나중에 확인</option>
      </select></label>
    </div>)}
  </section>;
}
export function SourceWatch({id,web}:{id:string;web:boolean}) {
  const [state,setState]=useState<Awaited<ReturnType<typeof workflowApi.watch>>|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [diff,setDiff]=useState<WatchDiff|null>(null);
  const [before,setBefore]=useState("");
  const [after,setAfter]=useState("");
  async function run(task:()=>ReturnType<typeof workflowApi.watch>) {
    setBusy(true);setError("");
    try {
      const next=await task();setState(next);setDiff(null);
      setBefore(next.revisions[1]?.revision??"");setAfter(next.revisions[0]?.revision??"");
    } catch(e){setError(msg(e))}
    finally{setBusy(false)}
  }
  return <section aria-label="변경 추적" className="rf-workflow-inline">
    {!state&&<button disabled={busy} onClick={()=>void run(()=>workflowApi.watch(id))}>변경 이력</button>}
    {state&&<>
      <div className="rf-workflow-row">
        <button disabled={busy} onClick={()=>void run(()=>workflowApi.enableWatch(id,!state.enabled))}>{state.enabled?"변경 추적 끄기":"변경 추적 켜기"}</button>
        {state.enabled&&<button disabled={busy} onClick={()=>void run(()=>workflowApi.checkWatch(id))}>지금 확인</button>}
      </div>
      {busy&&<small role="status">확인 중</small>}
      {state.status&&<p>{WATCH[state.status]} {state.checkedAt&&<small>{new Date(state.checkedAt).toLocaleString("ko-KR")}</small>}</p>}
      {state.enabled&&web&&<small>공개 HTTPS 웹페이지를 하루 한 번 확인해요.</small>}
      {state.revisions.length>=2&&<form className="rf-workflow-row" onSubmit={e=>{
        e.preventDefault();setError("");setBusy(true);
        void workflowApi.diff(id,before,after).then(setDiff,error=>setError(msg(error))).finally(()=>setBusy(false));
      }}>
        <select aria-label="이전 버전" value={before} onChange={e=>setBefore(e.target.value)}>
          {state.revisions.map(row=><option key={row.revision} value={row.revision}>{new Date(row.recordedAt).toLocaleString("ko-KR")}</option>)}
        </select>
        <select aria-label="이후 버전" value={after} onChange={e=>setAfter(e.target.value)}>
          {state.revisions.map(row=><option key={row.revision} value={row.revision}>{new Date(row.recordedAt).toLocaleString("ko-KR")}</option>)}
        </select>
        <button disabled={busy||before===after}>버전 비교</button>
      </form>}
      {diff&&(diff.lines?<pre className="rf-workflow-diff">{diff.lines.map((row,index)=>row.kind==="skip"
        ? <span key={index} className="text-muted-foreground">{`… ${row.count}줄 유지\n`}</span>
        : <span key={index} className={row.kind==="add"?"text-ok":row.kind==="del"?"text-bad":""}>{`${row.kind==="add"?"+":row.kind==="del"?"−":" "} ${row.text}\n`}</span>)}</pre>
        : <div className="rf-workflow-row"><pre className="rf-workflow-diff">{diff.before}</pre><pre className="rf-workflow-diff">{diff.after}</pre></div>)}
    </>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
