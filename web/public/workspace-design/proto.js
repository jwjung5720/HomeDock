// Shared example data and helpers for the three workspace prototypes (A Precision, B Editorial, C Original ReFind).
// Everything here is made-up sample data; nothing is read from or written to the real app.
window.PROTO = (() => {
  const memo = {
    title: "사용자 재탐색 행동 연구 — 2학기 기말 보고서 초안 (인터뷰 3회차 반영)",
    paras: [
      "2. 관찰",
      "인터뷰 참가자 9명 중 7명은 예전에 본 자료를 다시 찾을 때 파일 이름보다 읽었던 문장을 먼저 떠올렸다.",
      "이 경향은 공공 정책 보고서에서도 확인된다. ",
      "다음 단락에서는 이 경향이 검색 방식에 주는 영향을 정리한다.",
    ],
    caretPara: 2, // the sentence being written
  };
  const otherMemos = ["참고 메모 1 · 지난 학기 인터뷰 정리", "참고 메모 2 · 검색 로그 분석", "참고 메모 3 · 교수님 피드백"];
  const sources = [
    {
      id: "plan", short: "기본계획", kind: "PDF", pages: 38,
      title: "2026_서울시_청년정책_기본계획_최종보고서(배포용)_수정본_v3.pdf",
      page: 4,
      paras: [
        "제2장 정책 환경 분석",
        "1. 정보 접근 행태의 변화",
        "청년층은 필요한 정보를 다시 찾을 때 문서의 제목이나 저장 위치보다 이전에 읽은 문장과 장면을 단서로 삼는 경향이 강하다. 설문 응답자의 64.2%가 \"내용은 기억나지만 어디에 있었는지 모르겠다\"고 답했다.",
        "이러한 경향은 정책 정보 제공 방식에도 시사점을 준다. 문서 단위의 목록보다 문장 단위의 검색과 출처 표시가 필요하다.",
        "2. 디지털 정보 격차",
        "모바일 기기 이용률은 98%를 넘지만, 긴 문서를 끝까지 읽는 비율은 21%에 그쳤다.",
      ],
      hit: 2, quoteFrom: "청년층은 필요한 정보를 다시 찾을 때", quoteTo: "단서로 삼는 경향이 강하다.",
    },
    { id: "hci", short: "재발견 연구", kind: "PDF", pages: 12, title: "Re-finding_behavior_in_personal_information_management_2019.pdf", page: 7,
      paras: ["4.2 Cues used for re-finding", "Participants most often recalled a phrase or a visual detail rather than the file name or folder.", "Location-based cues were reported by only 18% of participants."], hit: 1 },
    { id: "web", short: "검색 UX 글", kind: "웹", pages: 1, title: "문장으로 찾는 검색 — 개인 지식 관리 도구의 검색 UX 정리 (블로그 저장본)", page: 1,
      paras: ["저장한 글을 다시 찾을 때 사람들은 제목이 아니라 '그때 읽은 한 줄'을 기억한다.", "그래서 검색 결과에는 문서 제목보다 일치한 문장을 먼저 보여 주는 편이 낫다."], hit: 0 },
    { id: "shot", short: "회의 캡처", kind: "이미지", pages: 1, title: "스크린샷_2026-11-12_팀회의_화이트보드.png", page: 1, paras: ["(이미지 · 글자 인식) 다시 찾기 = 문장 기억 + 대략의 시기"], hit: 0 },
  ];
  const query = "다시 찾을 때 문장";
  /** search over the sample sources: documents → pages → paragraphs */
  const search = (q) => {
    const terms = q.trim().split(/\s+/).filter(Boolean);
    const out = [];
    for (const s of sources) s.paras.forEach((p, i) => {
      const score = terms.filter((t) => p.includes(t) || s.title.includes(t)).length;
      if (score) out.push({ source: s, para: i, text: p, score });
    });
    return out.sort((a, b) => b.score - a.score);
  };
  const mark = (text, q) => {
    let html = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    for (const t of q.trim().split(/\s+/).filter((t) => t.length > 1)) html = html.split(t).join(`<mark>${t}</mark>`);
    return html;
  };
  /** middle-ellipsis for long Korean file names: keeps the start and the distinguishing end */
  const middle = (s, n = 26) => (s.length <= n ? s : s.slice(0, Math.ceil(n * 0.55)) + "…" + s.slice(-Math.floor(n * 0.4)));

  // caret handling for contenteditable memos
  let saved = null;
  const saveCaret = () => {
    const sel = getSelection();
    if (sel.rangeCount) saved = sel.getRangeAt(0).cloneRange();
  };
  const restoreCaret = (root) => {
    root.focus();
    const sel = getSelection();
    sel.removeAllRanges();
    if (saved && root.contains(saved.startContainer)) sel.addRange(saved);
    else { const r = document.createRange(); r.selectNodeContents(root); r.collapse(false); sel.addRange(r); }
  };
  /** put a node where the writer's caret was, then leave the caret right after it */
  const insertAtCaret = (root, node) => {
    restoreCaret(root);
    const r = getSelection().getRangeAt(0);
    r.deleteContents();
    r.insertNode(node);
    r.setStartAfter(node);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    saveCaret();
  };
  const caretAtEndOf = (el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    saveCaret();
  };
  return { memo, otherMemos, sources, query, search, mark, middle, saveCaret, restoreCaret, insertAtCaret, caretAtEndOf };
})();
