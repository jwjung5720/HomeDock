// Browser check (mocked answers, writes nothing): "모든 결과 보기" lists every match, not only the 8 numbered as
// evidence, and says when the search found more than it shows. Needs the app on BASE and Chrome on CDP 9333.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
(async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9333');const ctx=await browser.newContext({viewport:{width:1280,height:900}});
 try{const page=await ctx.newPage();page.setDefaultTimeout(8000);
 const problems=[];page.on('pageerror',e=>problems.push(e.message));
 const item=i=>({id:'kkm'+i,kind:'pdf',title:`정규화 강의 ${i+1}주차.pdf`,fileName:`w${i}.pdf`,url:null,site:null,createdAt:'2026-11-01T00:00:00Z',tags:[],summary:null,thumb:null,original:null,
   passage:{segs:[{t:'정규화',hit:true},{t:'는 중복을 줄인다',hit:false}],page:1},processing:false,where:{type:'stored',label:'자료함',detail:'',state:'ok'}});
 const answer=(n,more)=>{const items=Array.from({length:n},(_,i)=>item(i));return{plan:{terms:['정규화'],kind:null,nas:false,from:null,to:null,when:null},
   evidence:items.slice(0,8).map((it,i)=>({n:i+1,item:it,page:1,line:null,quote:'정규화는 중복을 줄인다'})),items,more,answer:null,ai:'off'}};
 let reply=answer(20,false);
 await page.route('**/api/ask?*',r=>r.fulfill({json:reply}));
 const rows=()=>page.locator('[aria-label="검색 결과"] [data-source-id], [aria-label="검색 결과"] > *').count();
 await page.goto((process.env.BASE||'http://127.0.0.1:5180')+'/#view=all&q='+encodeURIComponent('정규화'));
 await page.getByText('정규화 강의 20주차.pdf').waitFor();
 assert.equal(await page.locator('[data-more]').count(),0);
 await page.getByText(/^자료 20$/).first().waitFor();
 reply=answer(50,true);await page.goto((process.env.BASE||'http://127.0.0.1:5180')+'/#view=all&q='+encodeURIComponent('정규 화'));
 await page.getByText('정규화 강의 50주차.pdf').waitFor();
 await page.locator('[data-more]').filter({hasText:'관련도 높은 50개까지만 보여요'}).waitFor();
 await page.getByText(/^자료 50\+$/).first().waitFor();
 assert.deepEqual(problems,[]);void rows;
 console.log('all results: 20 matches all listed (8 numbered); 50 + more → notice and "50+"');
 }finally{await ctx.close();await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
