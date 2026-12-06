# 설계: 전체 구조

- 작성일: 2026-12-06
- 근거: `docs/prd.md`(2026-12-06 확정), ADR-001~ADR-005

이 문서는 PRD를 "어떻게" 만들지 정한다. 요구사항이 바뀌면 PRD를 먼저 고치고, 구조가 바뀌면 이 문서를 고친 뒤 코드를 바꾼다.

## 1. 구성 요소

```
브라우저 (Chromium)
 │
 ├─ http://localhost:8080 ─────────────── blog 서버 (Express 5 + EJS, TypeScript)
 │    ├─ /{auth}/{profile}/...   블로그 6개 프로필 (ADR-003)
 │    ├─ /lab                    실험 패널 (React SPA, 빌드 결과를 정적 제공)
 │    └─ /lab/api/...            실험 API (공격 실행 기록, 결과, 내보내기, 초기화)
 │
 └─ http://127.0.0.1:9000 ─────────────── attacker 서버 (Express, ADR-004)
      ├─ /csrf/{auth}/{profile}  CSRF 공격자 페이지 (자동 제출 폼)
      └─ /collect                XSS로 탈취한 정보를 받는 수집 엔드포인트

blog, attacker ──> MySQL 8 (블로그 데이터, 사용자, refresh token, 공격 기록, MySQL 세션)
blog ────────────> Redis   (SESSION_STORE=redis일 때 세션)
```

- 모든 서비스는 Docker Compose로 실행하고, 호스트의 루프백 주소(`127.0.0.1`)에만 포트를 연다(AC-14, AC-22).
- 블로그는 반드시 `http://localhost:8080`으로 연다. `127.0.0.1:8080`으로 열면 공격자와 같은 사이트가 된다(ADR-004).

## 2. 디렉터리 구조

npm workspaces 모노레포로 구성한다. 기존 `server/`, `client/`는 삭제한다(`legacy-2023` 태그에 남아 있다).

```
apps/
  blog/                 블로그 + 실험 API 서버
    src/
      app.ts            Express 앱 조립 (프로필 라우터 6개 연결)
      config.ts         환경변수 읽기
      auth/             session.ts, jwt.ts, password.ts, login-limiter.ts, types.ts
      security/         output.ts(이스케이프), csp.ts, csrf.ts, cookies.ts
      session-stores/   memory / redis / mysql 선택 (ADR-002)
      routes/           blog.ts(화면), api.ts(쓰기·me), auth.ts(로그인·로그아웃·refresh), lab.ts
      db/               pool.ts, migrations/*.sql, seed.ts
    views/              EJS 템플릿
    public/blog.js      쓰기 요청을 보내는 외부 스크립트 (CSP 때문에 인라인 스크립트 없음)
    test/               Vitest + Supertest
  lab/                  실험 패널 (React + Vite)
  attacker/             공격자 페이지 + 수집 서버
packages/
  shared/               프로필 정의, 페이로드 세트(payloads/*.json), 공통 타입
e2e/                    Playwright 공격 판정 테스트 (Chromium 고정)
bench/                  k6 부하 스크립트, 측정 보조 스크립트
docker-compose.yml
```

## 3. 프로필과 방어 기법

프로필 정의는 `packages/shared`의 `profiles.ts` 한 곳에만 둔다(ADR-003). 블로그, 실험 패널, e2e 테스트가 모두 이 정의를 읽는다.

| 방어 기법 (PRD 6.3.1) | `secure` | `xss-vuln` | `csrf-vuln` |
|---|---|---|---|
| 출력 이스케이프 | 켬 | **끔** | 켬 |
| CSP | 켬 | **끔** | 켬 |
| 인증 쿠키 HttpOnly | 켬 | **끔** (JWT는 localStorage, ADR-005) | 켬 |
| 인증 쿠키 SameSite | `Lax` | `Lax` | **`None; Secure`** |
| CSRF 토큰 검사 | 켬 | 켬 | **끔** |

