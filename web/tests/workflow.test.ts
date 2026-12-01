import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { pageText, publicIPv4, robotsAllows } from "../server/publicPage.ts";
import { WorkflowStore } from "../server/workflowStore.ts";
import { contextPassage, contextTerms, distinctContext } from "../shared/workflow.ts";

describe("workspace workflows", () => {
  it("saves a named workspace independently of the last-work autosave", () => {
    const store = new WorkflowStore(new DatabaseSync(":memory:"));
    const session = store.saveSession("논문 작업", {version: 1, activeHash: "#open=pdf", tabs: [], snaps: [], groups: [], panelWidth: 228, sourceWidth: 510, sideRail: false});
    expect(store.sessions()).toEqual([session]);
    store.renameSession(session.id, "두 번째 작업");
    expect(store.sessions()[0].workspace.activeHash).toBe("#open=pdf");
    store.deleteSession(session.id);
    expect(store.sessions()).toEqual([]);
  });

  it("finds actual Korean and English/code passages and rejects unrelated text", () => {
    const terms = contextTerms("## 전시 홍보 BufferOverflow buffer overflow");
    expect(contextPassage("여기는 무관한 자료입니다.", terms)).toBeNull();
    const text = "머리말입니다.\n전시 홍보 체크리스트와 buffer overflow 실험을 검토한다.\n마지막 줄";
    const hit = contextPassage(text, terms)!;
    expect(text.slice(hit.start, hit.end)).toBe(hit.quote);
    expect(hit.quote).toContain("전시 홍보");
    expect(hit.matched).toContain("buffer");
  });

  it("deduplicates candidates only when the same source, exact hash, or URL is known", () => {
    const result = distinctContext([{id:"a", key:"hash:x"}, {id:"b", key:"hash:x"}, {id:"a", key:null}, {id:"c", key:null}]);
    expect(result.map(row => row.id)).toEqual(["a","c"]);
  });

  it("retains excerpts and limits only unpinned revisions", () => {
    const store = new WorkflowStore(new DatabaseSync(":memory:"));
    const board = store.createBoard("근거");
    const anchor = { itemId:"pdf", start:0, end:2, revision:"v1", quote:"원문" };
    const card = store.addCard(board.id, "자료", anchor, 1, null, "");
    store.setWatch("pdf", true);
    for (let i = 1; i <= 12; i++) store.recordRevision("pdf", "v"+i, "본문 "+i, "extractor", i);
    expect(store.revisions("pdf")).toHaveLength(11);
    expect(store.revision("pdf", "v1")?.text).toBe("본문 1");
    expect(store.cards(board.id)[0]).toEqual(card);
  });

  it("stores temporary and permanent hides and clears them independently", () => {
    const store = new WorkflowStore(new DatabaseSync(":memory:"));
    store.hide("a", 100);
    store.hide("b", null);
    expect(store.hidden(101).map(entry => entry.id)).toEqual(["b"]);
    store.unhide("b");
    expect(store.hidden(101)).toEqual([]);
    store.distinguish("a", "b", true);
    expect(store.isDistinct("b", "a")).toBe(true);
  });
  it("records a reverted source as the latest change without replacing evidence history", () => {
    const store=new WorkflowStore(new DatabaseSync(":memory:"));
    store.setWatch("web",true);
    store.recordRevision("web","first","before","extractor",10);
    store.recordRevision("web","second","after","extractor",20);
    store.recordRevision("web","first","before","extractor",30);
    expect(store.revisions("web").map(row=>row.recordedAt)).toEqual([30,20,10]);
    expect(store.revision("web","first")?.text).toBe("before");
    expect(store.watch("web").status).toBe("changed");
  });

  it("restricts watch connections and follows robots allow and disallow", () => {
    for(const addr of ["127.0.0.1","192.168.1.2","10.0.0.2","169.254.169.254","100.100.100.200","::ffff:127.0.0.1","::1","0.0.0.0"])
      expect(publicIPv4(addr)).toBe(false);
    expect(publicIPv4("93.184.216.34")).toBe(true);
    const robots="User-agent: *\nDisallow: /private\nAllow: /private/about\nDisallow: /*.pdf$";
    expect(robotsAllows(robots,"/private")).toBe(false);
    expect(robotsAllows(robots,"/private/about")).toBe(true);
    expect(robotsAllows(robots,"/files/letter.pdf")).toBe(false);
    const page=(updated:string)=>`<header>공지 ${updated}</header><main><p>본문</p><aside>${updated}</aside><p>다음 문단</p></main>`;
    expect(pageText(page("오늘"))).toEqual(pageText(page("어제")));
    expect(pageText(page("오늘"))).toContain("본문\n");

  });

  it("measures passage matching on 30 independently labeled Korean, English, and mixed fixture queries", () => {
    const documents = [
      "포스터는 전시 홍보를 위해 관람객 동선과 인쇄 일정을 확인한다.",
      "S3 multipart upload saves bandwidth and resumes interrupted transfers.",
      "개행 처리에는 Unicode normalization, NFC, UTF-8 케이스가 있다.",
      "회로 측정에서 접지 전압과 전류 센서를 사용한다.",
      "시험 보고서는 PDF 인용과 각주를 원문 페이지에 연결한다.",
      "Memory allocator avoids heap fragmentation with allocation bins.",
      "문서 작업은 탭 복원과 분할 화면에서 PDF 페이지를 유지한다.",
      "NAS 백업에서 스냅샷 복구와 권한을 확인한다.",
      "캘린더 일정의 보고서 마감과 발표 시간을 수정한다.",
      "WebGL 카메라 이동에는 픽셀 비율과 렌더링 주기가 관련된다.",
    ];
    const match: [string,number][] = [
      ["전시 홍보",0],["관람객 동선",0],["인쇄 포스터",0],["multipart upload",1],["interrupted transfers",1],["S3 bandwidth",1],
      ["Unicode normalization",2],["NFC 개행",2],["전압 접지",3],["전류 센서",3],["PDF 각주",4],["원문 인용",4],
      ["heap fragmentation",5],["allocation bins",5],["탭 복원",6],["분할 화면",6],["NAS 백업",7],["스냅샷 복구",7],
      ["캘린더 마감",8],["발표 시간",8],["WebGL 카메라",9],["렌더링 주기",9],
    ];
    const irrelevant=["환율 계산","샴푸 구매","electoral survey","spring equinox","고등어 회","pixel bakery","parking pass","파랑 풍선"];
    const result=(query:string)=>documents.flatMap((text,index)=>{
      const hit=contextPassage(text,contextTerms(query));
      return hit?[{index,score:hit.matched.length}]:[];
    }).sort((a,b)=>b.score-a.score).slice(0,5);
    const hitRate=match.filter(([query,want])=>result(query).some(row=>row.index===want)).length/match.length;
    const precision=match.reduce((sum,[query,want])=>sum+result(query).filter(row=>row.index===want).length/5,0)/match.length;
    const falseRate=irrelevant.filter(query=>result(query).length>0).length/irrelevant.length;
    console.info(`Synthetic paragraph-only: Hit@5 ${hitRate}, Recall@5 ${hitRate}, Precision@5 ${precision}, irrelevant ${falseRate}`);
    expect(hitRate).toBeGreaterThanOrEqual(.75);
    expect(falseRate).toBeLessThanOrEqual(.20);
  });

});
