#!/bin/sh
# Serves web/dist on http://127.0.0.1:8080 against the test relay of e2e/relay, which must be running.
set -eu
cd "$(dirname "$0")/.."
export PORT="${PORT:-8080}"
export DEFAULT_RELAY="${DEFAULT_RELAY:-_chatmail.test}"
export HANDOFF_URL="${HANDOFF_URL:-http://127.0.0.1:8084/}"
export HOST_MAP="${HOST_MAP:-_chatmail.test=172.30.99.10}"
export CONNECT_SRC="${CONNECT_SRC:-ws://127.0.0.1:3340 http://127.0.0.1:3340 http://127.0.0.1:8084}"
exec node bridge/server.mjs
