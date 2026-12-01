import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rename, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";

const build=resolve(process.env.WORKFLOW_BUILD??".");
const data=await mkdtemp(join(tmpdir(),"refind-flow-test-"));
const nas=join(data,"nas"), original=join(nas,"전시 계획.txt");
await mkdir(nas);
await symlink(join(build,"dist"),join(data,"dist"));
const line="전시 홍보 버퍼 실험 계획과 공개 시연을 확인한다.";
await writeFile(original,line+"\n변경 전");
await writeFile(join(nas,"내용 같은 사본.txt"),line+"\n변경 전");
const items=new Map();
const old="2022-12-01T00:00:00.000Z", recent=new Date().toISOString();
const assetContents=new Map();
const make=(id,title,content,createdAt=recent)=>({id,title,content,createdAt,modifiedAt:null,tags:[],assets:[],summary:null});
const pdfWords="전시 홍보 12쪽에서 읽은 독립 문장.";
const pdfBody=Array.from({length:12},(_,n)=>(n===11?pdfWords:"중복되는 안내 문장")+ `\n----------------Page (${n}) Break----------------\n`).join("");
items.set("mock_pdf", make("mock_pdf","전시 홍보 안내.pdf",{type:"asset",assetType:"pdf",assetId:"pdf0",fileName:"전시 홍보 안내.pdf",content:pdfBody}));
items.set("mock_web", make("mock_web","오래 보관한 전시 홍보 웹페이지",{type:"link",url:"https://example.com/",crawlStatus:"success",htmlContent:"<p>전시 홍보 자료를 일찍 준비한다.</p>"},old));
let nextId=0, denied=false, failAttachment=false, delayCreate=false;
const kk=createServer(async(req,res)=>{
  const u=new URL(req.url,"http://internal");
  const path=u.pathname.replace(/^\/api\/v1/,"");
  const out=(status,value)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(value));};
  if(denied)return out(401,{error:"test denial"});
  if(path==="/users/me")return out(200,{id:"tester"});
  if(path==="/assets"&&req.method==="POST") {
    for await(const _ of req){}
    const assetId="asset_"+ ++nextId;
    assetContents.set(assetId,"이미지 설명 · 전시 홍보");
    return out(201,{assetId});
  }
  if(u.pathname.startsWith("/api/assets/")){res.writeHead(200,{"content-type":"application/octet-stream"});return res.end("fixture-asset:"+u.pathname)}
  if(path==="/bookmarks"&&req.method==="POST"){
    const chunks=[];for await(const part of req)chunks.push(part);
    const x=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if(delayCreate) await pause(50);
    if(x.type==="asset"&&failAttachment)return out(503,{error:"asset attached step failed"});
    const prev=[...items.values()].find(row=>x.type==="link"&&row.content.url===x.url);
    if(prev)return out(200,prev);
    const id="db_"+ ++nextId;
    const c=x.type==="link"?{...x,crawlStatus:"success",htmlContent:"<p>새 링크에서 가져온 본문</p>"}:
      x.type==="asset"?{...x,content:assetContents.get(x.assetId)}:x;
    const item=make(id,x.title??x.fileName??x.url??id,c);
    items.set(id,item);return out(201,item);
  }
  if(path==="/bookmarks"||path==="/bookmarks/search"){
    const q=(u.searchParams.get("q")??"").toLowerCase();
    const bookmarks=[...items.values()].filter(item=>!q||q.split(/\s+/).some(word=>JSON.stringify(item).toLowerCase().includes(word)));
    return out(200,{bookmarks,nextCursor:null});
  }
  const id=path.match(/^\/bookmarks\/([^/]+)$/)?.[1];
  if(id&&items.has(id)){
    if(req.method==="PATCH"){for await(const _ of req){}}
    return out(200,items.get(id));
  }
  return out(404,{error:"missing"});
});
kk.listen(0,"127.0.0.1");
await once(kk,"listening");
const port=Number(process.env.WORKFLOW_PORT??15302), base="http://127.0.0.1:"+port;
let server, browser, context, stderr="";
async function stop(){
  if(server&&server.exitCode===null){server.kill();await once(server,"exit")}
}
async function start(){
  server=spawn(process.execPath,[join(build,"build/server/index.js")],{cwd:data,env:{...process.env,
    NODE_ENV:"production",HOST:"127.0.0.1",PORT:String(port),KARAKEEP_URL:"http://127.0.0.1:"+kk.address().port,
    KARAKEEP_API_KEY:"isolated",REFIND_DATA_DIR:join(data,"state"),NAS_ROOTS:"읽기전용="+nas,
  },stdio:["ignore","ignore","pipe"]});
  server.stderr.on("data",part=>stderr+=String(part));
  for(let i=0;i<150;i++){
    if(server.exitCode!==null)throw Error(stderr);
    if(await fetch(base+"/api/health").then(r=>r.ok,()=>false))return;
    await pause(60);
  }
  throw Error("isolated ReFind not listening "+stderr);
}
async function api(path,method="GET",payload){
  const response=await fetch(base+"/api/"+path,{
    method,headers:{"content-type":"application/json"},body:payload===undefined?undefined:JSON.stringify(payload),
  });
  const result=await response.json();
  assert(response.ok,`${method} ${path}: ${response.status} ${JSON.stringify(result)}`);
  return result;
}
async function captureFile(name,mime,bytes){
  const response=await fetch(base+"/api/ingest/file",{method:"POST",body:bytes,headers:{"x-file-name":encodeURIComponent(name),"content-type":mime}});
  assert.equal(response.status,202);return response.json();
}
async function waitNas(){
  for(let i=0;i<80;i++){
    const files=(await api("nas/search?q="+encodeURIComponent("실험"))).items;
    if(files.length>=2)return files;
    await pause(120);
  }
  throw Error("NAS files not indexed "+stderr);
}

