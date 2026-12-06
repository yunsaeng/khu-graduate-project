#!/bin/bash
# 0001 기준값 측정 (legacy-2023, DB 없이 가능한 항목)
# 사용법: ./0001-legacy-no-db.sh <legacy-2023 worktree 경로> <결과 저장 디렉터리>
#   준비: git worktree add --detach <경로> legacy-2023 && (cd <경로>/server && npm ci)
#         <경로>/server/.env 에 ACCESS_SECRET_KEY=bench-access, REFRESH_SECRET_KEY=bench-refresh 등 측정용 값
set -u
L=$1; OUT=$2; mkdir -p "$OUT"; cd "$L/server"
node index.js > "$OUT/server.log" 2>&1 & PID=$!
until curl -s -m 1 localhost:8000/authcheck >/dev/null; do :; done
# /login이 발급하는 것과 같은 secret·payload·만료로 refresh token 생성 (/login은 DB가 없어 호출 불가)
RT=$(node -e 'console.log(require("jsonwebtoken").sign({userId:"bench"},"bench-refresh",{expiresIn:"2m"}))')
echo "{\"id\":\"bench\",\"refreshToken\":\"$RT\"}" > "$OUT/refresh.json"
echo "== G-04: 같은 refresh token 20회 재사용"
ok=0; for i in $(seq 1 20); do c=$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d @"$OUT/refresh.json" localhost:8000/refresh); [ "$c" = 200 ] && ok=$((ok+1)); done
echo "accepted=$ok/20 rejected=$((20-ok))/20"
echo "== 다른 사용자 id로 재발급 (body id만 바꿈)"
sed 's/"id":"bench"/"id":"victim"/' "$OUT/refresh.json" > "$OUT/refresh2.json"
curl -s -H 'Content-Type: application/json' -d @"$OUT/refresh2.json" localhost:8000/refresh | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const t=JSON.parse(d).accessToken;console.log("payload:",Buffer.from(t.split(".")[1],"base64url").toString())})'
ab -q -n 500 -c 10 http://127.0.0.1:8000/authcheck >/dev/null 2>&1   # 워밍업
for ep in authcheck refresh; do for r in 1 2 3; do
  if [ $ep = refresh ]; then out=$(ab -n 2000 -c 10 -p "$OUT/refresh.json" -T application/json http://127.0.0.1:8000/refresh 2>&1)
  else out=$(ab -n 2000 -c 10 http://127.0.0.1:8000/authcheck 2>&1); fi
  p50=$(echo "$out" | awk '/^  50%/{print $2}'); p95=$(echo "$out" | awk '/^  95%/{print $2}'); p99=$(echo "$out" | awk '/^  99%/{print $2}')
  rps=$(echo "$out" | awk '/Requests per second/{print $4}'); fail=$(echo "$out" | awk '/Failed requests/{print $3}'); non2=$(echo "$out" | awk '/Non-2xx/{print $3}')
  echo "$ep run$r p50=${p50}ms p95=${p95}ms p99=${p99}ms rps=$rps failed=$fail non2xx=${non2:-0}"
done; done
kill $PID
