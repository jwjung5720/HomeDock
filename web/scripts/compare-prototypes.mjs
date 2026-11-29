// Drives the three workspace prototypes through the same task and captures them at the same size.
// Task: caret at the end of the sentence being written → Ctrl K → first result → select a passage in the source
// → quote → check the quote landed in that sentence and the caret is right after it.
import { chromium } from "playwright-core";
import { resolve } from "node:path";
const base = process.env.BASE || "http://127.0.0.1:5180/workspace-design/";
const out = resolve(process.cwd(), "../docs/workspace/proto");
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const rows = [];
try {
  for (const id of ["a", "b", "c"]) {
    for (const [w, h] of [[1440, 900], [1280, 800]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: "ko-KR" });
      const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(base + id + ".html"); await p.waitForTimeout(300);
      let keys = 0;
      await p.keyboard.type("주요 출처는 다음과 같다 "); keys++;
      if (w === 1440) await p.screenshot({ path: `${out}/${id}-1-writing.png` });
      await p.keyboard.press("Control+k"); keys++;
      await p.waitForTimeout(350);
      const sentenceVisible = await p.evaluate(() => { const el = [...document.querySelectorAll("#ed p")][2]; const r = el.getBoundingClientRect(); const x = r.left + 20, y = r.top + 8; const top = document.elementFromPoint(x, y); return !!top && (el === top || el.contains(top)); });
      if (w === 1440) await p.screenshot({ path: `${out}/${id}-2-search.png` });
      await p.keyboard.press("Enter"); keys++;
      await p.waitForTimeout(500);
      // select the first sentence of the highlighted paragraph and release the mouse over it
      const sel = await p.evaluate(() => { const on = document.querySelector("p.on"); if (!on) return null; const t = on.firstChild; const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, Math.min(t.length, 62)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); const b = r.getBoundingClientRect(); return { x: b.left + 10, y: b.top + 8 }; });
      await p.mouse.move(sel.x, sel.y); await p.evaluate(() => document.querySelector("p.on").dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));
      await p.waitForTimeout(200);
      const btn = p.locator("#bQuote, #qbar button, #qbtn").filter({ visible: true }).first();
      await btn.click(); keys += 2; // select + click
      await p.waitForTimeout(500);
      const res = await p.evaluate(() => {
        const ps = [...document.querySelectorAll("#ed p")]; const third = ps[2];
        const quoteEl = third.querySelector(".cite, q.qt, sup.n");
        const s = getSelection(); const caretIn = s.anchorNode && third.contains(s.anchorNode);
        const memo = document.querySelector("#ed").getBoundingClientRect().width;
        return { inSentence: !!quoteEl, textAfterTyped: third.textContent.includes("주요 출처는 다음과 같다"), caretIn, memoWidth: Math.round(memo), focusInMemo: document.activeElement?.id === "ed" };
      });
      if (w === 1440) await p.screenshot({ path: `${out}/${id}-3-quoted.png` });
      // next day: click the citation to reopen the source at the passage
      console.error(id, w, JSON.stringify(res)); await p.locator("#ed .cite, #ed sup.n").first().click({ timeout: 4000 }); await p.waitForTimeout(500);
      const reopened = await p.evaluate(() => !!document.querySelector("p.on") && getComputedStyle(document.querySelector("p.on").closest("section, aside, .read, .page") || document.body).display !== "none");
      if (w === 1440) await p.screenshot({ path: `${out}/${id}-4-reopen.png` });
      rows.push({ id, w, keys, sentenceVisibleDuringSearch: sentenceVisible, ...res, reopened, errors: errs.length });
      await ctx.close();
    }
  }
} finally { await browser.close(); }
console.table(rows);
