import type { IncomingMessage, ServerResponse } from "node:http";
import { checkEvidence, ITEM_ID_RE } from "../shared/evidence.ts";
import { NOTE_ID_RE } from "../shared/notes.ts";
import { bodyDiff } from "../shared/lineDiff.ts";
import { hitAt } from "../shared/locate.ts";
import { contextPassage, contextTerms, distinctContext, type ContextEntry, type ContextResponse, type DuplicateCandidate, type WorkspaceState, type WatchStatus } from "../shared/workflow.ts";
import type { Item } from "../shared/types.ts";
import { UserError } from "./ingest.ts";
import type { WorkflowStore } from "./workflowStore.ts";

type Source = { title:string; text:string|null; revision:string; extractor:string; attachment?:string|null };
type Options = {
  db: WorkflowStore;
  read: (id:string, live?:boolean) => Promise<Source>;
  search: (terms:string[]) => Promise<{items:Item[]; partial:boolean}>;
  duplicates: (id:string) => Promise<DuplicateCandidate[]>;
  duplicateKey: (item:Item) => string|null;
  lastOpened: (id:string) => number;
  json: (req:IncomingMessage, limit?:number) => Promise<any>;
  send: (res:ServerResponse, status:number, value:unknown) => void;
};
const DAY = 86_400_000;
const ID = /^[\da-f]{8}-[\da-f-]{27}$/i;
const isSource = (id: unknown): id is string => typeof id === "string" && id.length <= 100 && (ITEM_ID_RE.test(id) || (id.startsWith("note:") && NOTE_ID_RE.test(id.slice(5))));
function name(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80) throw new UserError("이름을 1~80자로 써 주세요");
  return value.trim();
}
function workspace(value: any): WorkspaceState {
  if (value?.version !== 1 || typeof value.activeHash !== "string" || !value.activeHash.startsWith("#") || value.activeHash.length > 5000 ||
      !Array.isArray(value.tabs) || value.tabs.length > 100 || !Array.isArray(value.snaps) || value.snaps.length > 100 ||
      !Array.isArray(value.groups) || value.groups.length > 100 || typeof value.sideRail !== "boolean" ||
      !Number.isFinite(value.panelWidth) || !Number.isFinite(value.sourceWidth)) throw new UserError("작업 세션 형식이 올바르지 않아요");
  for (const row of value.tabs) {
    if (!row || typeof row.key !== "string" || typeof row.label !== "string" || (row.source != null && !isSource(row.source)) ||
        (row.note != null && (typeof row.note !== "string" || !NOTE_ID_RE.test(row.note)))) throw new UserError("탭 정보가 잘못됐어요");
  }
  for (const row of value.snaps) {
    if (!Array.isArray(row) || typeof row[0] !== "string" || !row[1] || typeof row[1] !== "object" || (row[1].open != null && !isSource(row[1].open)))
      throw new UserError("탭 위치가 잘못됐어요");
  }
  return value;
}

