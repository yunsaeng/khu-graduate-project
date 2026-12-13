# khu-graduate-project

세션·JWT 인증과 XSS·CSRF 공격·방어를 실험하는 블로그입니다.
2023년 경희대 졸업 프로젝트를 개편한 것입니다.

## 브랜치와 태그
- `legacy-2023` (태그): 2023년 졸업 프로젝트 기준선입니다.
- `main`: 개발 브랜치입니다.

## 실행
1. `.env.example`을 `.env`로 복사하고 값을 채웁니다.
2. `app/.env.test.example`을 `app/.env.test`로 복사합니다.
3. `docker compose up -d --build`로 전체를 띄웁니다.
4. http://localhost:8080/ssr/session/posts 를 엽니다.

테스트는 mysql과 redis를 띄운 상태에서 실행합니다.
```bash
docker compose up -d mysql redis
npm ci
npm test -w app
npm run test:cov -w app   # 커버리지 (lines 80 미만이면 실패)
```

서버 1대 모드는 아래처럼 띄웁니다.
```bash
docker compose -f docker-compose.yml -f docker-compose.single.yml up -d --build
```

서버 2대 동작은 `scripts/smoke-multi-server.sh session` 또는 `jwt`로 확인합니다.
세션 저장소는 `SESSION_STORE=memory|redis|mysql`로 바꿉니다.

데이터를 처음 상태로 되돌리려면 `docker compose down -v`를 실행합니다.

## 문서
- `docs/superpowers/specs/`: 설계 문서
- `docs/superpowers/plans/`: 구현 계획
- `docs/decisions/`: 결정 기록
- `docs/learning/`: 학습 노트

## 보안 시연 범위
XSS·토큰 탈취 시연은 localhost 환경에서만 실행한다. 외부 서비스를 대상으로 하지 않는다.
