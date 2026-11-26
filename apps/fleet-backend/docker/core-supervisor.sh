#!/bin/bash
set -eu
export FLEET_HOME=/var/lib/meall-fleet
export FLEET_DATA_DIR=/var/lib/meall-fleet
export FLEET_ENV_FILE=/var/lib/meall-fleet/backend.env
cd /opt/meall-fleet/apps/fleet-backend
printf '%s\n' "$$" > "$FLEET_HOME/core-supervisor.pid"
child=
stop() {
  trap '' INT TERM USR1
  if [ -n "$child" ]; then
    kill -TERM "$child" 2>/dev/null || true
    wait "$child" || true
  fi
  rm -f "$FLEET_HOME/core-supervisor.pid" "$FLEET_HOME/core.pid"
  exit 0
}
restart_core() {
  if [ -n "$child" ]; then
    kill -TERM "$child" 2>/dev/null || true
    wait "$child" || true
    child=
  fi
}
trap stop INT TERM
trap restart_core USR1
while true; do
  node --import tsx src/main.ts &
  child=$!
  printf '%s\n' "$child" > "$FLEET_HOME/core.pid"
  wait "$child" || true
  sleep 1
done
