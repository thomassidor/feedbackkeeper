#!/usr/bin/env bash
# SETUP.md's Docker steps, with the real compose.yaml and an image already built as "feedbackkeeper" (CI; not npm test).
# Runs as a compose project of its own, on port 4321, and removes it when it's done.
set -euo pipefail
cd "$(dirname "$0")/.."
[ ! -e .env ] || { echo "There's a .env here: run this in a fresh checkout."; exit 1; }
export COMPOSE_PROJECT_NAME=fk-compose-test
tmp=$(mktemp -d)
trap 'docker compose logs || true; docker compose down -v || true; rm -rf .env "$tmp"' EXIT
url=http://127.0.0.1:4321
fail() { echo "FAILED: $*"; exit 1; }
up() { docker compose up -d --no-build; for _ in $(seq 1 30); do curl -fsS -o /dev/null "$url/favicon.svg" 2>/dev/null && return; sleep 1; done; fail "no answer"; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

echo "== this computer only: no password, not on the network"
up
[ "$(status $url/api/state)" = 200 ] || fail "should answer without a password"
ip=$(hostname -I | awk '{print $1}')
! curl -fsS -m 3 -o /dev/null "http://$ip:4321/favicon.svg" 2>/dev/null || fail "shouldn't answer on $ip"
curl -fsS "$url/api/agents" | grep -q '"docker":true' || fail "knows it's in Docker"
curl -fsS -X PUT -H 'Content-Type: application/json' -d '{"name":"My App","prefix":"ma","sources":[]}' "$url/api/projects/my-app" >/dev/null

echo "== on the network: only the setup page, until the code from the log"
echo 'FEEDBACKKEEPER_ADDRESS=0.0.0.0' > .env
up
[ "$(status "http://$ip:4321/api/state")" = 401 ] || fail "should ask for the setup"
code=$(docker compose logs feedbackkeeper | sed -n 's/.*Setup code: \([0-9A-Z-]*\).*/\1/p' | tail -1)
[ -n "$code" ] || fail "no setup code in the log"
curl -fsS -c "$tmp/cookies" -H 'Content-Type: application/json' -d "{\"code\":\"$code\",\"password\":\"a long password\"}" "http://$ip:4321/api/claim" >/dev/null
curl -fsS -b "$tmp/cookies" "http://$ip:4321/api/state" | grep -q '"name":"My App"' || fail "the project is gone"

echo "== back up, start over, restore"
docker compose cp feedbackkeeper:/data "$tmp/backup"
docker compose down -v
up
docker compose stop
docker compose cp "$tmp/backup/." feedbackkeeper:/data
docker compose run --rm --user root feedbackkeeper chown -R node:node /data
docker compose start
for _ in $(seq 1 30); do [ "$(status $url/login)" = 200 ] && break; sleep 1; done
curl -fsS -b "$tmp/cookies" "http://$ip:4321/api/state" | grep -q '"name":"My App"' || fail "the backup didn't come back"
docker compose exec -T feedbackkeeper sh -c 'touch /data/x && rm /data/x' || fail "the desk can't write its data"
echo "All fine."
