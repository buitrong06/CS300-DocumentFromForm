#!/usr/bin/env bash
# Starts an isolated copy of the app (temporary database, storage and ports), runs Cypress,
# then removes it. The developer's own database is never touched.
set -euo pipefail
LAB="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "${APP_DIR:-$LAB/../..}" && pwd)"   # default: root of this repository
WORK="$APP_DIR/tmp/lab2-e2e"           # git-ignored folder inside the app
DB=docfill-lab2-db
API_PID=""; WEB_PID=""

cleanup() {
  [ -n "$API_PID" ] && kill "$API_PID" 2>/dev/null || true
  [ -n "$WEB_PID" ] && kill "$WEB_PID" 2>/dev/null || true
  docker stop "$DB" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
if ss -ltn | grep -qE ':(8001|5174|55477)\b'; then echo "Port 8001, 5174 or 55477 is busy" >&2; exit 1; fi
trap cleanup EXIT

docker run -d --rm --name "$DB" -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=docfill \
  -p 127.0.0.1:55477:5432 postgres:16-alpine >/dev/null
for _ in $(seq 60); do
  docker exec "$DB" pg_isready -h 127.0.0.1 -U postgres -d docfill >/dev/null 2>&1 && break
  sleep 0.5
done

export DATABASE_URL=postgresql+psycopg://postgres:postgres@127.0.0.1:55477/docfill
export STORAGE_BACKEND=local STORAGE_LOCAL_DIR="$WORK/storage" RENDER_WORK_DIR="$WORK/render"
export FRONTEND_ORIGIN=http://localhost:5174 AUTH_DEV_BYPASS=true
mkdir -p "$WORK"

cd "$APP_DIR/apps/api"
.venv/bin/alembic upgrade head >/dev/null 2>&1
.venv/bin/python -m app.core.seed >/dev/null
# An inactive account, used by the "locked user" tests.
docker exec "$DB" psql -q -U postgres -d docfill -c \
  "insert into users (firebase_uid, email, display_name, is_active) values ('locked-user','locked@example.com','Locked User', false)"
.venv/bin/uvicorn app.main:app --port 8001 >"$LAB/api.log" 2>&1 &
API_PID=$!

cd "$APP_DIR/apps/web"
VITE_API_BASE=http://localhost:8001 node_modules/.bin/vite --port 5174 --strictPort >"$LAB/web.log" 2>&1 &
WEB_PID=$!

curl -sf -o /dev/null --retry 60 --retry-delay 1 --retry-connrefused http://127.0.0.1:8001/api/health
curl -sf -o /dev/null --retry 60 --retry-delay 1 --retry-connrefused http://localhost:5174/

cd "$LAB"
if [ "${1:-}" = "open" ]; then
  npx cypress open --e2e --browser electron   # close the Cypress window to stop the app
else
  npx cypress run --browser chrome "$@"
fi
