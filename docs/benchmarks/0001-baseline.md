# 0001. 기준값: legacy-2023 (개편 전)

- 날짜: 2026-12-01
- 상태: **일부 측정 완료.** DB가 필요한 항목은 "측정 필요"로 남겼다.

## 관련 수용 기준

| PRD | 내용 | 목표 |
|---|---|---|
| G-03 / AC-05 | 스크립트로 읽을 수 있는 인증 토큰 수 | 0개 |
| G-04 / AC-06 | 탈취된 refresh token 재사용 거부율 | 100% |
| G-01, G-02 / AC-09~AC-12 | 공격 성공률 (취약 100%, 방어 0%) | — |
| G-05 / AC-18 | 방어 적용에 따른 응답 시간 증가 (p95) | 목표 미확정 |
| G-06 / AC-21 | 핵심 로직 테스트 커버리지 | 목표 미확정 (가정: 80%) |
| AC-19 | legacy-2023과 개편 버전 비교 기록 | 이 문서가 기준선 |

## 변경 내용과 가설

변경 없음. 개편 전 상태를 기록하는 기준선이다.

## 측정 조건

- 환경: Apple M4, 메모리 24GB, macOS 26.7.3, Node v24.6.0
- 서버: express 4.18.2, express-session 1.17.3, jsonwebtoken 9.0.2 (`server/package-lock.json` 기준 `npm ci`)
- 도구: ApacheBench 2.3 (`ab`), curl, grep
- DB: **없음.** 예전 DB가 삭제됐고, 이 맥에는 MySQL이 설치되어 있지 않다. 그래서 서버는 DB 연결에 실패한 상태로 실행했다.
  - `/authcheck`, `/refresh`: DB 없이 정상 응답(200)
  - `/login`, `/signin`: 500 (`Can't add new command when connection is in closed state`)
- 측정용 `.env`: `ACCESS_SECRET_KEY=bench-access`, `REFRESH_SECRET_KEY=bench-refresh` 등 측정 전용 값
- 부하 조건: 요청 2,000건, 동시 접속 10, 워밍업 500건, 3회 반복. localhost에서 클라이언트와 서버를 같은 머신에서 실행

## 실행한 명령

```bash
git worktree add --detach <scratchpad>/legacy legacy-2023
(cd <scratchpad>/legacy/server && npm ci)
# <scratchpad>/legacy/server/.env 작성 (측정용 값)
docs/benchmarks/scripts/0001-legacy-no-db.sh <scratchpad>/legacy <결과 디렉터리>

# 정적 분석 (legacy worktree에서)
grep -rn "localStorage.setItem" client/src
grep -rn "httpOnly\|sameSite\|cookie:" server/index.js server/sessionOption.js
grep -rni "content-security-policy\|helmet" server client/public client/src
grep -rni "csrf" server client/src
find . -path '*/node_modules' -prune -o \( -name '*.test.*' -o -name '*.spec.*' -o -name '__tests__' \) -print | wc -l
grep -rn "new Function\|dangerouslySetInnerHTML\|innerHTML\|eval(" client/src
```

## 코드 버전

- 측정 대상: 태그 `legacy-2023` = `13d2e856c79aebf59438cfc148f497850def8f0e` (별도 worktree)
- 측정 전후 worktree 상태: 깨끗함(측정용 `.env`는 gitignore 대상)
- 참고: `main`(`e6949e5`)의 `server/`, `client/`, `package.json`은 `legacy-2023`과 차이가 없다(`git diff --stat legacy-2023 HEAD` 결과 없음).

## 결과

### 보안 지표

