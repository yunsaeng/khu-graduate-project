# khu-graduate-project

경희대학교 졸업 프로젝트(2023): JWT 인증 구현과 XSS 공격 시뮬레이션.

현재 **웹 인증 방식(세션 vs JWT) 비교와 XSS·CSRF 공격·방어 시연 플랫폼**으로 전면 개편 중이다. 요구사항은 `docs/prd.md`, 설계는 `docs/design/architecture.md`를 본다.

## 브랜치와 태그
- `legacy-2023` (태그): 2023-12 최종 상태. 고도화 전 기준선.
- `main`: 개발 브랜치. 1인 개발이라 모든 작업을 `main`에 바로 커밋한다.

## 실행 (개편 전 코드)
개편 후 실행 방법은 구현이 끝나면 Docker Compose 기준으로 바뀐다.
```bash
npm install
cd server && npm install && cd ../client && npm install && cd ..
cp .env.example server/.env   # 값 채우기
npm start
```

## 문서
- `docs/prd.md`: 요구사항과 수용 기준(AC)
- `docs/design/`: 설계 문서
- `docs/decisions/`: 기술 결정 기록(ADR)
- `docs/benchmarks/`: 성능·보안 측정 기록

## 보안 시연 범위
XSS·토큰 탈취 시연은 localhost 환경에서만 실행한다. 외부 서비스를 대상으로 하지 않는다.
