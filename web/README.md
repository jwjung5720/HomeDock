# ReFind web

넣어 둔 링크·파일·스크린샷과 NAS 폴더를 글자까지 색인해서, 기억나는 말이나 복사한 문장으로 다시 찾고 원본의 그 자리를 여는 개인용 웹앱.
Karakeep(수정 없음, v0.34.1)을 저장·글자 읽기·검색 엔진으로 쓰고, 그 위에 ReFind 서버와 화면을 얹었다.

현재 개발본의 검토 결과와 후속 기능 후보는 [개발 검토 및 개선안](DEVELOPMENT_REVIEW_2026-11-19.md)에 있다. 그 문서의 우선 수정 1~4번은 반영했다(아래 "알려진 사항" 참고).

## 실행

1. Karakeep: `cd ../karakeep && docker compose up -d` (http://127.0.0.1:3000, 로그인 정보는 `../karakeep/.credentials`)
2. ReFind: 이 폴더에서
   - 개발: `npm run dev` → http://127.0.0.1:5173
   - 실사용: `npm run build && npm start` → http://127.0.0.1:5180 (`HOST=0.0.0.0`이면 같은 공유기 안 다른 기기에서도 접속)
3. 확인: `npm run check`(타입), `npm test`(vitest)

이 PC의 Node 22.22.1은 TypeScript 직접 실행을 지원하지 않아 서버는 `tsc`로 `build/`에 컴파일해 실행한다.

### `.env.local`

| 변수 | 필수 | 뜻 |
|---|---|---|
| `KARAKEEP_URL`, `KARAKEEP_API_KEY` | 예 | Karakeep 주소와 API 키. 키는 서버에만 있고 브라우저 코드에는 들어가지 않는다. |
| `HOST`, `PORT` | | 기본 `127.0.0.1`, `5180`. 내부망 접속은 `HOST=0.0.0.0` + 방화벽에서 내부망만 허용. |
| `NAS_ROOTS` | | `이름=/경로;이름2=/경로2`. 서버에서만 정한다. |
| `NAS_SCAN_MINUTES` | | NAS 다시 훑는 간격(기본 10분). |
| `AI_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL` | | `AI_PROVIDER=gemini`와 Google AI Studio에서 발급한 `GEMINI_API_KEY`로 Gemini를 연결한다. 모델 기본값은 `gemini-3.1-flash-lite`다. |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | | 기존 OpenAI 호환 채팅 API 설정. Gemini를 선택하지 않았을 때 쓰인다. |

Gemini를 켜려면 서버의 `.env.local`에 키와 공급자 설정을 저장하고 ReFind 서버를 재시작한다. 검색 결과에서 **Gemini로 답 만들기**를 눌렀을 때 검색어와 결과의 짧은 발췌문 및 출처가 Google에 전달된다. Gemini API 사용량은 해당 키의 API 프로젝트 요금제가 적용된다. [Google AI Studio API 키](https://aistudio.google.com/apikey) · [Gemini API 요금](https://ai.google.dev/gemini-api/docs/pricing)

## 기능

- **넣기**: 파일·스크린샷·링크를 넣으면 Karakeep이 저장하고 글자를 읽는다(이미지 OCR은 한국어+영어). 처리 상황은 아래 팝업에 보이고, 같은 파일을 두 번 넣으면 알려 준다.
- **질문으로 찾기**: "지난주 넣은 발표 PDF"처럼 물으면 기간·종류·NAS 여부를 알아듣고 찾는다. Gemini를 설정하면 결과에서 원문 발췌와 근거 번호가 붙은 답변을 요청할 수 있다.
- **문장으로 찾기**: 복사한 문장이 그대로 나오는 곳을 문서마다 모두 보여주고, 누르면 원문의 그 줄(PDF는 쪽)로 연다. 띄어쓰기·줄바꿈·한글 조합형(NFD) 차이는 같은 문장으로 본다. 후보 문서는 묶음으로 끝까지 확인하며, "0곳"은 모든 후보를 확인한 뒤에만 표시한다. 원문을 읽지 못한 문서는 따로 알려 준다.
- **저장한 구절과 변경점**: 문장으로 찾아 연 대목은 저장된다. 문서가 고쳐지면 각 구절을 다시 찾아 다섯 가지로 구별한다.
  - 그대로 · 위치만 옮겨짐(글은 같음) · **내용이 바뀜**(앞뒤 문맥으로 찾은 새 문장) · 여러 곳(후보 중 고르기) · 사라짐(저장 당시 문맥 표시)
  - 바뀐 구절은 홈에 "저장한 구절이 바뀌었어요" 카드로 뜨고, 문서 화면에서 저장/지금 두 문장을 바뀐 단어만 표시해 보여준다.
  - "확인"하면 새 문장으로 저장되고 이전 문장은 기록으로 남는다. 사라진 구절은 지울 수 있다.
- **홈 캘린더**: 월 달력과 오늘 카드. 파일 속 날짜("11월 26일까지 제출")를 할 일로 제안한다. 날짜마다 그날 필요한 자료(할 일에 연결된 자료 → 할 일 제목으로 찾은 자료 → 그날 넣은 자료)를 📎로 표시하고, 누르면 가벼운 미리보기 팝업이 뜬다(Esc·✕·바깥 클릭으로 닫힘).
- **3D 자료 지도**: 홈 아래. 위치별 무리, 같은 파일·비슷한 글 연결선, 지도 안 검색. 휠은 페이지 스크롤, Ctrl+휠은 확대.
- **비슷한 글 근거 보기**: 지도의 연결선에 마우스를 올리면 두 문서와 점수가 보이고, 누르면 근거 화면이 열린다. 문서 화면의 "지도에서 이어진 자료"에서도 열 수 있다(휴대폰·3D 없는 브라우저 포함).
  - 지도가 비교한 범위(각 문서 앞 6,000자)와 실제 글 길이를 함께 표시한다.
  - 그 범위를 문단으로 나눠 가장 비슷한 문단 쌍을 나란히 보여준다. 쌍마다 두 글이 함께 쓰는 표현 중 몇 %가 그 쌍에 있는지 보여주고, 공통 낱말을 표시한다.
  - 공통 표현 대부분이 두 문서의 첫 문단에 있으면 "머리말이 비슷해서 이어진 것일 수 있어요"라고 알려 준다.
  - "원문에서 보기"로 그 문단을 원문에서 칠해 연다.
- **폴더**: NAS 폴더를 그대로 탐색. 파일마다 색인 상태(완료·대기·실패·미지원·사라짐)를 보여준다.

## 프로젝트 문서와 Claude Code MCP (첫 버전, 2026-11-25)

등록한 프로젝트 폴더의 Markdown을 웹에서 카드로 요약하고, Claude Code가 로컬 stdio MCP로 검색한 뒤 필요한 줄만 읽는다. 웹에는 Claude가 실제로 읽은 문서·리비전·줄 범위가 나타난다. Karakeep·NAS 기능과는 독립이며 MCP 서버는 Karakeep 키나 `.env.local`을 읽지 않는다.

1. **폴더 등록** (웹에서는 등록할 수 없다): `npm run project -- add <이름> <폴더 절대 경로>` · `npm run project -- list` · `npm run project -- remove <이름>`(목록에서만 빠지고 파일은 그대로)
   - 목록은 `server/data/projects.json`(권한 600, git 제외)에 저장된다. 비어 있으면 웹 "프로젝트 문서" 화면이 등록 방법을 보여준다.
   - 거부: 상대 경로, 심볼릭 링크(경로 중간 포함), `/`, 홈 폴더 자체와 그 위 폴더, `/etc`·`/var`·`/usr` 같은 시스템 폴더, 숨김 폴더 안, 설정·자격 증명·개인 자료로 보이는 이름의 폴더, ReFind 데이터 폴더와 겹치는 폴더.
2. **Claude Code 연결**: `npm run build` 후 연결을 사용할 프로젝트 폴더에서 `claude mcp add --scope local --transport stdio refind-docs -- node /path/to/HomeDock/web/build/server/mcp.js` (또는 `.mcp.json`에 같은 `command`/`args`). MCP 서버는 실행 디렉터리에 관계없이 설치 위치를 기준으로 `server/data`를 찾는다. 다른 위치를 쓰려면 `REFIND_DATA_DIR`, `REFIND_PROJECTS_FILE`, `REFIND_MCP_LOG` 환경 변수를 준다.
3. **웹**: 왼쪽 메뉴 "프로젝트 문서". 문서 카드(제목, 첫 설명 문단, 목차 h1–h3, 열린 TODO와 완료 수)와 오른쪽 "Claude가 읽은 줄" 기록(4초마다 갱신). 카드의 줄 번호나 기록을 누르면 원문 줄이 열린다.

**읽는 파일** · `.md`/`.markdown` 일반 파일만, 1 MB 이하, UTF-8만, 프로젝트당 2,000개, 깊이 12까지. 숨김 항목, 심볼릭 링크, `node_modules`, 이름에 credential·secret·password·token·api key·private·personal·env·config·settings·개인·비밀·비번·자격 증명·설정·일기·diary가 들어간 파일/폴더, 개인 키·AWS/GitHub/Slack/Google/OpenAI·Anthropic 형식 토큰처럼 보이는 내용이 있는 파일, 제어 문자나 UTF-8이 아닌 이름은 뺀다. 뺀 개수만 이유별로 보여주고 이름은 보여주지 않는다. 이름 규칙은 보수적이라 `design-tokens.md` 같은 문서도 빠진다.

**MCP 도구 2개** (JSON-RPC 2.0, stdio 줄 단위. Node 내장 기능으로 프로토콜 `2025-06-18`/`2025-03-26`/`2024-11-05`의 initialize·ping·tools/list·tools/call을 지원한다.)
- `search_docs {query, project?, limit?}` · 경로와 줄에서 낱말을 찾는다(NFC, 대소문자 무시, 낱말 부분 일치). 문서마다 `docId`, `revision`, 경로, 제목, 줄 수, 일치한 줄 최대 5개와 줄 번호, 추천 범위를 돌려준다. LLM·임베딩 없음.
- `read_lines {docId, revision, from, to}` · 1부터 시작하는 포함 범위, 한 번에 200줄·4만 자까지(넘으면 `clamped`/`nextFrom`). 2,000자 넘는 줄은 잘라서 `cut` 표시. 줄 끝 문자만 빼고 원문 그대로다. 검색 후 파일이 바뀌어 `revision`이 다르면 줄 없이 `status: "stale"`과 새 리비전을 돌려주고 다시 검색하게 한다.
- `docId`는 경로가 아니라 `sha256(프로젝트\0경로)` 앞 20자리라서 경로를 넘겨 다른 파일을 여는 방법이 없다. `revision`은 파일 바이트 sha256 앞 16자리.
- 파일은 `O_RDONLY|O_NOFOLLOW`(가능하면 `O_NOATIME`)로만 열고, 연 뒤에도 등록 폴더 안 일반 파일인지 다시 확인한다. 내용·권한·수정 시각을 바꾸지 않는다.

**조회 로그** · `server/data/mcp-log.db`(SQLite, 권한 600, 최근 약 5,000건). `read_lines` 한 번에 한 줄: 시각, 프로젝트 이름, 문서 ID, 리비전, stale일 때 그 순간의 리비전, 줄 범위, ok/stale. 본문·검색어·프롬프트·경로 칸은 없고, 그 밖의 값은 저장을 거부한다. 웹은 각 기록 옆에 문서의 지금 리비전을 붙인다.
- 리비전 같음 → "Claude가 읽은 줄"로 보여준다.
- 리비전 바뀜·stale·문서 없음 → 경고 띠와 점선 테두리로 "지금 파일의 줄"이라고 표시하고, 당시 읽은 줄이라고 보여주지 않는다(이전 판 본문은 보관하지 않는다).

**API** (읽기 전용) · `GET /api/projects` · `GET /api/projects/:name/docs` · `GET /api/docs/:docId/lines?from&to` · `GET /api/mcp/log?limit&project`

**범위 밖(첫 버전)** · LLM/임베딩, 3D·캘린더 연동, 문서 전체 diff, 원격·공개 MCP, 웹에서 폴더 등록.

## 메모 (2026-11-25)

홈의 ‘메모’ 칸, 상단 ‘새 메모’(태블릿 폭 이상), 메뉴 ‘메모’에서 바로 쓴다. 제목·Markdown 본문·선택 프로젝트(등록한 프로젝트만)·최근 수정 시각. 주소 `#view=notes&note=<id>`로 새로고침해도 같은 메모가 열린다.

- **편집** · 본문은 Markdown으로 저장한다. 서식 메뉴나 빈 줄의 `/`에서 제목·목록·할 일·인용·코드를 넣는다. 여러 줄을 선택해 `Alt+↑/↓`로 이동할 수 있다. 미리보기에서 할 일을 체크하면 같은 본문에 반영된다.
- **자료 연결** · 홈과 편집기에서 이미지 붙여넣기는 기존 Karakeep 수집 경로를 사용한다. 편집기에서는 파일 선택도 가능하다. `메모 연결` 또는 `@`로 다른 메모를 연결한다. `자료 인용`에서 원문을 찾아 구절을 고르면 현재 메모의 기억된 커서 위치에 인용한다. 같은 탭에서 메모를 다시 열면 커서와 스크롤 위치를 복구한다.
- **저장** · `server/data/notes.db`(SQLite, 600, `REFIND_NOTES_DB`로 변경 가능). 쓰기 API는 이 파일의 `notes` 행만 바꾼다. 프로젝트 Markdown·NAS·Karakeep은 그대로다. 쓰기는 JSON 본문만 받고 `Sec-Fetch-Site`가 다른 사이트면 거부한다.
- **자동 저장** · 입력이 멈추고 0.7초 뒤 저장. 메모마다 요청은 하나만 보내고, 그사이 친 글은 응답 뒤 이어서 보낸다. 저장은 기반 `version`을 함께 보내며 다른 탭·기기가 먼저 저장했으면 409로 멈추고 어느 쪽을 남길지 묻는다. 실패하면 2·5·15·30초 간격으로 다시 시도하고 ‘다시 시도’ 버튼도 있다. 아직 저장되지 않은 글은 탭별 `sessionStorage`에 두었다가 새로고침 때 되살린다.
- **근거** · 원문 화면에서 위치를 고르면(문장 찾기·저장 구절·근거 링크) ‘메모에 붙이기’가 보인다. 인용문과 `#open=<id>&at=<시작>-<끝>&rev=<리비전>&quote=<인용문>` 링크를 현재 메모의 커서 위치에 붙인다. 별도 메모를 대상으로 선택하면 본문 끝에 추가한다. 메모의 ‘근거’ 목록에서 열면 지금 원문과 대조한다. 같은 리비전이면 그 위치, 바뀌었으면 인용문을 다시 찾아 새 쪽·줄을 칠하고 바뀌었다고 알린다. 인용문이 없어졌으면 아무 곳도 칠하지 않고 인용했던 문장을 보여준다. 링크는 해석만 하고 요청하지 않으며, 다른 주소의 URL은 근거로 받지 않는다.
- **MCP** · `search_docs`·`read_lines`가 메모도 다룬다(`kind: "note"`, id `n…`, 줄 = 본문). 프로젝트 Markdown의 응답 형식은 그대로다. 메모가 바뀌면 `stale`이 된다. 키·토큰처럼 보이는 내용이 있는 메모는 MCP에서 빠진다. 조회 로그에는 다른 문서와 같은 칸만 남고(프로젝트 없는 메모는 프로젝트 `""`), Claude가 읽은 리비전의 본문은 `notes.db`의 `note_reads`에 메모별 최근 50개까지 보관한다. 그래서 메모와 ‘프로젝트 문서’의 조회 기록에서 ‘Claude가 읽은 당시 줄(보관본)’과 ‘지금 메모의 줄’을 나눠 보여준다. 메모를 지우면 보관본도 지운다.
- **API** · `GET/POST /api/notes` · `GET/PUT/DELETE /api/notes/:id` · `GET /api/notes/:id/reads` · `GET /api/notes/:id/snapshot?rev&from&to`

## NAS 폴더 (읽기 전용, 제자리 참조)

원본은 옮기거나 고치거나 지우지 않는다. 글자(PDF는 pdftotext, 이미지는 tesseract.js OCR, 텍스트는 UTF-8/EUC-KR)만 뽑아 Karakeep에 텍스트로 넣고, 원본은 열 때 NAS에서 직접 읽는다.

- 긴 글은 3만 자씩 나눠 넣는다(Karakeep은 한 항목에서 약 100 KB까지만 검색한다). 검색 결과는 다시 파일 하나로 묶는다.
- 숨김 폴더, `@eaDir`·`#recycle` 같은 시스템 폴더, 심볼릭 링크는 건너뛴다. 등록한 폴더 밖 경로는 열지 않는다.
- 이름을 바꾸거나 옮긴 파일은 내용이 같으면 같은 문서로 이어져 할 일·구절이 유지된다.
- NAS가 꺼져 있으면 "연결 끊김"만 표시하고 색인은 지우지 않는다. 사라진 파일도 "사라짐"으로 남긴다.
- 파일 이름은 화면·검색에서는 NFC로 다루고, 파일을 열 때는 NAS가 준 실제 이름(macOS/SMB에서 흔한 NFD 포함)을 쓴다(`nas_files.disk_rel`). 읽을 수 없는 파일 하나가 폴더 전체 스캔을 멈추지 않는다.

## 구조

- `server/index.ts` HTTP 서버와 API(`/api/items`, `/api/ask`, `/api/locate`, `/api/days`, `/api/nas/*`, `/api/map` …). Karakeep 키는 여기서만 쓴다.
- `server/karakeep.ts` Karakeep API와 항목 변환 · `server/ingest.ts` 넣기 후 처리 추적(`server/data/jobs.json`)
- `server/db.ts` ReFind 자체 기록(SQLite `server/data/refind.db`: 할 일, 열람, 제안, 넣은 파일 지문, 저장 구절)
- `server/nas.ts` NAS 스캔·색인·원본 읽기 · `server/extract.ts` 글자 추출과 나누기
- `server/ask.ts` 질문 해석과 근거 검색 · `server/ai.ts` AI 연결(선택)
- `server/locatescan.ts` 문장 찾기의 후보 묶음 확인(이어 확인 커서, 읽기 실패 보고)
- `server/dates.ts`, `server/scan.ts` 파일 속 날짜 → 할 일 제안 · `server/dayitems.ts` 날짜별 필요한 자료
- `server/mapdata.ts` 3D 지도 데이터(무리, 같은 파일, 비슷한 글) · `server/similar.ts` 비슷한 글 근거(문단 나누기, 문단 쌍, 공통 표현 비율)
- `shared/locate.ts` 문장의 정확한 위치와 저장 구절 다시 찾기(옮겨짐·바뀜·여러 곳·사라짐) · `shared/diff.ts` 저장/지금 단어 비교 · `shared/match.ts` 검색어 강조 대목 · `shared/types.ts` 서버·화면 공용 타입
- `server/projects.ts` 프로젝트 등록 검사·Markdown 스캔·줄 읽기·검색 · `server/projectsapi.ts` 웹 API · `server/project-cli.ts` 등록 명령 · `server/paths.ts` 데이터 위치
- `server/mcp.ts` stdio MCP 진입점 · `server/mcpcore.ts` 프로토콜과 두 도구 · `server/mcplog.ts` 조회 로그 · `shared/projects.ts` 줄 범위·요약·로그 표시 규칙
- `server/notes.ts` 메모 저장(버전·리비전·MCP용 검색/줄·읽은 본문 보관) · `server/notesapi.ts` 메모 API · `shared/notes.ts` 메모 타입 · `shared/evidence.ts` 근거 링크 만들기·찾기·지금 원문과 대조
- `src/noteSync.ts` 자동 저장 큐(한 번에 한 요청, 버전 충돌, 재시도, 탭별 임시 보관) · `src/notesClient.ts` 화면 연결 · `src/components/Notes.tsx` 메모 화면·홈 칸·검색 결과 · `src/components/AttachNote.tsx` 메모에 붙이기
- `src/` React 화면. 디자인 기준은 `../ReFind_Claude_Handoff/ReFind/design/refind-app_2026-11-19.html`.
- `tests/` vitest

## 알려진 사항

- Karakeep 0.34.1은 이미지·PDF를 글자 추출이 끝나기 전에 검색 색인에 넣고 다시 넣지 않는다. ReFind 서버가 추출이 끝난 뒤 제목을 갱신해 다시 색인되게 한다(`server/ingest.ts`). ReFind를 거치지 않고 Karakeep에 직접 넣은 이미지·PDF는 글자로 검색되지 않을 수 있다.
- 문장 찾기는 검색 엔진이 후보로 내놓은 문서만 확인한다. 엔진이 후보로도 내놓지 않는 문서(예: 글자를 못 읽은 이미지)는 대상이 아니다. 아무것도 못 찾는 동안은 약 1,000건까지 자동으로 이어 확인하고, 그 뒤는 "남은 후보 계속 확인" 버튼으로 이어 간다.
- 날짜별 자료에서 같은 파일 판정은 내용 지문(sha256)이 있을 때만 한다. 이름이 같아도 지문이 다르거나 없으면 따로 보여주고, 위치(폴더)를 함께 표시한다.
- 비슷한 글 근거는 지도 점수와 같은 범위(앞 6,000자)만 본다. 그 뒤에 있는 비슷한 내용은 점수에도 근거에도 없다. 공통 낱말 표시는 낱말 단위라서 "고객"과 "고객의"처럼 조사가 붙으면 따로 본다.
- 구절 변경 판단은 저장 당시 앞뒤 문맥(각 약 40자)에 기댄다. 구절과 앞뒤 문맥이 한꺼번에 크게 바뀌면 "사라짐"이 된다. 이전 판의 문서 전체는 보관하지 않고 저장한 구절과 문맥만 남긴다.
- Gemini 연결은 질문 답변에 쓰인다. Karakeep의 자동 분류와 원문 요약은 Karakeep 설정의 영향을 받는다.
