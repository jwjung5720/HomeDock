// Browser check (mocked search answers, writes nothing): Ctrl K names the store it could not search, offers a retry,
// keeps what the others found, and says "no results" only when all three answered.
// Needs the app on BASE (default 127.0.0.1:5180) and Chrome on CDP 9333.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
(async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9333');const ctx=await browser.newContext({viewport:{width:1280,height:800}});
 try{const page=await ctx.newPage();page.setDefaultTimeout(7000);
 const down=new Set();let docsCalls=0;
 const item={id:'kk1',title:'정규화 강의.pdf',kind:'pdf',where:{label:'자료함'},passage:null};
 await page.route('**/api/items?*',r=>down.has('items')?r.fulfill({status:503,json:{error:'잠시 문제'}}):r.fulfill({json:new URL(r.request().url()).searchParams.get('q')==='정규화'?[item]:[]}));
 await page.route('**/api/notes?*',r=>down.has('notes')?r.fulfill({status:503,json:{error:'잠시 문제'}}):r.fulfill({json:{notes:[]}}));
 await page.route('**/api/docs/search*',r=>{docsCalls++;return down.has('docs')?r.fulfill({status:503,json:{error:'잠시 문제'}}):r.fulfill({json:{docs:[]}})});
 await page.goto((process.env.BASE||'http://127.0.0.1:5180')+'/#view=home');
 const open=async q=>{await page.keyboard.press('Escape');await page.keyboard.press('Control+k');const box=page.getByRole('textbox',{name:'검색',exact:true});await box.fill(q);return box};
 const alert=()=>page.locator('.desk-quick [role=alert]');
 // only project documents down: named, no "no results", the retry finds the store back
 down.add('docs');await open('없는단어');
 await alert().filter({hasText:'프로젝트 문서를 검색하지 못했어요'}).waitFor();
 assert.equal(await page.getByText('일치하는 자료가 없어요.').count(),0);
 down.delete('docs');await alert().getByRole('button',{name:'다시 시도'}).click();
 await page.getByText('일치하는 자료가 없어요.').waitFor();assert.equal(await alert().count(),0);
 // documents store down while another store found something: that result stays openable
 down.add('docs');await open('정규화');await alert().waitFor();
 await page.locator('[data-source-id="kk1"]').waitFor();assert.match(await alert().innerText(),/나머지 결과는 위에/);
 // notes alone, and all three
 down.clear();down.add('notes');await open('메모만');await alert().filter({hasText:'메모를 검색하지 못했어요'}).waitFor();
 down.add('items');down.add('docs');await open('전부');await alert().filter({hasText:'자료·메모·프로젝트 문서를 모두 검색하지 못했어요'}).waitFor();
 // retry, then the query changes before it answers: the new query's answer is what shows
 down.clear();const before=docsCalls;await alert().getByRole('button',{name:'다시 시도'}).click();
 await page.getByRole('textbox',{name:'검색',exact:true}).fill('정규화');await page.locator('[data-source-id="kk1"]').waitFor();
 assert.equal(await alert().count(),0);assert(docsCalls>before);
 console.log('Ctrl K: failing store named (each alone, all three), retry, other results kept, no false "no results" OK');
 }finally{await ctx.close();await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