- 취약 프로필은 해당 공격에 필요한 방어만 끈다. 나머지는 보안 버전과 같다. 그래서 "어떤 방어를 끄면 어떤 공격이 성공하는지"가 표에 그대로 드러난다.
- SameSite는 `Strict`가 아니라 `Lax`를 쓴다. 상태 변경을 GET으로 하지 않으므로(AC-37) `Lax`로 충분하고, `Strict`는 다른 사이트의 링크로 들어온 사용자를 로그아웃 상태로 보이게 한다.
- 취약 프로필은 브라우저 기본값에 기대지 않고 SameSite와 HttpOnly를 항상 명시적으로 지정한다(AC-39).

### 3.1 출력 이스케이프

- 템플릿은 사용자 입력을 항상 `<%- out(value) %>`로 출력한다. `out()`은 프로필의 이스케이프 설정이 켜져 있으면 HTML 이스케이프(`& < > " '`)를 하고, 꺼져 있으면 원문을 돌려준다.
- 이스케이프는 저장할 때가 아니라 **출력할 때** 한다. 그래서 같은 데이터가 프로필에 따라 실행되거나 문자로 보인다(ADR-003의 "같은 공격 상황").

### 3.2 CSP (secure, csrf-vuln)

```
default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self';
style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'
```

- 인라인 스크립트와 이벤트 핸들러 속성(`onerror` 등)이 실행되지 않는다.
- `connect-src`와 `img-src`가 `'self'`라서 수집 서버(`127.0.0.1:9000`)로 데이터를 보낼 수 없다(AC-34).

### 3.3 CSRF 토큰

- 두 인증 방식에 **같은 방식**을 쓴다. 비교의 공정성을 위해서다. 서명된 double-submit 방식을 쓴다.
  1. 서버는 무작위 값과 그 HMAC 서명으로 토큰을 만들어, 쿠키(`csrf_{auth}_{profile}`, HttpOnly 아님, SameSite는 프로필 설정을 따름)와 페이지의 `<meta name="csrf-token">`에 넣는다.
  2. `blog.js`는 쓰기 요청에 `X-CSRF-Token` 헤더를 붙인다.
  3. 서버는 헤더 값과 쿠키 값이 같고 서명이 유효한지 확인한다. 아니면 403을 돌려준다(AC-36).
- 세션에만 쓸 수 있는 동기화 토큰(세션에 저장) 방식은 쓰지 않는다. JWT 방식에서 같은 방식을 쓸 수 없기 때문이다.

## 4. 인증

두 방식은 같은 인터페이스(`auth/types.ts`)를 구현한다. 라우트는 인터페이스만 부르고, 방식의 차이는 구현 안에만 있다.

```ts
interface AuthStrategy {
  login(req, res, user): Promise<void>      // 인증 정보 발급
  logout(req, res): Promise<void>           // 인증 정보 폐기
  authenticate(req): Promise<User | null>   // 요청에서 사용자 확인
  refresh?(req, res): Promise<void>         // JWT만
}
```

### 4.1 공통

- 비밀번호: bcrypt(cost 10)로 해시한다(AC-04). 두 방식의 로그인 비용이 같아지도록 같은 설정을 쓴다.
- 로그인 시도 제한(AC-08): 계정 + IP 기준으로 15분 안에 5번 실패하면 15분간 차단한다. 값은 환경변수로 바꿀 수 있다. 서버 메모리에 저장한다(단일 머신 범위).
- 시드 계정: `victim`(피해자), `attacker`(공격자). 실험 패널과 e2e 테스트가 쓴다.

### 4.2 세션 방식

- express-session을 쓰고, 저장소는 `SESSION_STORE`로 고른다(ADR-002).
- 쿠키 이름 `sid_session_{profile}`, `Path=/session/{profile}`, 속성은 3절 표를 따른다.
- 로그인에 성공하면 `req.session.regenerate()`로 세션 ID를 새로 발급한다(AC-40).
- 로그아웃하면 저장소에서 세션을 지운다(AC-27). 사용하지 않은 채 30분이 지나면 만료된다.

### 4.3 JWT 방식

