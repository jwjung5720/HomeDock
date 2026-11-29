// AI-user sessions on ReFind, after CAPSLOCK's "readers that act" setup:
// - the user is a model call with NO tools: each step it gets its goal, its own earlier steps (text), and a
//   screenshot of the page, and answers one action as JSON. It never sees HTML, DOM, source, docs or the check.
// - each session: fresh test data (no personal data), its own ReFind server and stand-in Karakeep, fresh browser.
// - a hidden step cap; the user may stop like a person would ("give_up").
// - everything is logged per step (screenshot, thought, action, what was under the click, address) for a
//   separate evaluator, which also gets the goal's check and the app's final state.
// Run (from ~/refind/web after `npm run build`): node ../ux-lab/run.mjs [goal ids…] [--model sonnet] [--tag name]
import { spawn, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, appendFile, symlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "../web/node_modules/playwright-core/index.mjs";
import { fakeKarakeep } from "./fake-karakeep.mjs";
import { makeNas, seedMemos } from "./seed.mjs";

const lab = resolve(import.meta.dirname), web = resolve(lab, "../web");
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const model = opt("--model", "sonnet"), tag = opt("--tag", "r1");
const CAP = Number(opt("--cap", "25"));
const { persona, goals } = JSON.parse(await readFile(join(lab, "goals.json"), "utf8"));
const chosen = args.length ? goals.filter((g) => args.includes(g.id)) : goals;
const VIEW = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const runs = join(lab, "runs", tag);
await mkdir(runs, { recursive: true });

const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9333");

// the NAS template, made once per tag
const template = join(runs, "_nas");
if (!existsSync(template)) {
  const ctx = await browser.newContext();
  const files = await makeNas(template, await ctx.newPage());
  await ctx.close();
  console.log(`test NAS: ${files.length} files`);
}

const SYSTEM = (viewport) => `${persona}

화면은 ${VIEW[viewport].width}×${VIEW[viewport].height} 픽셀 스크린샷으로만 보인다. 매 단계 행동 하나만 정해서 JSON 하나로만 답해라(다른 글 없이).
{"thought": "지금 무엇을 하려는지 한두 문장(사람의 속마음처럼)",
 "action": "click" | "double_click" | "type" | "key" | "scroll" | "back" | "wait" | "done" | "give_up",
 "x": 클릭/스크롤할 가로 픽셀, "y": 세로 픽셀,
 "text": "type일 때 입력할 글자(줄바꿈은 \\n)",
 "key": "key일 때 누를 키 (예: Enter, Escape, Backspace, Tab, Control+a, Control+k)",
 "dy": "scroll일 때 아래로 양수/위로 음수 픽셀",
 "report": "done이면 목표의 결과(찾은 답, 한 일), give_up이면 그만두는 이유"}
type은 지금 커서가 있는 칸에 입력된다(먼저 그 칸을 클릭해라). back은 브라우저의 뒤로 가기다.`;

function ask(cwd, system, content) {
  const msg = JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
  const r = spawnSync("claude", ["-p", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json", "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence", "--model", model, "--system-prompt", system],
    { cwd, input: msg, encoding: "utf8", maxBuffer: 64 << 20, timeout: 180_000 });
  let text = "", cost = 0;
  for (const l of (r.stdout || "").split("\n")) {
    try { const d = JSON.parse(l); if (d.type === "result") { text = d.result || ""; cost = d.total_cost_usd || 0; } } catch {}
  }
  return { text, cost, err: r.status ? (r.stderr || "").slice(0, 300) : "" };
}
const parse = (t) => { const m = t.match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch { return null; } };

for (const g of chosen) {
  const dir = join(runs, `${g.id}-${model}`);
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, "shots"), { recursive: true });
  const agentCwd = await mkdtemp(join(tmpdir(), "ux-user-")); // empty: nothing to read even by accident
  const work = await mkdtemp(join(tmpdir(), "ux-app-"));
  await cp(template, join(work, "학교NAS"), { recursive: true, preserveTimestamps: true });
  await symlink(join(web, "dist"), join(work, "dist"));
  const kk = fakeKarakeep(), kkPort = await kk.listen();
  const port = 15300 + Math.floor(Math.random() * 500), url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(web, "build/server/index.js")], {
    cwd: work, stdio: ["ignore", "ignore", "pipe"],
    env: { PATH: process.env.PATH, HOME: work, NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), NAS_ROOTS: "학교NAS=" + join(work, "학교NAS"), REFIND_DATA_DIR: join(work, "data"), KARAKEEP_URL: `http://127.0.0.1:${kkPort}`, KARAKEEP_API_KEY: "lab-only" },
  });
  let serr = ""; server.stderr.on("data", (c) => (serr += c));
  const log = (o) => appendFile(join(dir, "steps.jsonl"), JSON.stringify(o) + "\n");
  let ctx;
  try {
    for (let i = 0; i < 100 && !(await fetch(url + "/api/health").then((r) => r.ok, () => false)); i++) await delay(100);
    for (let i = 0; i < 400; i++) {
      const s = await fetch(url + "/api/nas/status").then((r) => r.json());
      const r = s.roots[0];
      if (r && r.files > 0 && r.pending === 0 && !s.working) break;
      await delay(250);
    }
    const seeded = await seedMemos(url, join(work, "data", "notes.db"));
    const v = VIEW[g.viewport];
    ctx = await browser.newContext({ viewport: v, locale: "ko-KR", timezoneId: "Asia/Seoul" });
    const p = await ctx.newPage();
    const console_ = [];
    p.on("pageerror", (e) => console_.push("pageerror: " + e.message));
    p.on("console", (m) => m.type() === "error" && console_.push(m.text()));
    await p.goto(url + "/");
    await delay(1500);
    const history = [];
    let end = null, cost = 0;
    const t0 = Date.now();
    for (let step = 1; step <= CAP && !end; step++) {
      const shot = join(dir, "shots", `${String(step).padStart(2, "0")}.png`);
      const png = await p.screenshot({ path: shot });
      const content = [
        { type: "text", text: `목표: ${g.goal}\n\n지금까지 한 일:\n${history.length ? history.join("\n") : "(아직 없음, 방금 앱을 열었다)"}\n\n지금 화면:` },
        { type: "image", source: { type: "base64", media_type: "image/png", data: png.toString("base64") } },
      ];
      const tm = Date.now();
      let r = ask(agentCwd, SYSTEM(g.viewport), content);
      let a = parse(r.text);
      if (!a) { r = ask(agentCwd, SYSTEM(g.viewport), [...content, { type: "text", text: "JSON 하나로만 답해라." }]); a = parse(r.text); }
      cost += r.cost;
      const before = p.url();
      let hit = null;
      if (a && ["click", "double_click", "scroll"].includes(a.action) && Number.isFinite(a.x)) {
        hit = await p.evaluate(([x, y]) => {
          const el = document.elementFromPoint(x, y);
          if (!el) return null;
          const c = el.closest("button,a,input,textarea,select,[role],summary,label") || el;
          return { tag: c.tagName.toLowerCase(), role: c.getAttribute("role"), label: (c.getAttribute("aria-label") || c.getAttribute("title") || c.textContent || c.getAttribute("placeholder") || "").trim().replace(/\s+/g, " ").slice(0, 80) };
        }, [a.x, a.y]).catch(() => null);
      }
      let error = r.err || (a ? "" : "unparsable answer: " + r.text.slice(0, 200));
      try {
        if (!a) {}
        else if (a.action === "click") await p.mouse.click(a.x, a.y);
        else if (a.action === "double_click") await p.mouse.dblclick(a.x, a.y);
        else if (a.action === "type") await p.keyboard.type(String(a.text ?? ""), { delay: 15 });
        else if (a.action === "key") await p.keyboard.press(String(a.key));
        else if (a.action === "scroll") { await p.mouse.move(a.x ?? v.width / 2, a.y ?? v.height / 2); await p.mouse.wheel(0, Number(a.dy) || 400); }
        else if (a.action === "back") await p.goBack().catch(() => {});
        else if (a.action === "wait") await delay(1500);
        else if (a.action === "done" || a.action === "give_up") end = a.action;
      } catch (e) { error = (error ? error + "; " : "") + (e.message || "").split("\n")[0]; }
      await delay(900);
      const o = { step, ms_model: Date.now() - tm, ...a, hit, url_before: before, url_after: p.url(), error: error || undefined, cost: r.cost };
      await log(o);
      const did = !a ? "(답을 이해하지 못함)" : a.action === "click" || a.action === "double_click" ? `${a.action} (${a.x},${a.y})` : a.action === "type" ? `type "${a.text}"` : a.action === "key" ? `key ${a.key}` : a.action === "scroll" ? `scroll ${a.dy}` : a.action;
      history.push(`${step}. ${a?.thought ?? ""} → ${did}${error && !error.startsWith("unparsable") ? " (실패: " + error.slice(0, 80) + ")" : ""}`);
      console.log(`[${g.id}] ${step}: ${did} — ${(a?.thought || "").slice(0, 70)}`);
      if (end) { await p.screenshot({ path: join(dir, "shots", "final.png") }); }
    }
    // the app's state at the end, for the evaluator (the user never sees this)
    const notes = (await fetch(url + "/api/notes?limit=500").then((r) => r.json())).notes;
    const seededIds = new Set(seeded.map((m) => m.id));
    const changed = [];
    for (const n of notes) {
      const full = await fetch(url + "/api/notes/" + n.id).then((r) => r.json());
      const orig = seeded.find((m) => m.id === n.id);
      if (!seededIds.has(n.id) || (orig && orig.body !== full.body) || (orig && orig.title !== full.title)) changed.push({ id: n.id, new: !seededIds.has(n.id), title: full.title, body: full.body, before: orig ? orig.body : null });
    }
    const todos = await fetch(url + "/api/todos?from=2026-08-01&to=2027-01-31").then((r) => r.json()).catch(() => []);
    const last = JSON.parse((await readFile(join(dir, "steps.jsonl"), "utf8")).trim().split("\n").pop());
    await writeFile(join(dir, "session.json"), JSON.stringify({
      goal: g, model, viewport: g.viewport, cap: CAP, steps: last.step, end: end ?? "cap", report: last.report ?? null,
      seconds: Math.round((Date.now() - t0) / 1000), cost_usd: Number(cost.toFixed(3)),
      final_url: p.url(), notes_changed: changed, todos, console_errors: console_,
    }, null, 2));
    console.log(`[${g.id}] → ${end ?? "cap"} in ${last.step} steps, $${cost.toFixed(3)}`);
  } catch (e) {
    console.error(`[${g.id}] session error:`, e.message, serr.slice(-500));
    await writeFile(join(dir, "session-error.txt"), String(e.stack) + "\n" + serr.slice(-2000));
  } finally {
    await ctx?.close().catch(() => {});
    server.kill();
    await kk.close();
    await rm(work, { recursive: true, force: true });
    await rm(agentCwd, { recursive: true, force: true });
  }
}
await browser.close();
