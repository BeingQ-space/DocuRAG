#!/usr/bin/env bash
# Starts DocuRAG for everyday use, with nothing else to run first: builds the web
# app for production (no Next.js dev badge or error overlay), then runs the API
# (port 8000) and the web app (port 3000) together, on this machine only.
# Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."

# Who is listening on a port: "name pid", or nothing (needs lsof, standard on macOS).
port_owner() {
  command -v lsof >/dev/null 2>&1 || return 0
  lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | awk 'NR==2 {print $1, $2}' || true   # lsof exits 1 when the port is free
}

for port in 8000 3000; do
  owner=$(port_owner "$port")
  if [ -n "$owner" ]; then
    name=${owner% *}; pid=${owner#* }
    echo "Port $port is already in use by $name (process $pid), probably DocuRAG started in another terminal."
    echo "Stop it first (Ctrl+C in that terminal, or: kill $pid), then run this again."
    exit 1
  fi
done

echo "Building the web app (about a minute)..."
(cd frontend && npm run build)

echo "Starting the API..."
uv run uvicorn docurag.api:app --host 127.0.0.1 --port 8000 &
API_PID=$!
trap 'kill "$API_PID" 2>/dev/null || true' EXIT INT TERM

for _ in $(seq 1 120); do                       # up to 60 s for the models to load
  if curl -sf http://127.0.0.1:8000/health >/dev/null 2>&1; then
    break
  fi
  if ! kill -0 "$API_PID" 2>/dev/null; then
    echo "The API didn't start; see the messages above."
    exit 1
  fi
  sleep 0.5
done
if ! curl -sf http://127.0.0.1:8000/health >/dev/null 2>&1; then
  echo "The API didn't answer within a minute; see the messages above."
  exit 1
fi

# DocuRAG's API answers only requests carrying its access key (.docurag/api-key,
# readable by your account only). The link hands it to your browser, which keeps it.
key=$(tr -d '[:space:]' < .docurag/api-key)
link="http://localhost:3000/#key=$key"
echo "API ready. Open DocuRAG with this link once; your browser remembers the key after that:"
echo "  $link"
if [ "${DOCURAG_OPEN:-1}" = "1" ] && command -v open >/dev/null 2>&1; then
  (sleep 4 && open "$link") &                  # macOS: open it for you (DOCURAG_OPEN=0 to skip)
fi
cd frontend && npm run start -- --port 3000