- access token: HS256, 유효 시간 5분. payload는 `sub`(사용자 id), `jti`, `exp`.
- refresh token: 유효 시간 1일. 서버의 `refresh_tokens` 테이블에 `jti`, `family_id`, 사용·폐기 시각을 기록한다.
- 재발급할 때마다 refresh token을 새로 발급하고 이전 것은 "사용됨"으로 표시한다(회전).
- 이미 사용된 refresh token이 다시 오면 탈취로 보고, 그 사용자의 refresh token을 모두 폐기한다(AC-06).
- 로그아웃하면 그 refresh token의 family를 폐기한다(AC-07).
- 사용자 정보는 검증된 토큰의 `sub`에서만 가져온다. `legacy-2023`처럼 요청 body의 id를 믿지 않는다.
- **access token은 폐기 목록(denylist)을 두지 않는다.** 그래서 로그아웃해도 access token은 만료(최대 5분)까지 유효하다. 이것이 "JWT는 즉시 무효화가 어렵다"는 비교 지표(PRD 6.6, AC-31)의 측정 대상이다.
- 유효 시간은 환경변수로 바꿀 수 있다. 테스트에서는 짧게 설정해 만료 동작(AC-02, AC-03)을 확인한다.
- 저장 위치와 전송 방식은 프로필마다 다르다(ADR-005).

## 5. 라우트

모든 블로그 라우트는 `/{auth}/{profile}` 접두사 아래에 있다.

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| GET | `/` | 불필요 | 글 목록 |
| GET | `/search?q=` | 불필요 | 검색. 검색어를 결과 화면과 검색창 `value`에 반영한다 (**Reflected XSS 지점**) |
| GET | `/posts/:id` | 불필요 | 글과 댓글 조회 (**Stored XSS 지점**: 글 본문, 댓글) |
| GET | `/login`, `/signup` | 불필요 | 로그인·회원가입 화면 |
| POST | `/auth/signup`, `/auth/login`, `/auth/logout` | — | 회원가입, 로그인, 로그아웃 |
| POST | `/auth/refresh` | refresh token | JWT만. access·refresh token 재발급 |
| GET | `/api/me` | 필요 | 현재 사용자 (JSON). 부하 측정의 "인증이 필요한 요청"으로도 쓴다 |
| POST | `/api/posts` | 필요 | 글 작성 (**CSRF 대상**) |
| POST | `/api/posts/:id/delete` | 필요 | 글 삭제 (**CSRF 대상**) |
| POST | `/api/posts/:id/comments` | 필요 | 댓글 작성 |

- 상태를 바꾸는 요청은 모두 POST다. GET으로는 처리하지 않는다(AC-37).
- 쓰기 엔드포인트는 JSON과 폼 인코딩을 모두 받는다(ADR-005).
- 블로그 데이터는 모든 프로필이 함께 쓴다(ADR-003). 글과 댓글에는 어느 프로필에서 만들어졌는지 기록한다.

## 6. 공격 흐름

### 6.1 페이로드 세트

- `packages/shared/payloads/xss.json`에 페이로드를 id와 함께 둔다. 예: `<script>`, `<img src=x onerror=...>`, `<svg onload=...>`, 속성 탈출(`"><script>...`).
- 페이로드 안의 `{{RUN}}`(실행 id)과 `{{COLLECT}}`(수집 서버 주소)는 실행할 때 채운다.
- 페이로드는 실행되면 수집 서버로 `exec` 이벤트를 보내고, 읽을 수 있는 인증 정보(`document.cookie`, 프로필의 localStorage 값)를 함께 보낸다.
- 두 인증 방식에 같은 세트를 쓴다(AC-28).

### 6.2 Reflected XSS

1. 실험 패널이 실행 기록(run)을 만들고 id를 받는다.
2. 피해자(`victim`으로 로그인한 브라우저)가 `/{auth}/{profile}/search?q=<페이로드>` 링크를 연다.
3. 취약 프로필: 스크립트가 실행되어 수집 서버에 이벤트와 인증 정보가 도착한다. 보안 프로필: 문자로 보이고 아무것도 도착하지 않는다.

### 6.3 Stored XSS

1. 실험 패널이 `attacker` 계정으로 페이로드를 담은 댓글이나 글을 저장한다. 사용자가 블로그 화면에서 직접 입력해도 된다.
2. 피해자가 그 글을 연다. 이후 결과는 Reflected XSS와 같다.

### 6.4 CSRF

