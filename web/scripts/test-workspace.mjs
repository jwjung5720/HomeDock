// Local acceptance test. A temporary application directory isolates all writes.
// The existing Karakeep library supplies a real PDF. NAS is a temporary directory; AI calls are stubbed.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve,join } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { chromium } from "playwright-core";
const root=process.cwd(), work=await mkdtemp(join(tmpdir(),"refind-workspace-"));
const port=Number(process.env.TEST_PORT||15189), url="http://127.0.0.1:"+port;
const shots=process.env.REFIND_TEST_SHOTS ? resolve(process.env.REFIND_TEST_SHOTS) : join(work,"screens");
await mkdir(shots,{recursive:true});
await symlink(join(root,"dist"),join(work,"dist"));
await symlink(join(root,".env.local"),join(work,".env.local"));
await mkdir(join(work,"nas")); // an empty stand-in NAS: only the "ReFind 메모" folder gets written
// a server left behind by an aborted run would answer instead of this build
if(await fetch(url+"/api/health").then(()=>true,()=>false))throw Error(`Port ${port} is already in use (an old test server?). Stop it first.`);
const server=spawn(process.execPath,[join(root,"build/server/index.js")],{cwd:work,env:{...process.env,NODE_ENV:"production",AI_PROVIDER:"openai",AI_BASE_URL:"http://127.0.0.1:9",AI_MODEL:"fixture",HOST:"127.0.0.1",PORT:String(port),NAS_ROOTS:"테스트NAS="+join(work,"nas"),REFIND_DATA_DIR:join(work,"notes")},stdio:["ignore","ignore","pipe"]});
let errors="";server.stderr.on("data",c=>errors+=c);
let browser;
try{
  for(let i=0;i<80;i++){
    if(server.exitCode!==null)throw Error("Test server failed: "+errors);
    if(await fetch(url+"/api/health").then(r=>r.ok,()=>false))break;
    await delay(100);
  }
  // the plain list holds only the newest bookmarks: the stored PDF can be pushed out, so look it up by name too
  const docs=[...await fetch(url+"/api/items").then(r=>r.json()),...await fetch(url+"/api/items?q="+encodeURIComponent("브랜드전략")).then(r=>r.json(),()=>[])];
  // still none: the map lists every document
  let pdf=docs.find(d=>d.kind==="pdf"&&d.original);
  if(!pdf){const node=(await fetch(url+"/api/map").then(r=>r.json())).nodes.find(n=>n.kind==="pdf");if(node)pdf=await fetch(url+"/api/items/"+node.id).then(r=>r.json());if(!pdf?.original)pdf=undefined;}
  assert(pdf,"This acceptance test requires a searchable PDF in the local library");
  // the palette shows 8 rows and a stored file can have many text copies (NAS pieces): ask for PDFs with its first word
  const pdfQuery=pdf.title.split(/[_ .]/)[0]+" pdf";
  browser=await chromium.connectOverCDP(process.env.CDP_URL||"http://127.0.0.1:9333");
  const viewports=[[1280,800],[1440,900],[1920,1080],[390,844]]
    .filter(([width])=>!process.env.TEST_WIDTHS || process.env.TEST_WIDTHS.split(",").includes(String(width)));
  assert.ok(viewports.length,"No matching browser test viewport");
  for(const [width,height] of viewports){
    const context=await browser.newContext({viewport:{width,height},locale:"ko-KR",timezoneId:"Asia/Seoul"});
    try{
      let p=await context.newPage(),p2,problems=[];
      await p.addInitScript(()=>{window.__trail=[];const t0=performance.now();const L=s=>window.__trail.push(Math.round(performance.now()-t0)+" "+s);
        document.addEventListener("focusin",e=>L("focus "+(e.target.getAttribute?.("aria-label")||e.target.tagName)),true);addEventListener("hashchange",()=>L("hashchange "+location.hash.slice(0,60)));addEventListener("popstate",()=>L("popstate"));}); // printed if the search step fails
      p.setDefaultTimeout(8000);p.on("pageerror",e=>problems.push(e.message));
      p.on("console",m=>{if(m.type()==="error"&&!/ERR_INTERNET_DISCONNECTED/.test(m.text()))problems.push(m.text())}); // the offline step expects failed loads
      p.on("response",r=>{if(r.status()>=400&&!/\/api\//.test(r.url()))console.error("asset "+r.status()+" "+r.url())});
      await p.goto(url);await p.getByRole("textbox",{name:"빠른 메모"}).waitFor();
      const workTabs=p.getByRole("tablist",{name:"작업 탭",exact:true});
      assert.equal(await workTabs.count(),0,"resource tabs appeared on the home screen");
      if(width<500){
        // phone: a photo goes into the quick note from the 사진 넣기 button (upload mocked: nothing reaches Karakeep)
        await p.route("**/api/ingest/file",r=>r.fulfill({json:{bookmarkId:"demo",step:"저장"}}));
        await p.route("**/api/items/demo*",r=>r.fulfill({json:{id:"demo",kind:"image",title:"칠판.png",original:"/api/assets/demo",where:{type:"stored"},tags:[],createdAt:new Date().toISOString(),passage:null}}));
        const quick=p.getByRole("textbox",{name:"빠른 메모"});await quick.fill("칠판 사진: ");
        await p.locator("input[type=file][accept='image/*']").setInputFiles({name:"칠판.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==","base64")});
        await p.waitForFunction(()=>document.querySelector("textarea[aria-label='빠른 메모']")?.value.includes("!["));
        assert((await quick.boundingBox()).width>=320,"quick note too narrow on a phone");
        await quick.fill("");await p.unrouteAll();
      }
      const side=()=>p.getByRole("complementary",{name:"사이드바"});
      const bottom=()=>p.getByRole("navigation",{name:"아래 탭"});
      const newMemo=async()=>{if(width<768)await bottom().getByRole("button",{name:"새 메모"}).click();else await side().getByRole("button",{name:"새 메모",exact:true}).click();};
      const memoMenu=async item=>{await p.getByRole("button",{name:"이 메모 메뉴",exact:true}).click();await p.getByRole("menuitem",{name:item,exact:true}).click();};
      if(width>=1000){
        // the one sidebar folds away with its own button and comes back
        await side().getByRole("button",{name:"사이드바 접기"}).click();assert.equal(await side().count(),0);
        await p.getByRole("button",{name:"사이드바 열기"}).click();await side().waitFor();
      }
      if(width<768){
        // The mobile drawer must support creating a folder and opening a new memo inside it.
        await p.getByRole("button",{name:"사이드바 열기"}).click();
        await side().getByRole("button",{name:"메모 폴더 만들기"}).click();
        const folderName=side().getByRole("textbox",{name:"폴더 이름"});
        await folderName.fill("현장 노트");
        await folderName.press("Enter");
        await side().getByRole("button",{name:"현장 노트에 새 메모"}).click();
        await p.getByRole("textbox",{name:"본문 (Markdown)"}).waitFor();
        assert.equal(await side().count(),0);
        const folderNote=new URLSearchParams(new URL(p.url()).hash.slice(1)).get("note");
        const folderInfo=await fetch(url+"/api/notes/"+folderNote).then(r=>r.json());
        assert.ok(folderInfo.folderId,"folder note created outside its folder");
        await p.getByRole("button",{name:"사이드바 열기"}).click();
        await side().getByRole("button",{name:"사이드바 접기"}).click();
      }
      await newMemo();
      const title="재탐색 인터뷰 · "+width+" 해상도에서 긴 한글 제목을 기록한 작업 문서";
      await p.getByPlaceholder("제목 없음",{exact:true}).fill(title);
      await workTabs.getByRole("tab",{name:new RegExp(title.slice(0,12))}).waitFor();
      let body="## 관찰 기록\n\n프로젝트 자료를 다시 찾을 때에는 파일명보다 읽었던 문장을 먼저 떠올렸다. 다음 인터뷰에서는 당시 기억한 단서와 실제 원문을 함께 살펴본다.\n\n- [ ] 원문과 대조하기\n- [ ] 인터뷰 질문 보완하기";
      const saved=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/")&&r.ok());
      const editor=p.getByRole("textbox",{name:"본문 (Markdown)"});
      await editor.fill(body);await saved;
      const id=new URLSearchParams(new URL(p.url()).hash.slice(1)).get("note");
      assert.equal((await fetch(url+"/api/notes/"+id).then(r=>r.json())).body,body);
      // a fresh memo with no citation is one full-width page: no side panel, no margin marks
      assert.equal(await p.getByRole("tablist",{name:"옆 패널"}).count(),0,"side panel shown on a fresh memo");
      assert.equal(await p.locator(".cm-cite-mark").count(),0);
      if(width>=1000){
        // the panel button opens it on 연결 (nothing to show on 원문 yet), and closing it keeps the page as it was
        await p.getByRole("button",{name:"옆 패널 (원문 · 연결 · AI 기록)"}).click();
        assert.equal(await p.getByRole("tab",{name:"연결"}).getAttribute("aria-selected"),"true","the panel opened on an empty 원문 tab");
        assert.equal(await p.getByText("원문이 여기 열려요").count(),0);
        await p.getByRole("button",{name:"옆 패널 닫기"}).click();assert.equal(await p.getByRole("tablist",{name:"옆 패널"}).count(),0);
      }
      // the writer's caret: end of the sentence "…함께 살펴본다." (third line)
      await editor.click();await p.keyboard.press("Control+Home");await p.keyboard.press("ArrowDown");await p.keyboard.press("ArrowDown");await p.keyboard.press("End");
      const caret=await editor.evaluate(el=>el.selectionStart);assert.equal(body.slice(0,caret).split("\n").length,3);
      await p.keyboard.press("Control+k");const query=p.getByRole("textbox",{name:"검색",exact:true});
      await query.fill(pdfQuery);
      const row=p.locator(`[data-source-id="${pdf.id}"]`);await row.waitFor().catch(async e=>{await p.screenshot({path:join(shots,"search-failed.png")});console.error("search row missing; query:",await query.inputValue(),(await p.evaluate(()=>window.__trail.slice(-25).join("\n"))),(await p.locator("body").innerText()).slice(0,1500));throw e});
      if(width===1280){
        const quote="이 문장은 검색 답변의 원문 발췌를 검증하는 시험용 문장입니다.";
        const page=2;
        await p.route("**/api/ask",r=>r.fulfill({json:{ai:"on",answer:null,evidence:[{n:1,item:pdf,page,line:null,quote}]}}));
        await p.getByRole("button",{name:/AI에게 묻기/}).click();
        const answer=p.getByRole("region",{name:"AI 답변"});
        await answer.getByText("자료에서 답을 찾지 못했어요.").waitFor();
        const source=answer.getByRole("button",{name:new RegExp(quote)});
        await source.click();
        await p.locator(".rf-pdf").first().waitFor();await p.waitForFunction(()=>new URLSearchParams(location.hash.slice(1)).get("page")==="2");
        await p.keyboard.press("Control+k");await row.waitFor();
        await p.unroute("**/api/ask");
      }
      if(width===1440)await p.screenshot({path:join(shots,"search.png")});
      await query.press("ArrowDown");assert(await p.locator('[data-recent]:focus').count());
      await row.click();const frame=p.locator(".rf-pdf").first();await frame.waitFor().catch(async e=>{console.error((await p.locator("body").innerText()).slice(-1200),problems);throw e});
      // the PDF is drawn by the app's reader (pdf.js); its "원본 열기" link is the file itself
      const original=p.getByRole("link",{name:"원본 열기"}).first();
      const bytes=await p.request.get(new URL(await original.getAttribute("href"),url).href);
      assert.equal((await bytes.body()).subarray(0,5).toString(),"%PDF-");
      await workTabs.locator(`[data-tab-key="source:${pdf.id}"] [role=tab]`).waitFor();
      // the page the search opened is in the address, so a reload opens the same page
      if(width===1280){
        const src0=await original.getAttribute("href");const pg=new URLSearchParams(new URL(p.url()).hash.slice(1)).get("page");
        assert(pg&&src0.endsWith("#page="+pg),"search page not in the address: "+p.url());
        await p.reload();await p.locator(".rf-pdf").first().waitFor();assert.equal(await p.getByRole("link",{name:"원본 열기"}).first().getAttribute("href"),src0);
      }
      if(width>=1000){
        // B5: two tasks have distinct accessible names (line text), and Ctrl+Enter on an evidence link opens the original
        assert.equal(await p.getByRole("checkbox",{name:/원문과 대조하기/}).count(),1,"B5 distinct checkbox label 1");
        assert.equal(await p.getByRole("checkbox",{name:/인터뷰 질문 보완하기/}).count(),1,"B5 distinct checkbox label 2");
        // the original opens in the panel beside the memo, on its 원문 tab; below 1440 the sidebar steps aside for the memo
        assert.equal(await p.getByRole("tablist",{name:"옆 패널"}).getByRole("tab",{name:"원문"}).getAttribute("aria-selected"),"true");
        if(width<1440){assert.equal(await side().count(),0);assert((await editor.boundingBox()).width>=440,"memo too narrow beside the original")}
        // quote into the memo: after the sentence's line, the sentence untouched, the caret back where the writer was
        await p.getByRole("button",{name:"이 메모에 인용"}).waitFor().catch(async e=>{await p.screenshot({path:join(shots,"quote-fail.png")});throw e});
        const put=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+id)&&r.ok());
        await p.getByRole("button",{name:"이 메모에 인용"}).click();await put.catch(async e=>{await p.screenshot({path:join(shots,"quote-fail.png")});console.error("after click:",JSON.stringify((await fetch(url+"/api/notes/"+id).then(r=>r.json())).body).slice(0,500),problems);throw e});
        const after=(await fetch(url+"/api/notes/"+id).then(r=>r.json())).body;
        const line=body.split("\n").slice(0,3).join("\n");
        assert(after.startsWith(line+"\n\n> "),"quote not right after the sentence's line");
        assert(after.endsWith(body.slice(line.length).replace(/^\n+/,"")),"text after the sentence changed");
        await p.waitForFunction(c=>document.activeElement?.getAttribute("aria-label")==="본문 (Markdown)"&&document.activeElement.selectionStart===c,caret);
        // margin citation: beside the quote, the source's short name and place; the full name is in its label
        const mark=p.locator(".cm-cite-mark").first();await mark.waitFor();
        const short=pdf.title.replace(/\.pdf$/i,"").slice(0,4);
        assert((await mark.innerText()).includes(short),"margin mark without the source name: "+await mark.innerText());
        assert(/\d+(쪽|줄)/.test(await mark.innerText()),"margin mark without a page or line");
        assert((await mark.getAttribute("aria-label")).includes("근거 원문"),"margin mark has no full label");
        // closing the panel goes on writing: same caret, the text typed next lands there
        await p.getByRole("button",{name:"옆 패널 닫기"}).click();
        assert.equal(await p.getByRole("tablist",{name:"옆 패널"}).count(),0,"panel still there after closing");
        await p.waitForFunction(c=>document.activeElement?.getAttribute("aria-label")==="본문 (Markdown)"&&document.activeElement.selectionStart===c,caret);
        const typedPut=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+id)&&r.ok());
        await p.keyboard.type(" 닫고 이어씀");await typedPut;
        const typed=(await fetch(url+"/api/notes/"+id).then(r=>r.json())).body;
        assert.equal(typed,after.slice(0,caret)+" 닫고 이어씀"+after.slice(caret),"typing after closing the panel did not land at the caret");
        if(width>=1280){ // with room, the mark sits in the right margin of the text column
          await p.waitForFunction(()=>{const m=document.querySelector(".cm-cite-mark")?.getBoundingClientRect(),c=document.querySelector(".cm-content")?.getBoundingClientRect();return m&&c&&m.width>0&&m.left>=c.right&&m.right<=innerWidth;},null,{timeout:4000})
            .catch(async e=>{console.error("margin mark:",await p.evaluate(()=>[document.querySelector(".cm-cite-mark")?.getBoundingClientRect().toJSON(),document.querySelector(".cm-content")?.getBoundingClientRect().toJSON(),document.querySelector(".rf-note-scroll")?.clientWidth]));throw Error("margin mark not in the right margin at "+width)});
        }
        // the margin mark opens the original at the quoted words, in the panel again
        await mark.click();
        await p.getByRole("tablist",{name:"옆 패널"}).waitFor();
        assert.equal(await p.getByRole("tab",{name:"원문"}).getAttribute("aria-selected"),"true");
        await p.getByText(/메모에 붙일 때와 같은 원문이에요/).first().waitFor();
        // the 연결 tab lists the memo's quotes
        await p.getByRole("tab",{name:"연결"}).click();await p.getByRole("region",{name:"근거"}).waitFor();await p.getByRole("group",{name:"이 메모의 연결"}).waitFor();await p.getByRole("tab",{name:"원문"}).click();await p.locator(".rf-pdf").first().waitFor();
        body=typed;
        const handle=p.getByRole("separator",{name:"원문 너비"});await handle.focus();await p.keyboard.press("ArrowLeft");
        assert.equal(await handle.getAttribute("aria-valuenow"),"526");
        await p.getByRole("button",{name:"탭 전체로 보기"}).click();assert(await p.locator("main").isHidden());
        await p.getByRole("button",{name:"분할 보기"}).click();assert(await p.locator("main").isVisible());
      }
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(width<768){ // on a phone the original is a sheet over the memo; its handle makes it full height
        const handle=p.getByRole("button",{name:"원문 크게 보기"});await handle.click();await p.getByRole("button",{name:"원문 줄여 보기"}).waitFor();
        await p.waitForFunction(()=>{
          const strip=document.querySelector(".desk-tabbar")?.getBoundingClientRect(), sheet=document.querySelector(".rf-sheet")?.getBoundingClientRect();
          return strip&&sheet&&Math.abs(sheet.top-strip.bottom)<1;
        });
        await workTabs.locator("[aria-selected=true]").click({trial:true}); // the expanded PDF leaves the tabs clickable
      }
      await p.screenshot({path:join(shots,"workspace-"+width+".png")});
      await p.getByRole("button",{name:"돌아가기",exact:true}).click();
      const openMemo=async()=>{
        if(await p.locator('[role=dialog][aria-label="검색"]').count())await p.keyboard.press("Escape");
        if(width<768){await bottom().getByRole("button",{name:"메모",exact:true}).click();await workTabs.waitFor({state:"detached"});await p.locator("main").getByRole("button",{name:new RegExp(title.slice(0,12))}).first().click();}
        else await side().getByRole("button",{name:new RegExp(title.slice(0,12))}).first().click();
        await editor.waitFor();
      };
      const command=async label=>{
        if(width<768)await bottom().getByRole("button",{name:"찾기",exact:true}).click();else await p.keyboard.press("Control+k");
        // screens and actions are found by name in the palette ("바로 가기")
        await p.getByRole("textbox",{name:"검색",exact:true}).fill(label);
        await p.locator("[data-recent]").filter({hasText:new RegExp("^"+label+"$")}).first().click();
      };
      await openMemo();assert.equal(await editor.evaluate(e=>e.value),body);
      if(width<768)await command("일정");else await side().getByRole("navigation",{name:"작업 공간"}).getByRole("button",{name:"일정"}).click();
      await p.getByRole("button",{name:"오늘",exact:true}).first().waitFor();
      assert.equal(await workTabs.count(),0,"resource tabs appeared on the calendar");
      const onlyResources=async()=>p.waitForFunction(()=>{
        const raw=JSON.parse(localStorage.getItem("refind-tabs")||"{}");
        return raw.tabs?.length>0&&raw.tabs.every(t=>t.key.startsWith("note:")||t.key.startsWith("source:"));
      });
      await onlyResources();
      // the map: from the sidebar's 지도 (a phone opens it from the command palette)
      const places=()=>side().getByRole("navigation",{name:"작업 공간"});
      if(width<768)await command("지도");else await places().getByRole("button",{name:"지도",exact:true}).click();
      await p.locator(".rf-space").first().waitFor();
      if(width>=768)assert.equal(await places().getByRole("button",{name:"지도",exact:true}).getAttribute("aria-current"),"page","sidebar 지도 not marked current");
      // card titles are page text at a readable size, not painted into the 3D picture
      const firstTitle=p.locator(".rf-mcard[data-on] .rf-mcard-title").first();await firstTitle.waitFor();
      assert((await firstTitle.textContent()).trim().length>0,"map card title is empty");
      assert(await firstTitle.evaluate(e=>parseFloat(getComputedStyle(e).fontSize))>=15,"map card title smaller than 15px");
      if(width===1440){await p.locator(".rf-space canvas").first().waitFor();await p.waitForTimeout(400);await p.screenshot({path:join(shots,"map.png")})}
      if(width===1280||width===390){
        const trail=await context.newPage();
        try{
          await trail.emulateMedia({reducedMotion:"reduce"});
          const cue=(id,title,kind,date)=>({id,title,kind,date,group:"지도 테스트",where:{type:"stored",label:"시험 자료",detail:"",state:"ok"}});
          const a=cue("mind-a","팀 회의록","note","2026-12-01"),b=cue(pdf.id,pdf.title,"pdf","2026-11-30"),
            c=cue("mind-c","비슷한 안내서","text","2026-11-29"),d=cue("mind-d","백업 정책 부록","text","2026-11-28"), e=cue("mind-e","대체 자료","text","2026-11-27");
          await trail.route("**/api/map",r=>r.fulfill({json:{basis:"project",groups:[{id:"지도 테스트",count:5}],nodes:[a,b,c,d,e],
            links:[{a:a.id,b:b.id,type:"evidence",score:1},{a:a.id,b:c.id,type:"similar",score:.8},{a:b.id,b:d.id,type:"similar",score:.7},{a:c.id,b:e.id,type:"similar",score:.7}]}}));
          await trail.goto(url+"/#view=map");
          const card=(id)=>trail.locator(`[data-map-card="${id}"][data-on]`);
          const center=(id)=>card(id).and(trail.locator('[data-mind-role="center"]'));
          await card(a.id).click();
          await center(a.id).waitFor();
          await card(b.id).getByText("인용한 근거",{exact:true}).waitFor();
          await card(c.id).getByText("내용 유사",{exact:true}).waitFor();
          const boxes=await Promise.all([center(a.id),card(b.id),card(c.id)].map(el=>el.boundingBox()));
          for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
            const [x,y]=[boxes[i],boxes[j]];
            assert(x.x+x.width<=y.x+1 || y.x+y.width<=x.x+1 || x.y+x.height<=y.y+1 || y.y+y.height<=x.y+1,"3D mind-map cards overlap");
          }
          await card(b.id).click();await center(b.id).waitFor();
          await card(a.id).and(trail.locator('[data-mind-role="root"]')).waitFor();
          await card(c.id).waitFor();
          assert.equal(await card(d.id).getAttribute("data-mind-parent"),b.id);
          await card(d.id).click();await center(d.id).waitFor();
          await trail.getByRole("textbox",{name:"지도에서 자료 찾기"}).fill("팀 회의록");
          await center(d.id).waitFor();
          await trail.locator(".rf-stage-3d").dispatchEvent("contextmenu",{button:2});
          await center(b.id).waitFor();
          await trail.getByRole("button",{name:"한 단계 뒤로",exact:true}).click();
          await center(a.id).waitFor();
          await card(c.id).click();await center(c.id).waitFor();
          assert.equal(await card(d.id).getAttribute("data-mind-parent"),b.id,"the first expanded branch disappeared");
          assert.equal(await card(e.id).getAttribute("data-mind-parent"),c.id);
          await trail.getByRole("button",{name:"한 단계 뒤로",exact:true}).click();
          await center(a.id).waitFor();
          await trail.getByRole("button",{name:"자료 서가",exact:true}).click();
          await trail.getByRole("button",{name:"단서 지도",exact:true}).click();
          await center(a.id).waitFor();
          console.log(`3D mind map ${width}: relationship labels, positions, two-hop/back, search and mode switch OK`);
        }finally{await trail.close()}
      }
      await openMemo();assert.equal(await editor.evaluate(e=>e.value),body);
      await onlyResources();
      assert.equal(await workTabs.getByRole("tab",{name:/^(홈|지도|일정|자료함|NAS)$/}).count(),0);
      if(width>=1000){
        // the library is one screen; its kind chips filter it
        await side().getByRole("navigation",{name:"작업 공간"}).getByRole("button",{name:"자료함"}).click();
        await p.getByRole("group",{name:"종류"}).getByRole("button",{name:/^PDF/}).click();
        await p.waitForFunction(()=>location.hash.includes("kind=pdf"));
        // the palette offers actions before anything is typed
        await p.keyboard.press("Control+k");await p.getByRole("button",{name:"새 메모",exact:true}).last().waitFor();
        await p.keyboard.press("Escape");
        // theme lives under settings at the foot of the sidebar
        await side().getByRole("button",{name:"설정"}).click();await p.getByRole("menuitemradio",{name:"어둡게"}).click();
        assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),"dark");
        if(width===1440)await p.screenshot({path:join(shots,"workspace-dark-map.png")});
      }
      let calendarNote="";
      if(width===1440){
        // export a note as .txt and .md, then delete it (its tab goes too)
        await newMemo();
        await p.getByPlaceholder("제목 없음",{exact:true}).fill("내보낼 메모: 1차/초안");
        const put2=p.waitForResponse(r=>r.request().method()==="PUT"&&r.ok());
        await p.getByRole("textbox",{name:"본문 (Markdown)"}).fill("첫 줄\n둘째 줄");await put2;
        const gid=new URLSearchParams(new URL(p.url()).hash.slice(1)).get("note");
        // a format and a moved line are undone by Ctrl+Z like typing
        {const ed=p.getByRole("textbox",{name:"본문 (Markdown)"});await ed.click();await p.keyboard.press("Control+Home");
        await p.keyboard.press("Control+Alt+Digit2");assert.equal(await ed.evaluate(e=>e.value),"## 첫 줄\n둘째 줄");
        await p.keyboard.press("Control+z");assert.equal(await ed.evaluate(e=>e.value),"첫 줄\n둘째 줄");
        await p.keyboard.press("Alt+ArrowDown");assert.equal(await ed.evaluate(e=>e.value),"둘째 줄\n첫 줄");
        await p.keyboard.press("Control+z");assert.equal(await ed.evaluate(e=>e.value),"첫 줄\n둘째 줄");
        // "/" picks a format from the keyboard (narrowed by what follows, ↓ and Enter), "@" links a memo with Enter
        await p.keyboard.press("Control+End");await p.keyboard.type("\n/할");await p.keyboard.press("Enter");
        assert.equal(await ed.evaluate(e=>e.value),"첫 줄\n둘째 줄\n- [ ] ");
        await p.keyboard.type("x");await p.keyboard.press("Enter");await p.keyboard.press("Enter"); // the list continues, then an empty item ends it
        await p.keyboard.type("/");for(let i=0;i<4;i++)await p.keyboard.press("ArrowDown");await p.keyboard.press("Enter");
        assert.equal(await ed.evaluate(e=>e.value),"첫 줄\n둘째 줄\n- [ ] x\n- ","↓ ×4 then Enter picks 목록 (after 자료 인용 · 메모 연결 · 이미지 · 제목)");
        await ed.fill("");await p.keyboard.type("[] 장보기");assert.equal(await ed.evaluate(e=>e.value),"- [ ] 장보기","[] at a line start becomes a task");
        // live preview: away from the line the task is a checkbox, and ticking it changes the text
        await p.keyboard.press("Enter");await p.keyboard.press("Enter");await p.keyboard.type("## 머리말");await p.getByRole("textbox",{name:"제목"}).click();
        await p.waitForFunction(()=>document.querySelector(".cm-line.cm-h2")?.innerText==="머리말"); // the heading's ## hides away from the caret
        await p.getByRole("checkbox",{name:/할 일/}).click();assert.equal(await ed.evaluate(e=>e.value),"- [x] 장보기\n## 머리말","ticking the checkbox");
        await ed.click();await p.keyboard.press("Control+End");await p.keyboard.press("Control+b");await p.keyboard.type("강조");
        assert.equal(await ed.evaluate(e=>e.value),"- [x] 장보기\n## 머리말**강조**","Ctrl+B in the text makes it bold (and leaves the side panel)");
        // selected text gets a small bar of formats over it
        await ed.fill("고른 말");await p.keyboard.press("Control+a");
        const bar=p.getByRole("toolbar",{name:"고른 글자 서식"});await bar.waitFor();await bar.getByRole("button",{name:"B",exact:true}).click();
        assert.equal(await ed.evaluate(e=>e.value),"**고른 말**","the bubble's B makes the selection bold");
        await ed.fill("첫 줄\n둘째 줄\n- [ ] x\n");await p.keyboard.press("Control+End");await p.keyboard.type(" @");
        const linkBox=p.getByRole("textbox",{name:"연결할 메모 검색"});await linkBox.waitFor();
        await linkBox.locator("xpath=..").getByRole("button").first().waitFor();await linkBox.press("Enter");
        assert.match(await ed.evaluate(e=>e.value),/^첫 줄\n둘째 줄\n- \[ \] x\n \[[^\]]+\]\(#view=notes&note=n[0-9a-f]{20}\)$/);
        await ed.fill("첫 줄\n둘째 줄");
        await p.waitForTimeout(1200);}
        for(const [label,ext,want] of [["텍스트 파일(.txt)로 저장","txt","내보낼 메모: 1차/초안\r\n\r\n첫 줄\r\n둘째 줄\r\n"],["Markdown(.md)으로 저장","md","# 내보낼 메모: 1차/초안\n\n첫 줄\n둘째 줄\n"]]){
          // the remote test Chrome reports every download as "download", so read the link the app builds instead
          await p.evaluate(()=>{const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)window.__dl=fetch(this.href).then(r=>r.text()).then(text=>({name:this.download,text}));return click.call(this)}});
          await memoMenu("내보내기");await p.getByRole("menuitem",{name:label}).click();
          const got=await p.evaluate(()=>window.__dl);
          assert.equal(got.name,"내보낼 메모 1차 초안."+ext);assert.equal(got.text,want);
        }
        // typed while offline, tab closed: the text comes back in a new tab and is saved once online
        await context.setOffline(true);
        const ed2=p.getByRole("textbox",{name:"본문 (Markdown)"});await ed2.click();await p.keyboard.press("Control+End");await p.keyboard.type("\n오프라인에서 쓴 줄");
        await p.waitForTimeout(900);
        const notePath=new URL(p.url()).hash;
        p2=await context.newPage();await p.close();await context.setOffline(false);
        p=p2;p.setDefaultTimeout(8000);p.on("pageerror",e=>problems.push(e.message));p.on("console",m=>{if(m.type()==="error"&&!/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text()))problems.push(m.text())});
        const resaved=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes(gid)&&r.ok());
        await p.goto(url+"/"+notePath);await resaved;
        assert.equal((await fetch(url+"/api/notes/"+gid).then(r=>r.json())).body,"첫 줄\n둘째 줄\n오프라인에서 쓴 줄");
        await p.getByRole("textbox",{name:"본문 (Markdown)"}).fill("첫 줄\n둘째 줄");await p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes(gid)&&r.ok());
        // NAS: the same menu writes "<NAS>/ReFind 메모/<title>.txt"; saving again rewrites that file
        await memoMenu("내보내기");await p.getByRole("menuitem",{name:"테스트NAS에 .txt로 저장"}).click({timeout:5000}).catch(async e=>{await p.screenshot({path:join(shots,"nas-fail.png")});throw e});
        await p.getByRole("status").filter({hasText:"저장했어요"}).waitFor();
        const nasFile=join(work,"nas","ReFind 메모","내보낼 메모 1차 초안.txt");
        assert.equal(await readFile(nasFile,"utf8"),"내보낼 메모: 1차/초안\r\n\r\n첫 줄\r\n둘째 줄\r\n");
        await p.getByRole("menuitem",{name:"테스트NAS에 .txt로 저장"}).click();await p.getByRole("status").filter({hasText:"고쳐 저장했어요"}).waitFor();
        await p.keyboard.press("Escape");
        // earlier versions: cutting most of a memo at once keeps it; "이전 버전" puts it back, and the toast undoes that
        {const ed=p.getByRole("textbox",{name:"본문 (Markdown)"});const longBody="첫 줄\n둘째 줄\n"+"길게 정리한 문단 ".repeat(30).trim();
        const put=()=>p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes(gid)&&r.ok());
        let w=put();await ed.fill(longBody);await w;w=put();await ed.fill("첫 줄\n둘째 줄");await w;
        await memoMenu("이전 버전");const hist=p.getByRole("dialog",{name:"이전 버전"});
        await hist.getByRole("button",{name:/한꺼번에 많이 지우기 전/}).waitFor();await hist.getByText("1줄 돌아옴").waitFor();
        // C4: Ctrl+K does not open search over an open modal; Esc closes only the top modal
        await p.keyboard.press("Control+k");
        assert.equal(await p.locator('[role=dialog][aria-label="검색"]').count(),0,"C4 Ctrl+K opened search over NoteHistory");
        await p.keyboard.press("Tab");
        assert(await p.evaluate(()=>!!document.activeElement?.closest('[role=dialog][aria-label="이전 버전"]')),"C4 Tab escaped NoteHistory");
        await p.keyboard.press("Escape");await hist.waitFor({state:"detached"});
        await memoMenu("이전 버전");await hist.waitFor();
        await hist.getByRole("button",{name:/한꺼번에 많이 지우기 전/}).waitFor();
        await hist.getByRole("button",{name:"이 버전으로 되돌리기"}).click();await hist.waitFor({state:"detached"});
        await p.waitForFunction(b=>document.querySelector("[aria-label='본문 (Markdown)']")?.value===b,longBody);
        assert.equal((await fetch(url+"/api/notes/"+gid).then(r=>r.json())).body,longBody);
        await p.getByRole("button",{name:"실행 취소"}).click();
        await p.waitForFunction(()=>document.querySelector("[aria-label='본문 (Markdown)']")?.value==="첫 줄\n둘째 줄");
        assert.equal((await fetch(url+"/api/notes/"+gid).then(r=>r.json())).body,"첫 줄\n둘째 줄");
        await p.waitForTimeout(300);assert.equal(await p.locator("[data-save]").getAttribute("data-save"),"saved");
        // A2: typing while restore-undo response is delayed must survive via Conflict (not overwritten, backup kept)
        await memoMenu("이전 버전");
        const hist2=p.getByRole("dialog",{name:"이전 버전"});
        await hist2.getByRole("button",{name:/되돌리기 전/}).first().click();
        await hist2.getByRole("button",{name:"이 버전으로 되돌리기"}).click();await hist2.waitFor({state:"detached"});
        let releaseUndo,undoDone;const heldUndo=new Promise(r=>releaseUndo=r);const handledUndo=new Promise(r=>undoDone=r);
        await p.route(`**/api/notes/${gid}/versions/*/restore`,async r=>{const resp=await r.fetch();await heldUndo;await r.fulfill({response:resp});undoDone();});
        await p.getByRole("button",{name:"실행 취소"}).click();
        await ed.click();await p.keyboard.press("Control+End");await p.keyboard.type("\nNEW_TYPING");
        releaseUndo();await handledUndo;await p.unroute(`**/api/notes/${gid}/versions/*/restore`);
        await p.getByRole("button",{name:"화면의 내용으로 저장"}).waitFor();
        assert((await ed.evaluate(e=>e.value)).includes("NEW_TYPING"),"A2 NEW_TYPING lost after delayed undo");
        await p.reload();
        const edAfter=p.getByRole("textbox",{name:"본문 (Markdown)"});await edAfter.waitFor();
        assert((await edAfter.evaluate(e=>e.value)).includes("NEW_TYPING"),"A2 NEW_TYPING backup lost after reload");
        await p.getByRole("button",{name:"화면의 내용으로 저장"}).click();
        await p.waitForFunction(async id=>(await fetch("/api/notes/"+id).then(r=>r.json())).body.includes("NEW_TYPING"),gid);
        const wReset=put();await edAfter.fill("첫 줄\n둘째 줄");await wReset;}
        // two tabs of one browser: B's save must not wipe A's unsaved text; once A is closed its text is offered
        {const notePath=new URL(p.url()).hash;const pa=await context.newPage();pa.setDefaultTimeout(8000);
        await pa.route("**/api/notes/"+gid,r=>r.request().method()==="PUT"?r.fulfill({status:503,json:{error:"잠시 문제"}}):r.fallback());
        await pa.goto(url+"/"+notePath);const edA=pa.getByRole("textbox",{name:"본문 (Markdown)"});await edA.fill("A 탭에서 저장 못 한 글");
        await pa.locator("[data-save=error]").waitFor();
        const w=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes(gid)&&r.ok());await p.bringToFront();
        await p.getByRole("textbox",{name:"본문 (Markdown)"}).fill("B 탭에서 저장한 글");await w;
        await pa.close();await p.reload();
        const left=p.getByRole("region",{name:"닫힌 탭에 남은 글"});await left.waitFor();
        await left.getByRole("button",{name:"비교해 보기"}).click();await left.getByText("A 탭에서 저장 못 한 글").waitFor();
        await left.getByRole("button",{name:"이 글로 바꾸기"}).click();await left.waitFor({state:"detached"});
        await p.waitForFunction(()=>document.querySelector("[aria-label='본문 (Markdown)']")?.value==="A 탭에서 저장 못 한 글");
        await p.waitForFunction(async id=>(await fetch("/api/notes/"+id).then(r=>r.json())).body==="A 탭에서 저장 못 한 글",gid);
        const vs=(await fetch(url+"/api/notes/"+gid+"/versions").then(r=>r.json())).versions;assert.equal(vs[0].reason,"replace");
        const w2=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes(gid)&&r.ok());await p.getByRole("textbox",{name:"본문 (Markdown)"}).fill("첫 줄\n둘째 줄");await w2;}
        // the desk draft too: B saving its desk text as a memo leaves A's desk text alone; after A closes, a new tab gets it
        {const da=await context.newPage();da.setDefaultTimeout(8000);await da.goto(url+"/#view=home");
        await da.getByRole("textbox",{name:"빠른 메모"}).fill("A 탭 데스크 글");
        const db=await context.newPage();db.setDefaultTimeout(8000);await db.goto(url+"/#view=home");
        assert.equal(await db.getByRole("textbox",{name:"빠른 메모"}).inputValue(),"","a live tab's desk text leaked into another tab");
        await db.getByRole("textbox",{name:"빠른 메모"}).fill("B 탭 데스크 글");
        const made=db.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/notes"&&r.ok());
        await db.getByRole("button",{name:"메모로 저장"}).click();const bNote=await (await made).json();await db.close();
        await da.reload();assert.equal(await da.getByRole("textbox",{name:"빠른 메모"}).inputValue(),"A 탭 데스크 글");
        await da.close();const dc=await context.newPage();dc.setDefaultTimeout(8000);await dc.goto(url+"/#view=home");
        assert.equal(await dc.getByRole("textbox",{name:"빠른 메모"}).inputValue(),"A 탭 데스크 글");
        await dc.getByRole("textbox",{name:"빠른 메모"}).fill("");await dc.close();
        await fetch(url+"/api/notes/"+bNote.id,{method:"DELETE",headers:{"sec-fetch-site":"same-origin"}});await p.bringToFront();}
        // side list: rename (F2), copy, delete from the ⋯ menu
        const side=p.getByRole("complementary",{name:"사이드바"});
        const rowBtn=side.getByRole("button",{name:"내보낼 메모: 1차/초안",exact:true});
        await rowBtn.focus();await p.keyboard.press("F2");const nameBox=side.getByRole("textbox",{name:"메모 이름"});
        await nameBox.fill("이름 바꾼 메모");const renamed=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes(gid)&&r.ok());await nameBox.press("Enter");await renamed;
        assert.equal((await fetch(url+"/api/notes/"+gid).then(r=>r.json())).title,"이름 바꾼 메모");
        await side.getByRole("button",{name:"‘이름 바꾼 메모’ 메모 메뉴"}).click();await p.getByRole("menuitem",{name:"복제"}).click();
        await p.getByPlaceholder("제목 없음",{exact:true}).and(p.locator(":not([disabled])")).waitFor();
        await p.waitForFunction(()=>[...document.querySelectorAll("textarea")].some(t=>t.value==="이름 바꾼 메모 사본"));
        const copyId=new URLSearchParams(new URL(p.url()).hash.slice(1)).get("note");assert.notEqual(copyId,gid);
        assert.equal((await fetch(url+"/api/notes/"+copyId).then(r=>r.json())).body,"첫 줄\n둘째 줄");
        // delete goes to the trash: "실행 취소" brings it back; the trash restores it too; "완전히 지우기" removes it
        await side.getByRole("button",{name:"‘이름 바꾼 메모 사본’ 메모 메뉴"}).click();await p.getByRole("menuitem",{name:/휴지통으로/}).click();
        await side.getByRole("button",{name:"이름 바꾼 메모 사본",exact:true}).waitFor({state:"detached"});
        assert.equal((await fetch(url+"/api/notes/"+copyId)).status,404);
        await p.getByRole("button",{name:"실행 취소"}).click();await side.getByRole("button",{name:"이름 바꾼 메모 사본",exact:true}).waitFor();
        assert.equal((await fetch(url+"/api/notes/"+copyId).then(r=>r.json())).body,"첫 줄\n둘째 줄");
        await side.getByRole("button",{name:"이름 바꾼 메모 사본",exact:true}).focus();await p.keyboard.press("Delete");
        await side.getByRole("button",{name:"이름 바꾼 메모 사본",exact:true}).waitFor({state:"detached"});
        await side.locator("summary",{hasText:"휴지통"}).click();
        await side.getByRole("button",{name:"‘이름 바꾼 메모 사본’ 되살리기"}).click();await side.getByRole("button",{name:"이름 바꾼 메모 사본",exact:true}).waitFor();
        await side.getByRole("button",{name:"이름 바꾼 메모 사본",exact:true}).focus();await p.keyboard.press("Delete");
        // CDP can auto-dismiss native dialogs when a second client is connected. Capture the app's confirmation directly.
        await p.evaluate(() => {
          const original = window.confirm;
          window.confirm = (message) => { window.__purgeConfirmation = message; window.confirm = original; return true; };
        });
        await side.getByRole("button",{name:"‘이름 바꾼 메모 사본’ 완전히 지우기"}).click();
        await side.getByRole("button",{name:"‘이름 바꾼 메모 사본’ 완전히 지우기"}).waitFor({state:"detached"});
        assert.match(await p.evaluate(() => window.__purgeConfirmation), /완전히/);
        assert.equal((await fetch(url+"/api/notes/"+copyId+"/restore",{method:"POST",headers:{"content-type":"application/json","sec-fetch-site":"same-origin"},body:"{}"})).status,404);
        await side.getByRole("button",{name:"이름 바꾼 메모",exact:true}).click();
        await memoMenu("휴지통으로");
        await side.getByRole("button",{name:"이름 바꾼 메모",exact:true}).waitFor({state:"detached"});
        assert.equal((await fetch(url+"/api/notes/"+gid)).status,404);
        // two memos with the same title can be told apart in the side list before opening them
        const mk=b=>fetch(url+"/api/notes",{method:"POST",headers:{"content-type":"application/json","sec-fetch-site":"same-origin"},body:JSON.stringify({title:"팀플 회의록",body:b})}).then(r=>r.json());
        const twins=[await mk("1주차 역할 나누기"),await mk("2주차 발표 준비")];
        await p.reload();const sideList=p.getByRole("complementary",{name:"사이드바"});
        for(const b of ["1주차 역할 나누기","2주차 발표 준비"])await sideList.getByRole("button",{name:new RegExp("팀플 회의록.*"+b)}).waitFor();
        // pick both and send them to the trash at once; undo brings both back
        await sideList.getByRole("button",{name:"여러 개 고르기"}).click();
        for(const b of ["1주차 역할 나누기","2주차 발표 준비"])await sideList.getByRole("checkbox",{name:"팀플 회의록"}).nth(b.startsWith("1")?0:1).check();
        await sideList.getByRole("toolbar",{name:"고른 메모"}).getByRole("button",{name:"휴지통으로"}).click();
        const undo=p.getByRole("button",{name:"실행 취소"});await undo.waitFor(); // shown once both are in the trash
        for(const t of twins)assert.equal((await fetch(url+"/api/notes/"+t.id)).status,404);
        await undo.click();
        await p.waitForFunction(async ids=>{for(const id of ids)if((await fetch("/api/notes/"+id)).status!==200)return false;return true},twins.map(t=>t.id));
        for(const t of twins)await fetch(url+"/api/notes/"+t.id,{method:"DELETE",headers:{"sec-fetch-site":"same-origin"}});
        await p.reload();await side.waitFor();
        // calendar: a day with documents → one document → its original (only if this library has dated documents)
        await side.getByRole("navigation",{name:"작업 공간"}).getByRole("button",{name:"일정"}).click();await p.getByRole("button",{name:"오늘",exact:true}).first().waitFor();
        await p.waitForLoadState("networkidle").catch(()=>{});await p.waitForTimeout(800);
        // today: the memos written during this run are listed and open from the calendar
        const todayBox=p.getByRole("region",{name:"이날 한 일"});
        await todayBox.getByRole("button",{name:new RegExp(title.slice(0,12))}).click();
        await p.getByRole("textbox",{name:"본문 (Markdown)"}).waitFor();
        await side.getByRole("navigation",{name:"작업 공간"}).getByRole("button",{name:"일정"}).click();await p.getByRole("button",{name:"오늘",exact:true}).first().waitFor();
        let dated=false;
        for(let m=0;m<6&&!dated;m++){
          const cell=p.locator("button:has(.sr-only:text-matches('자료 [0-9]+개'))").first();
          if(await cell.count()){await cell.click();dated=true;break}
          await p.getByRole("button",{name:"이전 달"}).click();await p.waitForTimeout(250);
        }
        if(dated){
          await p.locator("xpath=//div[contains(normalize-space(.),'이날 필요한 자료') and not(.//div)]/following-sibling::div[1]//button").first().click();
          await p.getByRole("button",{name:"자세히",exact:true}).click();
          await p.getByRole("button",{name:"돌아가기",exact:true}).first().waitFor().catch(async e=>{await p.screenshot({path:join(shots,"cal-fail.png")});throw e});
          const originalDay=new URLSearchParams(new URL(p.url()).hash.slice(1)).get("day");
          const reader=await p.locator(".rf-library-reader").boundingBox();
          assert(reader&&reader.width>width*.72,"calendar original did not open across the workspace");
          await p.getByRole("button",{name:"돌아가기",exact:true}).click();
          const heading=p.locator("h1:has-text('월')").first();
          await heading.waitFor();
          assert((await heading.boundingBox()).height<70,"calendar title wrapped after returning");
          assert.equal(new URLSearchParams(new URL(p.url()).hash.slice(1)).get("day"),originalDay);
          calendarNote="calendar → full original → same date OK, today's memos listed";
        } else calendarNote="calendar: no dated documents in this library (not checked)";
        // map: a card → chosen (one Esc steps back) → Enter opens the original → back finds the same card chosen
        await command("지도");await p.locator(".rf-space canvas").first().waitFor();
        const dock=p.getByRole("complementary",{name:"선택한 자료"});
        // The starting scene can be all memos. Use the test PDF's title as a known cue for the original round trip.
        await p.getByRole("textbox",{name:"지도에서 자료 찾기"}).fill(pdf.title);
        const card=p.locator(`.rf-mcard[data-on][data-map-card="${pdf.id}"]`);await card.waitFor();
        const cardId=pdf.id;
        await card.click();await dock.waitFor();
        assert.equal(await card.getAttribute("aria-pressed"),"true");
        await p.keyboard.press("Escape");await dock.waitFor({state:"detached"});
        assert.equal(await p.locator(".rf-space").count()>0,true,"Esc left the map");
        const again=p.locator(`.rf-mcard[data-map-card="${cardId}"]`);
        await again.click();await dock.waitFor();
        await again.press("Enter");
        await p.locator(".rf-pdf, iframe, [aria-label='본문 (Markdown)'], article").or(p.getByRole("button",{name:"돌아가기",exact:true})).first().waitFor().catch(async e=>{await p.screenshot({path:join(shots,"map-open-fail.png")});console.error(p.url(),(await p.locator("body").innerText()).slice(0,600));throw e});
        await p.getByRole("button",{name:"돌아가기",exact:true}).click();
        await dock.waitFor();
        assert.equal(await p.locator(`.rf-mcard[data-map-card="${cardId}"]`).getAttribute("aria-pressed"),"true","the chosen card was lost after coming back from the original");
      }
      if(width===1920){
        // A1: single-line link, multiline link/image/strong, and long memo open directly and via tab switch without errors or PUTs
        const a1Cases=[
          ["A1-단일줄링크","설명문\n\n[원문](https://example.org)"],
          ["A1-여러줄링크","설명문\n\n[원문](\nhttps://example.org)"],
          ["A1-여러줄이미지","설명문\n\n![캡처](\n/api/assets/demo)"],
          ["A1-여러줄굵게","앞 문장 **굵은\n다음 줄** 끝"],
          ["A1-긴메모",Array.from({length:60},(_,i)=>`문단 ${i+1}: [링크${i}](https://example.org/${i})`).join("\n\n")],
        ];
        const a1Ids=[];
        let a1Puts=0;
        const onReq=req=>{if(req.method()==="PUT"&&a1Ids.some(i=>req.url().includes("/api/notes/"+i)))a1Puts++};
        p.on("request",onReq);
        for(const [t,b] of a1Cases){
          const created=await fetch(url+"/api/notes",{method:"POST",headers:{"content-type":"application/json","sec-fetch-site":"same-origin"},body:JSON.stringify({title:t,body:b})}).then(r=>r.json());
          a1Ids.push(created.id);
          await p.goto(url+"/#view=notes&note="+created.id);
          const ed=p.getByRole("textbox",{name:"본문 (Markdown)"});await ed.waitFor();
          assert.equal(await ed.evaluate(e=>e.value),b,"A1 direct open mismatch: "+t);
        }
        // switch back to the multiline link tab and verify no PUT was sent on open-only
        await p.goto(url+"/#view=notes&note="+a1Ids[1]);
        const edMl=p.getByRole("textbox",{name:"본문 (Markdown)"});await edMl.waitFor();
        assert.equal(await edMl.evaluate(e=>e.value),a1Cases[1][1],"A1 tab switch mismatch");
        await p.waitForTimeout(900);
        assert.equal(a1Puts,0,"A1 opening notes sent unexpected PUT");
        for(let i=0;i<a1Ids.length;i++){
          const srv=await fetch(url+"/api/notes/"+a1Ids[i]).then(r=>r.json());
          assert.equal(srv.body,a1Cases[i][1],"A1 server body changed on open: "+a1Cases[i][0]);
        }
        p.off("request",onReq);
        // verify the multiline link note is actually editable
        const a1Put=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+a1Ids[1])&&r.ok());
        await edMl.click();await p.keyboard.press("End");await p.keyboard.type(" 편집됨");await a1Put;
        for(const aid of a1Ids)await fetch(url+"/api/notes/"+aid,{method:"DELETE",headers:{"sec-fetch-site":"same-origin"}});
        // from a memo's citations straight to the map, with the memo chosen and its sources around it
        await p.goto(url+"/#view=notes&note="+id);assert.equal(await p.getByRole("tablist",{name:"옆 패널"}).count(),0); // no panel: the citations sit under the memo
        await p.getByRole("region",{name:"근거"}).getByRole("button",{name:"지도에서 보기"}).click();
        const chosen=p.getByRole("complementary",{name:"선택한 자료"});await chosen.waitFor();
        assert((await chosen.textContent()).includes(title.slice(0,10)),"map did not open on the memo");
      }
      if(width===1280||width===1920){
        // the desk: write, look up the original beside it, quote into the text being written (made a memo only now)
        await p.goto(url+"/#view=home");await p.getByRole("textbox",{name:"빠른 메모"}).waitFor();
        const firstLine="강의에서 들은 내용을 정리하는 중인 아주 긴 첫 문장";
        const quick=p.getByRole("textbox",{name:"빠른 메모"});await quick.fill(firstLine+"\n다음 줄은 그대로");
        await quick.press("Control+Home");await quick.press("End");
        const count=async()=>(await fetch(url+"/api/notes?limit=500").then(r=>r.json())).notes.length;const n0=await count();
        await p.getByRole("button",{name:/참고할 원문 찾기/}).click();const qbox=p.getByRole("textbox",{name:"검색",exact:true});
        await qbox.fill(pdfQuery);await p.locator(`[data-source-id="${pdf.id}"]`).click();
        const cite=p.getByRole("button",{name:"작성 중인 메모에 인용"});await cite.waitFor();
        assert.equal(await count(),n0,"looking at a source made a memo");
        if(width===1280)await p.screenshot({path:join(shots,"desk-cite-before.png")});
        if(width===1920){ // saving the memo fails: the desk keeps its text and says so
          await p.route("**/api/notes",r=>r.request().method()==="POST"?r.fulfill({status:503,json:{error:"잠시 문제"}}):r.fallback());
          await cite.click();await p.getByText(/메모로 저장하지 못했어요.*쓰던 글은 그대로/).waitFor();
          assert.equal(await count(),n0);await p.unroute("**/api/notes");
          for(let i=problems.length-1;i>=0;i--)if(/status of 503/.test(problems[i]))problems.splice(i,1); // the refusal made above
          assert.equal(await quick.inputValue(),firstLine+"\n다음 줄은 그대로");
          await quick.press("Control+Home");await quick.press("End"); // back to the end of the first line
        }
        let lead=firstLine;
        if(width===1280){ // A3: both POST and PUT are slow; typing during POST and during PUT all lands in the one memo, desk stays empty
          let releasePost,releasePut,putSeen;
          const heldPost=new Promise(r=>releasePost=r),heldPut=new Promise(r=>releasePut=r),waitPut=new Promise(r=>putSeen=r);
          let failFirstPut=true;
          await p.route("**/api/notes",async r=>{if(r.request().method()!=="POST")return r.fallback();await heldPost;return r.fallback();});
          await p.route("**/api/notes/*",async r=>{
            if(r.request().method()!=="PUT")return r.fallback();
            putSeen();
            if(failFirstPut){failFirstPut=false;await heldPut;return r.fulfill({status:503,json:{error:"PUT 일시 실패"}});}
            return r.fallback();
          });
          await cite.click();await quick.press("End");await quick.pressSequentially(" + POST단계");lead=firstLine+" + POST단계";
          assert(await cite.isDisabled(),"the button can be pressed twice while waiting");
          releasePost();await p.unroute("**/api/notes");
          // as soon as POST returns, the editor opens on the new memo while PUT is still in flight
          const newEd=p.getByRole("textbox",{name:"본문 (Markdown)"});await newEd.waitFor();await waitPut;
          await newEd.click();await p.keyboard.press("Control+Home");await p.keyboard.press("End");await p.keyboard.type(" + PUT단계");lead+=" + PUT단계";
          releasePut();
          await p.locator("[data-save=error]").waitFor();
          await p.unroute("**/api/notes/*");
          await p.getByRole("button",{name:"다시 시도"}).click();
          await p.locator("[data-save=saved]").waitFor();
          await newEd.click();await p.keyboard.press("Control+Home");await p.keyboard.press("End");
          for(let i=problems.length-1;i>=0;i--)if(/status of 503/.test(problems[i]))problems.splice(i,1);
        } else await cite.dblclick(); // a double click still makes one memo
        await p.getByRole("textbox",{name:"본문 (Markdown)"}).waitFor();
        await p.waitForFunction(()=>new URLSearchParams(location.hash.slice(1)).get("note"));
        const newId=new URLSearchParams(new URL(p.url()).hash.slice(1)).get("note");
        await p.waitForFunction(async id=>{const n=await fetch("/api/notes/"+id).then(r=>r.json());return n.body.includes("#open=")},newId);
        const made=await fetch(url+"/api/notes/"+newId).then(r=>r.json());
        assert.equal(await count(),n0+1,"one memo");assert(made.title.startsWith("강의에서 들은"),"title from the first line: "+made.title);
        assert(made.body.startsWith(lead+"\n\n> "),"quote not after the caret's line: "+made.body.slice(0,120));
        assert(made.body.endsWith("\n\n다음 줄은 그대로"),"next line changed");assert.equal(made.body.match(/#open=/g).length,1);
        await p.waitForFunction(c=>document.activeElement?.getAttribute("aria-label")==="본문 (Markdown)"&&document.activeElement.selectionStart===c,lead.length);
        assert(await p.locator(".rf-pdf").first().isVisible(),"the original closed");
        // the desk tab became the memo's tab
        assert.equal(new URLSearchParams(new URL(p.url()).hash.slice(1)).get("view"),"notes","the desk became the memo");
        if(width===1280)await p.screenshot({path:join(shots,"desk-cite-after.png")});
        // the source lists the paragraphs that cite it; one opens its memo beside the source with the paragraph selected
        const cited=p.getByRole("region",{name:"이 자료를 인용한 메모"});await cited.getByRole("button",{name:/이 자료를 인용한 문단/}).click();
        await cited.getByRole("button").filter({hasText:firstLine}).click();
        await p.waitForFunction(n=>{const e=document.activeElement;return e?.getAttribute("aria-label")==="본문 (Markdown)"&&e.selectionStart===0&&e.selectionEnd===n},lead.length);
        await cited.getByRole("button").filter({hasText:"함께 살펴본다"}).first().click(); // the memo written earlier in this run
        await p.waitForFunction(i=>new URLSearchParams(location.hash.slice(1)).get("note")===i,id);
        await p.waitForFunction(()=>{const e=document.activeElement;return e?.getAttribute("aria-label")==="본문 (Markdown)"&&e.selectionEnd>e.selectionStart});
        assert(await p.locator(".rf-pdf").first().isVisible(),"the original closed");
        if(width===1280)await p.screenshot({path:join(shots,"cited-in.png")});
        await p.goto(url+"/#view=notes&note="+newId);await p.getByRole("textbox",{name:"본문 (Markdown)"}).waitFor();
        // no original open: the memo is one page until the panel button opens the panel, on 연결
        assert.equal(await p.getByRole("tablist",{name:"옆 패널"}).count(),0);await p.getByRole("button",{name:"옆 패널 (원문 · 연결 · AI 기록)"}).click();
        assert.equal(await p.getByRole("tab",{name:"연결"}).getAttribute("aria-selected"),"true");
        // the quote opens the same place of the original; the desk is empty again
        await p.getByRole("region",{name:"근거"}).getByRole("button").filter({hasText:pdf.title.split(/[_ .]/)[0]}).first().click();
        await p.waitForFunction(()=>new URLSearchParams(location.hash.slice(1)).get("open"));
        assert.equal(new URLSearchParams(new URL(p.url()).hash.slice(1)).get("open"),pdf.id);
        await p.goto(url+"/#view=home");await quick.waitFor();assert.equal(await quick.inputValue(),"");
        // C1: desk -> Ctrl+K -> original -> back restores the palette with the same query and candidate focus
        if(width===1920){
          const qWord=pdfQuery;
          await p.keyboard.press("Control+k");
          const c1q=p.getByRole("textbox",{name:"검색",exact:true});
          await c1q.fill(qWord);
          const c1row=p.locator(`[data-source-id="${pdf.id}"]`);await c1row.waitFor();await c1row.click();
          await p.locator(".rf-pdf").first().waitFor();
          await p.getByRole("button",{name:"돌아가기",exact:true}).click();
          await p.locator('[role=dialog][aria-label="검색"]').waitFor();
          assert.equal(await c1q.inputValue(),qWord,"C1 palette query not restored");
          await p.waitForFunction(pid=>document.activeElement?.getAttribute("data-source-id")===pid,pdf.id);
          await p.keyboard.press("Escape");
        }
        // B3: quoting into an open empty memo places caret below the quote, without "> " shown on line 1
        if(width===1280){
          const emptyNote=await fetch(url+"/api/notes",{method:"POST",headers:{"content-type":"application/json","sec-fetch-site":"same-origin"},body:JSON.stringify({title:"B3 빈 메모",body:""})}).then(r=>r.json());
          await p.goto(url+"/#view=notes&note="+emptyNote.id);
          const emptyEd=p.getByRole("textbox",{name:"본문 (Markdown)"});await emptyEd.waitFor();
          await emptyEd.click();
          await p.keyboard.press("Control+k");const b3q=p.getByRole("textbox",{name:"검색",exact:true});
          await b3q.fill(pdfQuery);await p.locator(`[data-source-id="${pdf.id}"]`).click();
          const b3Put=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+emptyNote.id)&&r.ok());
          await p.getByRole("button",{name:"이 메모에 인용"}).click();await b3Put;
          await p.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="본문 (Markdown)"&&document.activeElement.selectionStart===document.activeElement.value.length&&document.activeElement.value.length>0);
          const firstLineVisible=await emptyEd.locator(".cm-line").first().innerText();
          assert(!firstLineVisible.startsWith("> "),"B3 quote mark '> ' visible on first line: "+JSON.stringify(firstLineVisible));
          const b3TypePut=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+emptyNote.id)&&r.ok());
          await p.keyboard.type("인용 아래 이어쓰기");await b3TypePut;
          const b3Saved=(await fetch(url+"/api/notes/"+emptyNote.id).then(r=>r.json())).body;
          assert(b3Saved.endsWith("\n인용 아래 이어쓰기"),"B3 typing did not land below the quote: "+JSON.stringify(b3Saved));
          // B5: keyboard Ctrl+Enter inside an evidence link opens the original
          await p.getByRole("button",{name:"돌아가기",exact:true}).click();
          const linkPos=b3Saved.indexOf("](#open=");
          assert(linkPos>0,"B5 evidence link missing");
          await emptyEd.click();
          await emptyEd.evaluate((el,pos)=>{el.setSelectionRange(pos,pos);},linkPos-1);
          await p.keyboard.press("Control+Enter");
          await p.waitForFunction(()=>new URLSearchParams(location.hash.slice(1)).get("open"));
          await fetch(url+"/api/notes/"+emptyNote.id,{method:"DELETE",headers:{"sec-fetch-site":"same-origin"}});
        }
        // B6: image paste supports Ctrl+Z / Ctrl+Shift+Z, and a task inside a blockquote toggles on click
        if(width===1280){
          const b6Note=await fetch(url+"/api/notes",{method:"POST",headers:{"content-type":"application/json","sec-fetch-site":"same-origin"},body:JSON.stringify({title:"B6 테스트",body:"> - [ ] 인용 할 일\n본문 끝"})}).then(r=>r.json());
          await p.goto(url+"/#view=notes&note="+b6Note.id);
          const b6Ed=p.getByRole("textbox",{name:"본문 (Markdown)"});await b6Ed.waitFor();
          const b6TogglePut=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+b6Note.id)&&r.ok());
          await p.getByRole("checkbox",{name:/인용 할 일/}).click();await b6TogglePut;
          assert((await b6Ed.evaluate(e=>e.value)).startsWith("> - [x] 인용 할 일"),"B6 blockquote checkbox did not toggle");
          const png1=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==","base64");
          await p.route("**/api/ingest/file",r=>r.fulfill({json:{bookmarkId:"b6img",step:"저장"}}));
          await p.route("**/api/items/b6img*",r=>r.fulfill({json:{id:"b6img",kind:"image",title:"캡처.png",original:"/api/assets/b6img",where:{type:"stored"},tags:[],createdAt:new Date().toISOString(),passage:null}}));
          await p.route("**/api/assets/b6img",r=>r.fulfill({status:200,contentType:"image/png",body:png1}));
          await b6Ed.click();await p.keyboard.press("Control+End");
          const b6ImgPut=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+b6Note.id)&&r.ok());
          await p.locator("input[type=file][accept='image/*']").setInputFiles({name:"캡처.png",mimeType:"image/png",buffer:png1});
          await b6ImgPut;
          assert((await b6Ed.evaluate(e=>e.value)).includes("![캡처.png](/api/assets/b6img)"),"B6 image not inserted");
          await b6Ed.click();await p.keyboard.press("Control+z");
          await p.waitForFunction(()=>!document.querySelector("[aria-label='본문 (Markdown)']")?.value.includes("/api/assets/b6img"));
          await p.keyboard.press("Control+Shift+Z");
          await p.waitForFunction(()=>document.querySelector("[aria-label='본문 (Markdown)']")?.value.includes("/api/assets/b6img"));
          await p.unroute("**/api/ingest/file");await p.unroute("**/api/items/b6img*");await p.unroute("**/api/assets/b6img");
          await fetch(url+"/api/notes/"+b6Note.id,{method:"DELETE",headers:{"sec-fetch-site":"same-origin"}});
        }
        // S1: 근거 찾기 and 근거 검사 (server answers mocked: no AI call from a test)
        if(width===1280){
          const src=await fetch(url+"/api/text/"+pdf.id).then(r=>r.json());
          const at0=Math.max(0,(src.text||"").search(/\S/)),q0=(src.text||"x").slice(at0,at0+30);
          const cand={itemId:pdf.id,title:pdf.title,revision:src.revision,hit:{start:at0,end:at0+q0.length,quote:q0,page:1,line:1},verdict:"뒷받침",reason:"시험용 이유"};
          await p.route("**/api/support/find",r=>r.fulfill({json:{sentence:"",queries:["시험"],terms:[q0.slice(0,2)],candidates:[cand],ai:"on"}}));
          await p.route("**/api/support/check",r=>r.fulfill({json:{ai:"on",results:[{n:1,verdict:"일부만",reason:"시험용 판정"}]}}));
          const sNote=await fetch(url+"/api/notes",{method:"POST",headers:{"content-type":"application/json","sec-fetch-site":"same-origin"},body:JSON.stringify({title:"S1 근거",body:"열섬은 도심을 덥게 한다. 다음 문장.\n"})}).then(r=>r.json());
          await p.goto(url+"/#view=notes&note="+sNote.id);
          const sEd=p.getByRole("textbox",{name:"본문 (Markdown)"});await sEd.waitFor();
          // the caret's sentence with the shortcut
          await sEd.click();await p.keyboard.press("Control+Home");await p.keyboard.press("ArrowRight");await p.keyboard.press("Control+Shift+E");
          const panel=p.getByRole("dialog",{name:"근거 찾기"});await panel.getByText("열섬은 도심을 덥게 한다.",{exact:true}).waitFor();
          await panel.getByRole("button",{name:"근거 찾기 닫기"}).click();await panel.waitFor({state:"detached"});
          // selected words: the bubble's 근거 찾기, then 인용 넣기 puts the usual quote + link after that line
          await p.keyboard.press("Control+Home");await p.keyboard.press("Shift+End");
          await p.getByRole("toolbar",{name:"고른 글자 서식"}).getByRole("button",{name:"근거 찾기"}).click();
          await panel.getByText("시험용 이유").waitFor();
          const sPut=p.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/notes/"+sNote.id)&&r.ok());
          await panel.getByRole("button",{name:"인용 넣기"}).click();await sPut;await panel.getByText("메모에 넣었어요").waitFor();
          const sBody=(await fetch(url+"/api/notes/"+sNote.id).then(r=>r.json())).body;
          assert(sBody.startsWith("열섬은 도심을 덥게 한다. 다음 문장.\n\n> ")&&sBody.includes("](#open="+pdf.id),"S1 citation not after the sentence: "+JSON.stringify(sBody.slice(0,200)));
          await p.keyboard.press("Escape");await panel.waitFor({state:"detached"});
          // 근거 검사 from the memo menu: the list, and the verdict beside the margin mark
          await memoMenu("근거 검사");
          const report=p.getByRole("region",{name:"근거 검사"});await report.getByText("시험용 판정",{exact:false}).waitFor();
          await p.locator(".cm-cite-check").filter({hasText:"일부만"}).waitFor();
          await report.getByRole("button",{name:"근거 검사 닫기"}).click();
          await p.unroute("**/api/support/find");await p.unroute("**/api/support/check");
          await fetch(url+"/api/notes/"+sNote.id,{method:"DELETE",headers:{"sec-fetch-site":"same-origin"}});
        }
        await fetch(url+"/api/notes/"+newId,{method:"DELETE",headers:{"sec-fetch-site":"same-origin"}});
      }
      // home: a failed AI-log load says so and offers a retry (not "nothing read today"); once loaded and empty it is one quiet line
      {await p.route("**/api/mcp/log*",r=>r.fulfill({status:503,body:"down"}));await p.goto(url+"/#view=home");await p.reload(); // a hash-only goto would not refetch
      const fail=p.getByText("AI 읽기 기록을 불러오지 못했어요.");await fail.waitFor();
      assert.equal(await p.getByText(/Claude가 읽은 문서/).count(),0,"a failed AI-log load was shown as no activity");
      await p.unroute("**/api/mcp/log*");await fail.getByRole("button",{name:"다시 시도"}).click();await fail.waitFor({state:"detached"});
      await p.getByRole("heading",{name:"AI가 읽은 기록"}).or(p.getByText(/Claude가 읽은 문서/)).first().waitFor();
      for(let i=problems.length-1;i>=0;i--)if(/status of 503/.test(problems[i]))problems.splice(i,1);}
      assert.deepEqual(problems,[]);console.log(width+"x"+height+": "+(width<500?"photo into quick note, ":"")+"editor persistence"+(width>=1000?", quote at the caret, panel steps aside, grouped tabs":"")+", search, PDF, calendar, map, console OK"+(width===1920?"; memo → map OK":"")+(width===1280?"; 근거 찾기 (shortcut, selection) → 인용 넣기, 근거 검사 list + margin verdict":"")+(width===1280||width===1920?"; desk draft → original → quote at the caret (one memo, made only then); source → paragraphs citing it → memo beside it":"")+(width===1440?"; offline draft kept after closing the tab; export .txt/.md, NAS save, rename, copy, trash with undo/restore/delete for good, earlier version restore + undo, a closed tab's unsaved text offered after another tab saved, desk drafts kept per tab, look-alike memos told apart, pick several → trash → undo, Ctrl+Z after format/move OK; tabs kept on reload; map card → Esc → Enter → original → back to the same card OK; "+calendarNote:""));
    }finally{await context.close()}
  }
}finally{
  if(browser)await browser.close();
  if(server.exitCode===null){const ended=once(server,"exit");server.kill();await ended}
  await rm(work,{recursive:true,force:true});
}
