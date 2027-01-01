#!/usr/bin/env bash
# Runs DocuRAG without development tools, for everyday use and clean screenshots:
# an optimized production build of the web app (no Next.js dev badge or error
# overlay) and the API without auto-reload. Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Building the web app (about a minute)..."
(cd frontend && npm run build)

echo "Starting the API on http://localhost:8000 ..."
uv run uvicorn docurag.api:app --host 127.0.0.1 --port 8000 &
API_PID=$!
trap 'kill "$API_PID" 2>/dev/null || true' EXIT INT TERM

echo "Open http://localhost:3000"
cd frontend && npm run start -- --port 3000
