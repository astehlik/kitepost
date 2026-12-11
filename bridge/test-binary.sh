#!/usr/bin/env bash
# Smoke test of the bridge as a single executable, including autostart: test-binary.sh <program>.
# --install changes the user's autostart, so this runs on CI's throwaway runners only.
set -euo pipefail
bin=$1
origin=https://chat.example.org
policy() { curl --retry 15 --retry-connrefused --retry-delay 1 -sf -H "Origin: $origin" "http://127.0.0.1:$1/policy"; }

"$bin" --help >/dev/null
"$bin" --origin "$origin" --port 8795 &
pid=$!
test "$(policy 8795)" = '{"hosts":[],"api":2}'
kill "$pid"
wait "$pid" || true

"$bin" --origin "$origin" --port 8796 --install
test "$(policy 8796)" = '{"hosts":[],"api":2}'
"$bin" --uninstall
sleep 2
if curl -sf http://127.0.0.1:8796/healthz; then
  echo "the bridge still runs after --uninstall" >&2
  exit 1
fi
