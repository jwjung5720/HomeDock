// Browser check (mocked notes and texts, writes nothing): a citation whose quote moved is re-pointed with 링크 고치기,
// one whose quote vanished opens a sentence search. Needs the app on BASE (default 127.0.0.1:5180) and Chrome on CDP 9333.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
(async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9333');const ctx=await browser.newContext({viewport:{width:1280,height:800}});
 try{const page=await ctx.newPage();page.setDefaultTimeout(7000);
 const id='n'+'7'.repeat(20);
 const moved='[보고서 · 1줄](#open=demo&at=2-4&rev=r1&quote=%EA%B7%BC%EA%B1%B0)', gone='[다른 글 · 1줄](#open=demo2&at=0-2&rev=r1&quote=%EC%82%AC%EB%9D%BC%EC%A7%90)';
 let note={id,title:'근거 점검',body:`> 근거\n> — ${moved}\n\n> 사라짐\n> — ${gone}\n`,version:1,revision:'r1',project:null,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),mcp:true};
 let put=null;
 await page.route(/\/api\/notes(?:[/?]|$)/,async r=>{const path=new URL(r.request().url()).pathname;
   if(r.request().method()==='PUT'){put=r.request().postDataJSON();note={...note,...put,version:note.version+1};return r.fulfill({json:note})}
   if(path.endsWith('/reads'))return r.fulfill({json:[]});
   if(path==='/api/notes')return r.fulfill({json:{notes:[]}});
   if(path==='/api/notes/trash')return r.fulfill({json:{notes:[]}});
   if(path==='/api/notes/folders')return r.fulfill({json:{folders:[]}});
   return r.fulfill({json:note})});
 await page.route('**/api/text/demo',r=>r.fulfill({json:{text:'첫 줄\n둘째 줄에 근거 있음',revision:'r2'}}));
 await page.route('**/api/text/demo2',r=>r.fulfill({json:{text:'완전히 다른 글',revision:'r9'}}));
 await page.goto((process.env.BASE||'http://127.0.0.1:5180')+'/#view=notes&note='+id);
 const panel=page.getByRole('region',{name:'근거'});
 await panel.getByText('확인 필요 2').waitFor();
 await panel.getByText(/2줄로 옮겨졌어요/).waitFor();
 const saved=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/api/notes/'+id));
 await panel.getByRole('button',{name:'링크 고치기'}).click();
 await saved;
 assert(put&&/at=10-12&rev=r2/.test(put.body)&&put.body.includes('[보고서 · 2줄]'),'relinked body: '+(put&&put.body));
 assert(put.body.includes(gone),'other citation untouched');
 await panel.getByText('확인 필요 1').waitFor();
 await panel.getByRole('button',{name:'문장으로 다시 찾기'}).click();
 await page.waitForFunction(()=>location.hash.includes('mode=sentence'));
 console.log('citation moved → relinked; vanished → sentence search opened');
 }finally{await ctx.close();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
