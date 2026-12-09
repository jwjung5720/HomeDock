# HomeDock

집 PC·NAS에 흩어진 링크, 파일, 스크린샷, 메모를 글자까지 색인해서 기억나는 말이나 복사한 문장으로 다시 찾고, 원본의 그 자리를 바로 여는 개인용 웹앱입니다. (앱 안 이름: ReFind)

- 저장·OCR·검색 엔진: [Karakeep](https://github.com/karakeep-app/karakeep) v0.34.1 (수정 없이 Docker로 실행)
- 화면: React + Vite + Tailwind
- 서버: Node (TypeScript → `tsc`로 컴파일), SQLite
- NAS 폴더는 복사하지 않고 제자리에서 읽기 전용으로 색인

## 빠른 시작

```bash
# 1) Karakeep
cp karakeep/.env.example karakeep/.env   # 값 채우기
cd karakeep && docker compose up -d && cd ..

# 2) 웹앱
cd web
cp .env.example .env.local               # Karakeep API 키 등 채우기
npm install
npm run build && npm start               # http://127.0.0.1:5180
```

자세한 설정, 기능, API는 [web/README.md](web/README.md)를 보세요.

## 폴더

| 폴더 | 내용 |
|---|---|
| `web/` | ReFind 서버와 화면, 테스트 |
| `karakeep/` | Karakeep Docker Compose 설정 |
| `ux-lab/` | AI 사용자 시뮬레이션 사용성 실험 도구 |