1. 피해자가 `/{auth}/{profile}`에 로그인한 상태로 `http://127.0.0.1:9000/csrf/{auth}/{profile}?run=...`을 연다.
2. 공격자 페이지가 `http://localhost:8080/{auth}/{profile}/api/posts`로 자동 제출 폼을 보낸다. 글 제목에는 실행 id가 들어간다.
3. 실험 API가 그 제목의 글이 생겼는지 확인해 상태 변경 여부를 판정한다.
4. `jwt/xss-vuln`(헤더 방식)에서 실행한 결과는 "헤더 방식 참고 결과"로 따로 표시한다(ADR-005).

### 6.5 탈취한 인증 정보 재사용

- 수집 서버가 인증 정보를 받으면, 서버 측에서 그 정보로 `/{auth}/{profile}/api/me`를 호출해 피해자로 접근되는지 확인하고 결과를 기록한다(세션 하이재킹, 토큰 재사용 성공 여부).
- 같은 확인을 일정 간격으로 반복하면 "탈취한 인증 정보로 접근 가능한 시간"을 잴 수 있다(AC-31).

## 7. 실험 패널과 기록

- 실험 패널(`/lab`)에서 인증 방식, 프로필, 시나리오, 페이로드를 고르고 실행한다. 결과(스크립트 실행 여부, 탈취된 정보, 상태 변경 여부)를 바로 보여 준다(AC-25).
- 모든 화면 상단에 현재 인증 방식과 프로필을 표시한다. 기본 프로필은 `secure`다(AC-13).
- 실행마다 `attack_runs`에 한 줄, 수집 서버가 받은 이벤트마다 `attack_events`에 한 줄을 기록한다(AC-15).
- 비교 화면은 인증 방식 × 시나리오 × 프로필별 성공률과 탈취 정보 수를 보여 준다(AC-16). JSON과 CSV로 내보낸다(AC-17).
- "초기화"는 공격으로 생긴 글, 댓글, 실행 기록을 지운다.
- 수집 서버는 편의상 같은 MySQL의 `attack_events` 테이블에 직접 쓴다.

## 8. 데이터 모델 (MySQL)

| 테이블 | 주요 컬럼 |
|---|---|
| `users` | id, username(unique), password_hash, created_at |
| `posts` | id, author_id, title, body, created_profile, created_at |
| `comments` | id, post_id, author_id, body, created_profile, created_at |
| `refresh_tokens` | jti(PK), user_id, family_id, profile, expires_at, used_at, revoked_at |
| `attack_runs` | id, auth, profile, scenario, payload_id, payload, executed, state_changed, header_mode_reference, created_at |
| `attack_events` | id, run_id, type(exec, credential, replay), data(JSON), created_at |
| `sessions` | express-mysql-session이 만드는 테이블 (`SESSION_STORE=mysql`일 때) |

스키마는 `apps/blog/src/db/migrations/`의 SQL 파일로 관리한다.

## 9. 테스트

| 종류 | 도구 | 다루는 AC |
|---|---|---|
| 서버 단위·통합 | Vitest + Supertest | AC-01~AC-08, AC-15, AC-23, AC-27, AC-33~AC-37, AC-40 |
| 공격 판정 (브라우저) | Playwright, Chromium 고정 | AC-09~AC-12, AC-05, AC-39 |
| 커버리지 | Vitest coverage (v8) | AC-21: `auth/`, `security/`, `session-stores/` 라인 커버리지 80% 이상 |

- 테스트 이름에 AC ID를 넣는다(예: `AC-06 재사용된 refresh token은 거부되고 family가 폐기된다`).
- 공격 판정은 페이로드 세트 전체를 6개 프로필에 실행한다. 취약 프로필에서 100%, 보안 프로필에서 0%면 통과한다(G-01, G-02).
- 루트에서 `npm test` 하나로 서버 테스트를, `npm run test:e2e`로 공격 판정을 실행한다(AC-20). 공격 판정은 Compose 환경이 떠 있어야 한다.

## 10. 성능 측정

측정은 Compose 환경에서만, k6로 한다. 결과는 `docs/benchmarks/`에 기록한다.