| 지표 | 값 | 근거 |
|---|---|---|
| G-03: 스크립트로 읽을 수 있는 인증 정보 | **3개** (accessToken, refreshToken, id) | `Login.js:24-26`에서 localStorage에 저장. 정적 분석. 브라우저 확인은 측정 필요 |
| G-04: 같은 refresh token 20회 재사용 | **20/20 수락, 거부율 0%** | 실측. 서버가 refresh token을 저장하거나 폐기하지 않는다. |
| 다른 사용자 이름으로 access token 발급 | **가능** | 실측. `/refresh`는 토큰의 `userId`가 아니라 요청 body의 `id`로 새 토큰을 만든다. `id`를 `victim`으로 바꾸면 payload가 `{"username":"victim"}`인 토큰이 나온다. |
| 쿠키 보안 옵션 (httpOnly·secure·sameSite) 명시 | 없음 | 정적 분석. 세션 쿠키는 express-session 기본값(httpOnly=true)만 적용된다. JWT는 쿠키를 쓰지 않는다. |
| CSP | 없음 | 정적 분석 |
| CSRF 방어 | 없음 | 정적 분석 |
| 방어 모드 | 없음 | 취약한 구현만 있다. |

### 공격 시연 (G-01, G-02)

| 시나리오 | legacy-2023 상태 |
|---|---|
| Reflected XSS | 서버를 거쳐 반사되는 주입 지점이 없다. 입력 문자열을 `new Function()`으로 실행한다(`App.js:64`). |
| Stored XSS | 저장되는 주입 지점이 없다. 이미지를 클릭하면 localStorage 값을 alert로 보여 준다. |
| CSRF | 구현 없음 |
| 성공률 | **측정 필요.** 페이로드 세트가 아직 정해지지 않았고, 브라우저에서 실행해야 한다. 방어 모드가 없어 G-02는 측정할 수 없다(N/A). |

### 응답 시간 (G-05 기준값)

| 엔드포인트 | 회차 | p50 | p95 | p99 | 처리량(req/s) | 실패 |
|---|---|---|---|---|---|---|
| GET /authcheck | 1 | 1ms | 2ms | 4ms | 10,722 | 0 |
| | 2 | 1ms | 1ms | 3ms | 15,196 | 0 |
| | 3 | 1ms | 1ms | 4ms | 12,565 | 0 |
| POST /refresh | 1 | 3ms | 11ms | 15ms | 2,339 | 0 |
| | 2 | 3ms | 9ms | 12ms | 2,722 | 0 |
| | 3 | 3ms | 9ms | 14ms | 2,637 | 0 |
| POST /login | — | 측정 필요 | 측정 필요 | 측정 필요 | — | DB 필요 |
| POST /signin | — | 측정 필요 | 측정 필요 | 측정 필요 | — | DB 필요 |

### 품질 (G-06)

| 지표 | 값 | 근거 |
|---|---|---|
| 테스트 파일 수 | 0개 | `find` 결과 |
| 테스트 커버리지 | 0% | 실행할 테스트가 없다. server에는 테스트 러너도 없다. |

## 비교 시 주의

- `ab`의 지연 시간은 1ms 단위라서 `/authcheck`처럼 1ms 안팎인 값은 차이를 구분하기 어렵다. 개편 후 비교에는 더 세밀한 도구(예: autocannon, k6)를 쓰고, 그 도구로 legacy-2023도 다시 측정해야 공정하다.
- DB 없이 측정했다. `/authcheck`, `/refresh`는 원래 DB를 쓰지 않으므로 값 자체는 유효하다. 다만 세션 저장소 연결이 실패한 상태라, DB가 있을 때와 미세하게 다를 수 있다.
- 이 측정의 refresh token은 `/login`이 발급하는 것과 같은 secret, payload(`{userId}`), 만료(2분)로 직접 만든 것이다. `/login`은 DB가 없어 호출할 수 없었다.
- 클라이언트와 부하 도구가 같은 머신에서 돌았다. 개편 후에도 같은 조건으로 측정한다.

## 결론

- 기준선으로 **채택**
- 남은 측정 항목
  - `/login`, `/signin` 응답 시간: MySQL을 준비한 뒤 측정한다.
  - 공격 성공률: 페이로드 세트를 확정한 뒤 브라우저에서 측정한다.
  - G-03: 브라우저에서 확인한다.
- G-05 목표는 개편 후 방어 모드와 취약 모드를 같은 엔드포인트에서 비교해야 의미가 있다. legacy 값은 참고 기준으로만 쓴다.