export function workflowRoutes(opts: Options) {
  const {db, send, json, read} = opts;
  let checking = false;
  // Watch checks run one at a time. Background failures stay visible and are retried the following day.
  async function check(id: string) {
    if (checking) return false;
    checking = true;
    try {
      const content = await read(id,true);
      if (content.text === null || content.text.length > 2_000_000) db.watchStatus(id,"failed");
      else db.recordRevision(id,content.revision,content.text,content.extractor);
    } catch(e) {
      const code = (e as { status?:number }).status;
      const status: WatchStatus = code === 404 ? "missing" : code === 503 ? "offline" : "failed";
      db.watchStatus(id,status);
    } finally {
      checking = false;
    }
    return true;
  }
  const timer = setInterval(async () => {
    if (checking) return;
    const now = Date.now();
    for (const id of db.dueWatches(now - DAY)) {
      // At most one queued source per tick. A minimum tick interval also bounds load on any one host.
      await check(id);
      break;
    }
  }, 5 * 60_000);
  timer.unref();

  async function context(noteId:string, selection:string, exclude?:string): Promise<ContextResponse> {
    const note = await read("note:"+noteId);
    const terms = contextTerms(selection || (note.title+"\n"+(note.text?.slice(0,3500)??"")));
    if (!terms.length) return { related:[], older:null, partial:false };
    const found = await opts.search(terms);
    const seen = new Map<string,Item>();
    for (const item of found.items) if (item.id !== "note:"+noteId && item.id !== exclude && item.where.state === "ok") seen.set(item.id,item);
    const readCandidate = async (item: Item) => {
      try {
        const src = await read(item.id);
        const hit = contextPassage(src.text?.slice(0,180_000) ?? "",terms);
        if (!hit) return null;
        const row: ContextEntry = { item, anchor:{itemId:item.id,start:hit.start,end:hit.end,revision:src.revision,quote:hit.quote},snippet:hit.quote,matched:hit.matched };
        return { id:item.id, key:opts.duplicateKey(item), row };
      } catch { return null; }
    };
    const top = [...seen.values()].slice(0,28);
    const candidates: NonNullable<Awaited<ReturnType<typeof readCandidate>>>[] = [];
    for (let offset = 0; offset < top.length && candidates.length < 9; offset += 5) {
      const chunk = await Promise.all(top.slice(offset,offset+5).map(readCandidate));
      for (const row of chunk) if (row) candidates.push(row);
    }
    const ranked = distinctContext(candidates.sort((a,b) => b.row.matched.length-a.row.matched.length));
    const hidden = new Set(db.hidden().map(row => row.id)), now = Date.now();
    const older = ranked.find(({id,row}) => !hidden.has(id) && Date.parse(row.item.createdAt) < now-30*DAY && opts.lastOpened(id) < now-7*DAY)?.row ?? null;
    const related = ranked.filter(x=>x.id!==older?.item.id).slice(0,3).map(x=>x.row);
    return { related, older, partial:found.partial };
  }

  return async (req:IncomingMessage,res:ServerResponse,u:URL) => {
    const method = req.method, path = u.pathname;
    const out = (body:unknown, code=200) => { send(res,code,body); return true; };
    const result = (ok:boolean) => ok ? out({ok:true}) : out({error:"이미 없어진 항목이에요"},404);
    if (path === "/api/workspaces") {
      if (method === "GET") return out(db.sessions());
      if (method === "POST") { const x = await json(req,512_000); return out(db.saveSession(name(x.name),workspace(x.workspace)),201); }
    }
    const segments = path.split("/");
    let id: string;
    try { id=decodeURIComponent(segments[3]??""); } catch { return false; }
    const action = segments[4];
    if (segments[2] === "workspaces" && ID.test(id ?? "")) {
      if (method === "PATCH") return result(db.renameSession(id,name((await json(req)).name)));
      if (method === "DELETE") return result(db.deleteSession(id));
    }
    if (path === "/api/evidence-boards") {
      if (method === "GET") return out(db.boards());
      if (method === "POST") return out(db.createBoard(name((await json(req)).name)),201);
    }
    if (segments[2] === "evidence-boards" && ID.test(id ?? "") && action === "cards") {
      if (method === "GET") {
        const cards=db.cards(id).slice(0,100);
        const cache=new Map<string,Promise<Source>>();
        const withStatus=[];
        for (const card of cards) {
          const ref=card.anchor;
          const loaded=cache.get(ref.itemId)??read(ref.itemId);
          cache.set(ref.itemId,loaded);
          try {
            const src=await loaded;
            const [latest,previous] = db.revisions(ref.itemId);
            const watched = latest && previous && latest.extractor===previous.extractor && latest.recordedAt>card.createdAt;
            const status=src.revision===ref.revision?(watched?"changed":"current"):!ref.quote?"changed":
              "hit" in checkEvidence(src.text,src.revision,ref)?"changed":"unresolved";
            withStatus.push({...card,status});
          } catch(e) {
            const code=(e as {status?:number}).status;
            withStatus.push({...card,status:code===404?"missing":code===503?"offline":"unavailable"});
          }
        }
        return out(withStatus);
      }
      if (method === "POST") {
        if (!db.boards().some(board => board.id === id)) return out({error:"근거 보드를 찾지 못했어요"},404);
        const x = await json(req);
        if (!isSource(x.itemId)) throw new UserError("원문 식별자가 잘못됐어요");
        if (db.cards(id).length>=100) throw new UserError("보드 하나에 근거를 100개까지 보관할 수 있어요");
        const src = await read(x.itemId);
        const from = x.start, to = x.end;
        const excerpt = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to > from && to-from <= 1000 && to <= (src.text?.length ?? 0)
          ? src.text!.slice(from,to) : null;
        if (x.revision !== src.revision || (excerpt ? x.quote !== excerpt : !src.attachment)) return out({error:"원문 위치를 확인할 수 없어요. 원문을 다시 열어 주세요."},409);
        const page = excerpt ? hitAt(src.text!,from,to).page : Number.isInteger(x.page) && x.page > 0 && x.page <= 10000 ? x.page : null;
        const anchor = {itemId:x.itemId,start:excerpt?from:0,end:excerpt?to:0,revision:src.revision,quote:excerpt};
        const card = db.addCard(id,src.title,anchor,page,src.attachment ?? null,typeof x.comment === "string" ? x.comment.slice(0,2000) : "");
        if (src.text && src.text.length <= 2_000_000) db.pinRevision(x.itemId,src.revision,src.text,src.extractor);
        return out(card,201);
      }
    }
    if (segments[2] === "evidence-cards" && ID.test(id ?? "")) {
      if (method === "DELETE") return result(db.deleteCard(id));
      if (method === "PATCH") {
        const x = await json(req);
        if (x.direction === 1 || x.direction === -1) return result(db.moveCard(id,x.direction));
        if (typeof x.comment !== "string" || x.comment.length > 2000) throw new UserError("코멘트는 2000자까지 쓸 수 있어요");
        return result(db.comment(id,x.comment));
      }
    }
    if (path === "/api/work-context" && method === "POST") {
      const x = await json(req);
      if (typeof x.noteId !== "string" || !NOTE_ID_RE.test(x.noteId)) throw new UserError("메모 식별자가 잘못됐어요");
      return out(await context(x.noteId,typeof x.selection === "string" ? x.selection.slice(0,1500) : "",isSource(x.exclude)?x.exclude:undefined));
    }
    if (path === "/api/resurface-hidden" && method === "GET") {
      const hidden = db.hidden().slice(0,100);
      return out(await Promise.all(hidden.map(async entry => ({...entry,title:await read(entry.id).then(s => s.title,() => "열 수 없는 자료")}))));
    }
    if (segments[2] === "resurface-hidden" && isSource(id)) {
      if (method === "DELETE") { db.unhide(id); return out({ok:true}); }
      if (method === "PUT") {
        const x = await json(req);
        if (typeof x.forever !== "boolean") throw new UserError("숨김 기간이 잘못됐어요");
        db.hide(id,x.forever ? null : Date.now()+7*DAY);
        return out({ok:true});
      }
    }
    if (segments[2] === "duplicates" && isSource(id)) {
      if (method === "GET") return out((await opts.duplicates(id)).map(row => {
        const verdict=db.duplicateVerdict(id,row.node.id);
        return {...row,verdict,distinct:verdict==="distinct"};
      }));
      if (method === "PUT") {
        const x = await json(req);
        if (!isSource(x.other) || x.other === id) throw new UserError("비교할 두 자료를 확인해 주세요");
        const verdict=x.verdict!==undefined?x.verdict:typeof x.distinct==="boolean"?(x.distinct?"distinct":null):undefined;
        if (verdict!==null&&verdict!=="distinct"&&verdict!=="candidate"&&verdict!=="later") throw new UserError("판정 값이 잘못됐어요");
        db.reviewDuplicate(id,x.other,verdict);
        return out({ok:true});
      }
    }
    if (segments[2] === "source-watch" && isSource(id)) {
      if (method === "GET" && action === "diff") {
        const a = db.revision(id,u.searchParams.get("before") ?? ""), b = db.revision(id,u.searchParams.get("after") ?? "");
        if (!a || !b) return out({error:"보존된 두 버전을 찾지 못했어요"},404);
        if (a.extractor !== b.extractor) return out({error:"추출 방식이 달라 원문 변경으로 비교할 수 없어요"},409);
        return out({before:a.text,after:b.text,lines:bodyDiff(a.text,b.text)});
      }
      if (method === "PUT") {
        const x = await json(req);
        if (typeof x.enabled !== "boolean") throw new UserError("추적 설정이 올바르지 않아요");
        if(x.enabled&&!db.watch(id).enabled){
          if(db.watchCount()>=200)throw new UserError("동시에 자료 200개까지 추적할 수 있어요");
          await read(id);
        }
        db.setWatch(id,x.enabled);
        if (x.enabled && db.watch(id).checkedAt === null) await check(id);
      }
      if (method === "POST" && action === "check") {
        if (!db.watch(id).enabled) return out({error:"변경 추적을 먼저 켜 주세요"},409);
        if (!await check(id)) return out({error:"다른 자료를 확인 중이에요. 잠시 뒤 다시 시도해 주세요."},409);
      }
      if (method === "GET" || method === "PUT" || (method === "POST" && action === "check")) return out({ ...db.watch(id), revisions:db.revisions(id) });
    }
    return false;
  };
}