try{
  await start();
  const files=await waitNas();
  const nasId=files.find(file=>file.title==="전시 계획.txt").id;

  delayCreate=true;
  const payload={text:"직접 저장된 단서",title:"빠른 저장 텍스트",comment:"테스트 메모",requestId:"capture-text-one"};
  const saves=await Promise.all([api("ingest/text","POST",payload),api("ingest/text","POST",payload)]);
  assert.equal(saves[0].id,saves[1].id);
  assert.equal(items.get(saves[0].bookmarkId).content.note,payload.comment);
  assert.equal((await api("ingest/text","POST",payload)).id,saves[0].id);
  delayCreate=false;
  const link=await api("ingest/url","POST",{url:"https://example.com/?test=1"});
  assert(link.bookmarkId);
  assert.equal((await api("ingest/url","POST",{url:"https://example.com/?test=1"})).duplicate,"url");
  assert.notEqual((await api("ingest/url","POST",{url:"https://example.com/?test=2"})).bookmarkId,link.bookmarkId);
  assert((await captureFile("일치.pdf","application/pdf",Buffer.from("%PDF-1.7 test"))).bookmarkId);
  assert((await captureFile("캡처.png","image/png",Buffer.from([137,80,78,71,13,10]))).bookmarkId);
  failAttachment=true;
  const partial=await captureFile("실패.png","image/png",Buffer.from([137,80,78,71,72]));
  assert.equal(partial.state,"failed");
  assert.equal(partial.bookmarkId,null);
  failAttachment=false;
  const stagedAssets=assetContents.size;
  assert((await captureFile("실패.png","image/png",Buffer.from([137,80,78,71,72]))).bookmarkId);
  assert.equal(assetContents.size,stagedAssets);
  denied=true;
  assert.equal((await api("ingest/url","POST",{url:"https://example.com/?denied=1"})).state,"failed");
  denied=false;
  assert((await api("library/all?fresh=1")).items.some(row=>row.id===link.bookmarkId));
  console.log("Capture: four input types, identical request, duplicate/query-sensitive URL, authorization failure, and partial upload verified");

  const note=await api("notes","POST",{title:"전시 홍보",body:"전시 홍보 실험 계획을 메모한다."});
  const contextResult=await api("work-context","POST",{noteId:note.id,selection:"전시 홍보"});
  assert(contextResult.related.some(x=>x.item.id==="mock_pdf"));
  assert.equal(contextResult.older?.item.id,"mock_web");
  assert(contextResult.related.every(x=>x.snippet.includes("전시 홍보")));
  await api("resurface-hidden/mock_web","PUT",{forever:false});
  assert.equal((await api("work-context","POST",{noteId:note.id,selection:"전시 홍보"})).older,null);
  assert((await api("resurface-hidden"))[0].until>Date.now());
  await api("resurface-hidden/mock_web","PUT",{forever:true});
  assert.equal((await api("resurface-hidden"))[0].until,null);
  await api("resurface-hidden/mock_web","DELETE");
  assert.equal((await api("work-context","POST",{noteId:note.id,selection:"축구장 고슴도치"})).related.length,0);

  const duplicates=await api("duplicates/"+nasId);
  const copy=duplicates.find(row=>row.node.title==="내용 같은 사본.txt");
  assert.equal(copy?.reason,"bytes");
  await api("duplicates/"+nasId,"PUT",{other:copy.node.id,distinct:true});
  assert((await api("duplicates/"+nasId)).some(row=>row.node.id===copy.node.id&&row.distinct));

  browser=await chromium.connectOverCDP(process.env.CDP_URL||"http://127.0.0.1:9333");
  context=await browser.newContext({viewport:{width:1440,height:900},locale:"ko-KR"});
  const page=await context.newPage();
  page.setDefaultTimeout(7000);
  const pageErrors=[];
  page.on("pageerror",e=>pageErrors.push(e.message));
  await page.goto(base+"/#view=notes&note="+note.id);
  await page.getByRole("textbox",{name:"본문 (Markdown)"}).waitFor();
  const command=async name=>{
    await page.keyboard.press("Control+k");
    const search=page.getByRole("textbox",{name:"검색",exact:true});
    await search.fill(name);
    await page.getByRole("search",{name:"메모와 자료 검색"}).getByRole("button",{name,exact:true}).click();
  };
  await command("관련 자료");
  await page.getByText("예전에 저장한 관련 자료",{exact:true}).waitFor();
  await page.getByRole("button",{name:"지금은 필요 없음"}).click();
  await page.getByText("예전에 저장한 관련 자료",{exact:true}).waitFor({state:"hidden"});

  await page.evaluate(()=>{location.hash="#view=all&open=mock_pdf&page=12"});
  await page.getByRole("spinbutton",{name:"PDF 쪽 번호"}).waitFor();
  assert.equal(await page.getByRole("spinbutton",{name:"PDF 쪽 번호"}).inputValue(),"12");
  await page.getByRole("button",{name:"근거에 추가",exact:true}).click();
  const add=page.getByRole("dialog",{name:"근거에 추가"});
  await add.getByRole("textbox",{name:"새 보드 이름"}).fill("발표 근거");
  await add.getByRole("button",{name:"보드 만들기"}).click();
  await add.getByRole("textbox",{name:"코멘트"}).fill("12쪽 원본을 확인");
  await add.getByRole("button",{name:"근거 저장"}).click();
  await add.waitFor({state:"hidden"});
  const boards=await api("evidence-boards");
  const boardId=boards[0].id;
  const saved=await api("evidence-boards/"+boardId+"/cards");
  assert.equal(saved[0].page,12);
  const pdfRaw=await api("text/mock_pdf");
  const startAt=pdfRaw.text.indexOf(pdfWords);
  const card=await api("evidence-boards/"+boardId+"/cards","POST",{itemId:"mock_pdf",revision:pdfRaw.revision,start:startAt,end:startAt+pdfWords.length,quote:pdfWords});
  assert.equal(card.page,12);
  const noteQuote=note.body.slice(0,5);
  await api("evidence-boards/"+boardId+"/cards","POST",{itemId:"note:"+note.id,revision:note.revision,start:0,end:5,quote:noteQuote});
  const webRaw=await api("text/mock_web");
  await api("evidence-boards/"+boardId+"/cards","POST",{itemId:"mock_web",revision:webRaw.revision,start:0,end:5,quote:webRaw.text.slice(0,5)});
  await api("evidence-cards/"+card.id,"PATCH",{direction:-1});
  assert.equal((await api("evidence-boards/"+boardId+"/cards"))[0].id,card.id);

  const primaryTab=page.getByRole("tab",{name:"전시 홍보 안내.pdf",exact:true});
  await primaryTab.click({button:"right"});
  await page.getByRole("button",{name:"같은 자료 새 탭에서 열기"}).click();
  assert.equal(await primaryTab.count(),2);
  const pageInput=page.getByRole("spinbutton",{name:"PDF 쪽 번호"});
  await pageInput.fill("2");
  await page.getByRole("button",{name:"이동",exact:true}).click();
  await page.waitForFunction(()=>new URLSearchParams(location.hash.slice(1)).get("page")==="2");
  await primaryTab.first().click();
  assert.equal(await pageInput.inputValue(),"12");
  await primaryTab.first().click({button:"right"});
  await page.getByRole("button",{name:"같은 자료 새 탭에서 열기"}).click();
  assert.equal(await primaryTab.count(),3);
  await page.getByRole("button",{name:"작업 세션",exact:true}).click();
  const sessions=page.getByRole("dialog",{name:"작업 세션"});
  await sessions.getByRole("textbox",{name:"작업 이름"}).fill("발표 작업");
  await sessions.getByRole("button",{name:"현재 작업 저장"}).click();
  await sessions.getByText("발표 작업",{exact:true}).waitFor();
  await sessions.getByRole("button",{name:"닫기"}).click();
  const storedSession=(await api("workspaces"))[0];
  assert.equal(storedSession.workspace.tabs.filter(row=>row.source==="mock_pdf").length,3);
  assert(storedSession.workspace.tabs.length>=3); // the memo was only looked at (a preview tab), so opening the PDF took its place
  assert.match(storedSession.workspace.activeHash,/page=12/);

  const webWatch=await api("source-watch/mock_web","PUT",{enabled:true});
  assert.equal(webWatch.status,"baseline");
  const watch=await api("source-watch/"+nasId,"PUT",{enabled:true});
  assert.equal(watch.status,"baseline");
  await writeFile(original,line+"\n변경 이후 발표 날짜를 기록한다.");
  const changed=await api("source-watch/"+nasId+"/check","POST",{});
  assert.equal(changed.status,"changed");
  const [latest,previous]=changed.revisions;
  const diff=await api("source-watch/"+nasId+"/diff?"+new URLSearchParams({before:previous.revision,after:latest.revision}));
  assert(diff.lines.some(row=>row.kind==="add"&&row.text.includes("발표 날짜")));
  await rename(nas,nas+"-offline");
  assert.equal((await api("source-watch/"+nasId+"/check","POST",{})).status,"offline");
  await rename(nas+"-offline",nas);

  await stop();
  await start();
  assert.equal((await api("evidence-boards/"+boardId+"/cards")).length,4);
  assert.equal((await api("workspaces"))[0].id,storedSession.id);
  assert((await api("source-watch/"+nasId)).enabled);
  assert((await api("resurface-hidden")).some(row=>row.id==="mock_web"));
  assert((await api("duplicates/"+nasId)).some(row=>row.node.id===copy.node.id&&row.distinct));

  await page.goto(base+"/#view=home");
  await command("작업 세션");
  await sessions.getByRole("button",{name:"재개"}).click();
  await page.getByRole("spinbutton",{name:"PDF 쪽 번호"}).waitFor();
  assert.equal(await page.getByRole("spinbutton",{name:"PDF 쪽 번호"}).inputValue(),"12");
  assert.equal(await page.getByRole("tab",{name:"전시 홍보 안내.pdf",selected:true}).count(),1);
  assert.equal(await primaryTab.count(),3);
  await page.evaluate(id=>{location.hash="#view=all&open="+id},nasId);
  await page.getByRole("button",{name:"돌아가기",exact:true}).waitFor();
  if(!await page.getByRole("button",{name:"변경 이력",exact:true}).isVisible()) {
    const tools=page.locator("summary").filter({hasText:"자료 정보와 도구"}).first();
    if(await tools.count())await tools.click();
  }
  await page.getByRole("button",{name:"변경 이력",exact:true}).click();
  await page.getByRole("button",{name:"지금 확인",exact:true}).waitFor();
  await page.getByRole("button",{name:"버전 비교",exact:true}).click();
  await page.locator(".rf-workflow-diff").getByText(/발표 날짜/).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{location.hash="#view=all&open=mock_pdf&page=12"});
  await page.getByRole("spinbutton",{name:"PDF 쪽 번호"}).waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByRole("button",{name:"근거에 추가",exact:true}).click();
  await add.waitFor();
  assert(await add.evaluate(dialog=>dialog.getBoundingClientRect().width<=innerWidth));
  await add.getByRole("button",{name:"닫기"}).click();
  assert.deepEqual(pageErrors,[]);
  console.log("Context, resurfacing, duplicate feedback, evidence board, named workspace, and NAS watch persisted across a ReFind restart");
} finally {
  await context?.close();
  await browser?.close();
  await stop();
  kk.close();
  await rm(data,{recursive:true,force:true});
}