| PRD 6.6 지표 | 방법 |
|---|---|
| 로그인 응답 시간·처리량 | `POST /auth/login`. bcrypt 비용이 같으므로 차이는 발급 비용에서 나온다 |
| 인증 요청 응답 시간·처리량 | `GET /api/me` (secure 프로필) |
| 동시 사용자 증가 | 가상 사용자 10 → 50 → 100 단계 |
| 요청당 인증 데이터 크기 | 요청의 `Cookie`·`Authorization` 헤더 바이트 수 |
| 서버 저장 상태와 조회 횟수 | 저장소 조회 횟수 카운터(측정 모드 `BENCH=1`에서만 `/lab/api/metrics`로 노출), 사용자당 저장 바이트 |
| 세션 저장소별 비교 | `SESSION_STORE`를 바꿔 같은 스크립트를 반복 (AC-41) |
| 무효화까지 걸리는 시간, 탈취 후 접근 가능 시간 | 로그아웃 직후부터 이전 인증 정보로 `/api/me`를 일정 간격 호출해 거부될 때까지의 시간 (AC-31) |
| 방어 비용 (G-05) | 같은 인증 방식에서 `secure`와 취약 프로필의 응답 시간 비교 (AC-18) |

- `legacy-2023` 기준값(0001)은 `ab`로 잰 값이다. 개편 후 비교 전에 `legacy-2023`도 k6로 다시 잰다.

## 11. 실행 환경

| 서비스 | 호스트 포트 | 비고 |
|---|---|---|
| blog | `127.0.0.1:8080` | 브라우저에서는 `http://localhost:8080`으로 연다 |
| attacker | `127.0.0.1:9000` | |
| mysql | `127.0.0.1:3306` | 8.x |
| redis | `127.0.0.1:6379` | |
| k6 | — | 측정할 때만 실행 (Compose profile `bench`) |

주요 환경변수: `SESSION_STORE`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `SESSION_IDLE_TTL`, `JWT_SECRET`, `CSRF_SECRET`, `SESSION_SECRET`, `LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`, `BENCH`, DB 접속 정보. 예시는 `.env.example`에 둔다.

## 12. 구현 순서

| 단계 | 내용 | 끝났다고 보는 기준 |
|---|---|---|
| M0 | 모노레포·Compose·마이그레이션 뼈대, 기존 `server/`·`client/` 삭제. **ADR-004 쿠키 동작 검증** | `docker compose up`으로 빈 서비스가 뜨고, `SameSite=None; Secure` 쿠키가 `localhost`에 저장되어 `127.0.0.1`에서 보낸 폼 POST에 붙는 것을 확인 |
| M1 | 블로그 + 세션 방식 (`secure`) | AC-01, AC-04, AC-08, AC-23, AC-27, AC-40 테스트 통과 |
| M2 | JWT 방식 (`secure`) | AC-02, AC-03, AC-06, AC-07 테스트 통과 |
| M3 | 프로필 6개와 방어 기법 전환 | AC-33~AC-37, AC-39 테스트 통과 |
| M4 | 공격자 서버, 페이로드 세트, 공격 판정 | AC-05, AC-09~AC-12 테스트 통과 |
| M5 | 실험 패널, 기록, 내보내기 | AC-13, AC-15~AC-17, AC-24~AC-26, AC-28 확인 |
| M6 | 성능 측정과 학습 자료 | AC-18, AC-19, AC-29~AC-32, AC-41 기록 완료 |

## 13. 구현 초기에 확인할 위험

- **localhost의 Secure 쿠키**(ADR-004): Chromium이 `http://localhost`에서 `Secure` 쿠키를 받는지 M0에서 확인한다. 실패하면 로컬 HTTPS로 바꾼다.
- **Chromium의 서드파티 쿠키 제한**: CSRF 공격은 최상위 페이지 이동(폼 제출)이라 서드파티 쿠키 제한 대상이 아닐 것으로 예상한다. M0에서 함께 확인한다.
- **express-session의 쿠키 Path 분리**: 같은 앱에서 프로필마다 다른 세션 미들웨어 인스턴스(쿠키 이름, Path)를 써야 한다. 저장소 인스턴스는 함께 쓴다.
