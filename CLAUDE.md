# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트 개요

경희대 졸업 프로젝트(2023, JWT 인증 + XSS 시뮬레이션)를 **웹 인증 방식 비교와 보안 공격·방어 시연 플랫폼**으로 전면 개편하는 중이다. 아주 간단한 블로그(글, 댓글, 검색)를 **세션 방식과 JWT 방식**으로 각각 인증하게 만들어 성능과 특성을 측정·비교한다. Reflected XSS, Stored XSS, CSRF는 인증 방식마다 취약 버전과 보안 버전을 따로 구현해(2 × 3 × 2 = 12가지 조합) 사용자가 화면에서 직접 공격해 볼 수 있게 한다. 결과는 기록해 수치로 비교한다.

- 공격 상황(주입 지점, 페이로드 세트, 공격자 페이지)은 두 인증 방식에서 같게 한다. 같게 할 수 없는 부분은 PRD 6.3에 이유와 함께 적혀 있다(예: 헤더 방식 JWT에는 CSRF가 성립하지 않는다).
- 두 방식은 섞지 않고 각각 순수한 형태로 구현한다. 비교 측정은 인증 방식 외의 조건(블로그 기능, DB, 머신, 부하)을 같게 맞춘다.
- 요구사항의 원본은 `docs/prd.md`다. 기능을 추가하거나 바꾸기 전에 읽는다.
- 태그 `legacy-2023`은 개편 전 기준선이다. 수정하지 않고, 전후 비교 측정에 쓴다.
- 기존 API와 데이터 형식은 유지하지 않는다(PRD 8절). 스택 교체도 허용되며, 교체 여부와 대상은 ADR로 결정한다.

## 문서 규칙

- `docs/prd.md`: 요구사항. 수용 기준은 `AC-NN` ID로 관리한다. 번호를 바꾸거나 재사용하지 않고, 없앨 때는 "폐기(이유)"로 표시한다. 테스트와 측정 기록은 이 AC ID를 참조한다.
- `docs/benchmarks/`: 성능과 공격 결과 측정 기록(측정 방법, 환경, 커밋, 브라우저 버전 포함). 측정하지 않은 수치는 PRD나 문서에 쓰지 않는다.
- `docs/design/architecture.md`: 전체 구조, 프로필별 방어 기법 대응표, 인증 설계, 라우트, 데이터 모델, 테스트·측정 방법, 구현 순서(M0~M6). 구현 전에 읽는다.
- `docs/decisions/ADR-NNN-*.md`: 기술 결정(스택, 세션 저장소, 프로필 경로, 공격자 주소, JWT 전송 방식). 승인된 ADR은 고치지 않고, 결정을 바꿀 때는 새 ADR을 만든다.
- PRD에는 "무엇을, 왜"만 쓴다. 기술 선택과 구조는 설계 문서와 ADR에 쓴다. 요구사항이 바뀌면 PRD → 설계 → 코드 순서로 고친다.

## 확정된 설계 요약 (상세는 위 문서)

- Node.js 24 + TypeScript, Express 5. 블로그는 EJS 서버 렌더링, 실험 패널(`/lab`)은 React + Vite. MySQL 8, Redis, Docker Compose. 테스트는 Vitest + Supertest, 공격 판정은 Playwright(Chromium 고정), 부하는 k6.
- 프로필은 URL 경로 `/{session|jwt}/{secure|xss-vuln|csrf-vuln}`로 구분한다. 프로필과 방어 기법의 대응은 `packages/shared`의 `profiles.ts` 한 곳에만 정의한다.
- 블로그는 `http://localhost:8080`, 공격자 서버는 `http://127.0.0.1:9000`(서로 다른 site). 블로그를 `127.0.0.1`로 열면 결과가 달라진다.
- 이스케이프는 출력할 때 템플릿의 `out()`으로 한다. 블로그 데이터는 모든 프로필이 함께 쓴다.

## Git 규칙

- 1인 개발이므로 `main`에 직접 커밋한다. 작업 브랜치를 만들지 않는다.
- 커밋은 의미 있는 작업 단위로 나눈다. 성격이 다른 변경(예: PRD와 설계, 기능과 리팩토링)을 한 커밋에 섞지 않는다.
- 커밋 메시지는 `type: 내용을 함축한 한 줄 요약` 형식으로, 한국어로 쓴다. type은 `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `perf` 중 하나다.
  - 제목만으로 무엇이 바뀌었는지 알 수 있게 쓴다. "수정", "delete" 같은 제목은 쓰지 않는다.
  - 내용이 여러 가지면 본문에 핵심 변경을 항목으로 짧게 적는다. 관련 AC나 ADR 번호가 있으면 함께 적는다.
- `legacy-2023` 태그는 옮기거나 지우지 않는다.

## 보안 시연 규칙

- 모든 공격 시연, 공격자 페이지, 토큰 수집 서버는 localhost(별도 포트·origin)에서만 동작한다. 외부 주소로 데이터를 보내는 코드를 만들지 않는다.
- 보안 버전이 기본값이다. 취약 버전은 명시적으로 켰을 때만 동작하고, 현재 인증 방식과 버전이 화면에 표시되어야 한다.
- 취약 버전 코드는 의도된 취약점이다. 요청 없이 "고치지" 않는다. 방어는 보안 버전 경로에 구현한다.

## 현재 코드 (개편 전, `legacy-2023`과 동일)

아래는 개편으로 대체될 현재 구조다. 새 구조가 들어오면 이 절을 갱신한다.

### 명령어

```bash
npm install
cd server && npm install && cd ../client && npm install && cd ..
cp .env.example server/.env   # DB, JWT 시크릿, 세션 쿠키 키 채우기

npm start          # server(:8000) + client(:3000) 동시 실행
npm run server     # 서버만 (핫 리로드 없음)
npm run client     # 클라이언트만 (CRA)
cd client && npm test -- --watchAll=false -t "<테스트명>"   # 단일 테스트
```

테스트 파일은 아직 없고, server에는 테스트 러너가 없다. MySQL이 필요하며 스키마 파일은 없다(`userTable(username, password)`, `logTable(created, username, action, command, actiondetail)`, 세션 테이블은 express-mysql-session이 자동 생성).

### 구조
- `server/index.js`: Express 라우트 전부(`/authcheck`, `/logout`, `/login`, `/signin`, `/refresh`). 세션(MySQL 저장)과 JWT(access 1분, refresh 2분)를 병행하며, refresh token을 서버에 저장하거나 폐기하지 않는다. 응답 성공 여부는 `"True"` 문자열이다.
- `client/src/App.js`: 라우터 없이 `mode` state로 화면 전환. 토큰은 localStorage에 저장한다. XSS "시연"은 입력을 `new Function()`으로 실행하거나 localStorage 값을 alert로 띄우는 수준이다(실제 주입 지점 없음).
- `client/src/components/Refresh.js`: 수동 토큰 갱신 버튼(개편 시 제거 대상, PRD 6.1).
- API 주소 `http://localhost:8000`이 컴포넌트마다 하드코딩되어 있고, `/login`과 `/authcheck`는 쿠키를 보내지 않는다.
