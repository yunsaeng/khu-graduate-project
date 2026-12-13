#!/usr/bin/env bash
# 사용법: scripts/smoke-multi-server.sh <session|jwt>
# 서버 2대 앞에서 로그인 상태가 유지되는지 20번 요청해서 센다.
set -euo pipefail

AUTH="${1:-}"
if [[ "$AUTH" != "session" && "$AUTH" != "jwt" ]]; then
  echo "사용법: $0 <session|jwt>" >&2
  exit 2
fi

BASE="${BASE_URL:-http://localhost:8080}/ssr/$AUTH"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT
USER="smoke$(date +%s)$RANDOM"
PASS="smoke-pass-1234"

curl -s -o /dev/null -c "$JAR" -b "$JAR" --data-urlencode "username=$USER" --data-urlencode "password=$PASS" "$BASE/register"
curl -s -o /dev/null -c "$JAR" -b "$JAR" --data-urlencode "username=$USER" --data-urlencode "password=$PASS" "$BASE/login"

a=0; b=0; ok=0
for _ in $(seq 20); do
  out="$(curl -s -o /dev/null -D - -c "$JAR" -b "$JAR" -w '%{http_code}' "$BASE/posts/new")"
  code="${out##*$'\n'}"
  code="${code: -3}"
  served="$(printf '%s' "$out" | tr -d '\r' | awk -F': ' 'tolower($1)=="x-served-by"{print $2}')"
  [[ "$served" == "app-a" ]] && a=$((a+1))
  [[ "$served" == "app-b" ]] && b=$((b+1))
  [[ "$code" == "200" ]] && ok=$((ok+1))
done

echo "app-a: $a, app-b: $b, 로그인 유지: $ok/20"
